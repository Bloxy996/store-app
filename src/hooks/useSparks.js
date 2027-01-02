import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { BACKEND_URL } from '../lib/vaultConfig.js';
import { mapWithConcurrency, withRetry } from '../lib/concurrency.js';
import { driveCreateFile, driveCreateFolder, driveDeleteItem, driveGetFileContent, driveUpdateFileContent,
  driveUploadBinary, isProxy, proxyPost } from '../lib/driveApi.js';
import {
  SPARK_ATTACHMENTS_FOLDER_NAME,
  SPARK_CATEGORY_ORDER_FILE_NAME,
  SPARK_FILE_NAME,
  SPARK_INBOX_PREFIX,
  reconcileSparks,
  SPARK_FOLDER_NAME,
  buildSparkCategoryTree,
  buildSparksByFileId,
  buildSparksFromCapture,
  dedupeCapture,
  parseSparkFile,
  renameInCategoryOrder,
  renameSparkCategory,
  serializeSparkFile,
  orphanSparkAttachments,
  SPARK_MAX_FILE_BYTES
} from '../lib/sparkStore.js';
import { readAhead } from '../lib/mediaSimilarity.js';

// ---------------------------------------------------------------------------
// Sparks — RAM-only, same "content lives in memory for the session, Drive
// is the source of truth" discipline as useVaultIndex's noteBodyCache (3.1).
// Nothing here ever touches IndexedDB: spark.txt is small (a session's
// worth of quick captures, not a vault of note bodies), so there's no
// perf reason to cache it locally, and every capture already round-trips
// to Drive immediately (no debounced/dirty-buffer save like notes have).
//
// Lazily creates `.store/` and `.store/spark.txt` on the FIRST capture, not
// eagerly on load — most sessions never open the Sparks panel, so most
// vaults never need this folder to exist at all.
// ---------------------------------------------------------------------------
function useSparks(token, folder, sync) {
  const [sparks, setSparks] = useState([]);
  const [categoryOrder, setCategoryOrder] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Cached across renders so a second capture in the same session doesn't
  // re-resolve folder/file ids; reset whenever the vault folder changes.
  const idsRef = useRef({ folderId: null, sparkFileId: null, attachmentsFolderId: null, orderFileId: null });
  // The list as last loaded or saved, for work that finishes after a render.
  const sparksRef = useRef([]);
  // The inbox files last folded in.
  const inboxSeenRef = useRef('');
  const [inboxRetry, setInboxRetry] = useState(0);
  // Bumped whenever the store changes, so work started before can tell.
  const storeGenRef = useRef(0);
  // spark.txt as this tab last read or wrote it; persist compares Drive's
  // copy against it so another tab's or device's changes aren't overwritten.
  const lastRawRef = useRef('');
  // Writes are serialized, while the uploads before them run concurrently.
  // A functional change is applied only when its turn comes, so it builds on
  // every background capture/import that finished first.
  const persistTail = useRef(Promise.resolve());
  const busyCount = useRef(0);

  useEffect(() => {
    idsRef.current = { folderId: null, sparkFileId: null, attachmentsFolderId: null, orderFileId: null };
    inboxSeenRef.current = '';
    storeGenRef.current += 1;
    lastRawRef.current = '';
    sparksRef.current = [];
    setSparks([]);
    setCategoryOrder([]);
    setLoaded(false);
  }, [folder?.id]);

  // Once useVaultSync's own sync pass has found (or not found) `.store/`,
  // load spark.txt if it's there. If it isn't, there's nothing to load yet
  // — the panel just shows zero sparks until the first capture creates it.
  useEffect(() => {
    if (!token || !folder?.id || loaded) return;
    if (!sync.internalFolder) {
      // Only once a real sync has finished (lastSyncedAt) do we know there's
      // no `.store/` — before that it's just not loaded yet, and marking
      // "loaded" here would block loading it when the sync result arrives.
      if (sync.lastSyncedAt) setLoaded(true);
      return;
    }
    const sparkFile = sync.internalFiles.find((f) => f.name === SPARK_FILE_NAME && f.parents?.[0] === sync.internalFolder.id) || sync.internalFiles.find((f) => f.name === SPARK_FILE_NAME);
    idsRef.current.folderId = sync.internalFolder.id;
    let cancelled = false;
    const orderFile = sync.internalFiles.find((f) => f.name === SPARK_CATEGORY_ORDER_FILE_NAME && f.parents?.[0] === sync.internalFolder.id);
    if (orderFile) {
      idsRef.current.orderFileId = orderFile.id;
      // Best-effort: without it the categories just show alphabetically.
      driveGetFileContent(token, orderFile.id)
        .then((raw) => {
          const list = JSON.parse(raw);
          // Not `cancelled`: the sparks loading first re-runs this effect.
          if (idsRef.current.orderFileId === orderFile.id && Array.isArray(list)) setCategoryOrder(list.filter((p) => typeof p === 'string'));
        })
        .catch(() => {});
    }
    if (!sparkFile) {
      setLoaded(true);
      return;
    }
    idsRef.current.sparkFileId = sparkFile.id;
    driveGetFileContent(token, sparkFile.id)
      .then((raw) => {
        if (cancelled) return;
        lastRawRef.current = raw;
        sparksRef.current = parseSparkFile(raw);
        setSparks(sparksRef.current);
        setLoaded(true);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err.message || 'Failed to load sparks');
        // Keep `loaded` false: treating this as an empty spark list would let
        // attachment cleanup delete media that the unread list still uses.
      });
    return () => {
      cancelled = true;
    };
  }, [token, folder?.id, loaded, sync.internalFolder, sync.internalFiles, sync.lastSyncedAt]);

  // Ensures .store/ and .store/spark.txt exist, creating whichever is
  // missing, and returns their ids. Safe to call on every capture — it's a
  // no-op (just returns the cached ids) once both exist.
  // The id of `.store/`, created the first time anything needs it.
  const ensureStoreFolder = useCallback(async () => {
    const gen = storeGenRef.current;
    if (!idsRef.current.folderId) {
      const created = await driveCreateFolder(token, folder.id, SPARK_FOLDER_NAME);
      if (gen !== storeGenRef.current) throw new Error('The store changed while saving.');
      idsRef.current.folderId = created.id;
    }
    if (gen !== storeGenRef.current) throw new Error('The store changed while saving.');
    return idsRef.current.folderId;
  }, [token, folder?.id]);

  const ensureSparkFile = useCallback(async () => {
    const gen = storeGenRef.current;
    if (idsRef.current.sparkFileId) {
      if (gen !== storeGenRef.current) throw new Error('The store changed while saving.');
      return idsRef.current;
    }
    const folderId = await ensureStoreFolder();
    const created = await driveCreateFile(token, folderId, SPARK_FILE_NAME, '', 'txt', 'text/plain');
    if (gen !== storeGenRef.current) throw new Error('The store changed while saving.');
    idsRef.current.sparkFileId = created.id;
    return idsRef.current;
  }, [token, ensureStoreFolder]);

  const ensureAttachmentsFolder = useCallback(async (parentFolderId) => {
    const gen = storeGenRef.current;
    if (idsRef.current.attachmentsFolderId) {
      if (gen !== storeGenRef.current) throw new Error('The store changed while saving.');
      return idsRef.current.attachmentsFolderId;
    }
    const created = await driveCreateFolder(token, parentFolderId, SPARK_ATTACHMENTS_FOLDER_NAME);
    if (gen !== storeGenRef.current) throw new Error('The store changed while saving.');
    idsRef.current.attachmentsFolderId = created.id;
    return created.id;
  }, [token]);

  const startBusy = useCallback(() => {
    busyCount.current += 1;
    setBusy(true);
  }, []);
  const endBusy = useCallback(() => {
    busyCount.current = Math.max(0, busyCount.current - 1);
    if (!busyCount.current) setBusy(false);
  }, []);

  const persist = useCallback(
    (change) => {
      const gen = storeGenRef.current;
      // Array callers built their next list from the sparks they can see now.
      // Keep that list as the "mine" side of a three-way merge when their
      // turn comes, so a capture/import saved meanwhile is not overwritten.
      const baseSparks = typeof change === 'function' ? null : sparksRef.current;
      const run = persistTail.current.then(async () => {
        if (gen !== storeGenRef.current) throw new Error('The store changed while saving.');
        const currentSparks = sparksRef.current;
        const nextSparks = typeof change === 'function' ? change(currentSparks) : reconcileSparks(baseSparks, change, currentSparks);
        const { sparkFileId } = await ensureSparkFile();
        // This rewrites spark.txt whole, so first take in whatever changed on
        // Drive since this tab's copy (another tab, another device).
        const raw = await driveGetFileContent(token, sparkFileId);
        const next = raw === lastRawRef.current ? nextSparks : reconcileSparks(parseSparkFile(lastRawRef.current), nextSparks, parseSparkFile(raw));
        const body = serializeSparkFile(next);
        await driveUpdateFileContent(token, sparkFileId, body);
        if (gen !== storeGenRef.current) return;
        lastRawRef.current = body;
        sparksRef.current = next;
        setSparks(next);
      });
      persistTail.current = run.catch(() => {});
      return run;
    },
    [token, ensureSparkFile]
  );

  // Each save on the phone's floating panel arrives as its own
  // `.store/spark-inbox-*.txt` file (server/src/routes/sparks.js), because
  // this hook rewrites spark.txt whole. Those files are written once and
  // never changed, so nothing here can race with the phone: fold their
  // sparks in (same duplicate rule as a capture), and only once spark.txt
  // is saved, permanently delete the write-once files that were read.
  const inboxKey = sync.internalFiles
    .filter((f) => f.name.startsWith(SPARK_INBOX_PREFIX) && f.parents?.[0] === sync.internalFolder?.id)
    .map((f) => f.id)
    .sort()
    .join(',');
  useEffect(() => {
    if (!token || !loaded || busy || !inboxKey) return;
    // `.store` was created elsewhere (Link phone in another tab) after this
    // tab loaded with none: adopt it and its spark.txt.
    if (!idsRef.current.folderId && !idsRef.current.sparkFileId && sync.internalFolder) {
      idsRef.current.folderId = sync.internalFolder.id;
      idsRef.current.sparkFileId = sync.internalFiles.find((f) => f.name === SPARK_FILE_NAME && f.parents?.[0] === sync.internalFolder.id)?.id || null;
    }
    // Only fold files that sit beside the spark.txt this hook writes to.
    if (idsRef.current.folderId !== sync.internalFolder?.id) return;
    if (inboxSeenRef.current === inboxKey) return;
    inboxSeenRef.current = inboxKey;
    const fileIds = inboxKey.split(',');
    const gen = storeGenRef.current;
    (async () => {
      startBusy();
      try {
        const byId = new Map();
        for (const id of fileIds) parseSparkFile(await driveGetFileContent(token, id)).forEach((s) => byId.set(s.id, s));
        // The store was switched while reading: not this store's sparks.
        if (storeGenRef.current !== gen) return;
        // Fold in during this write's serialized turn. Captures or imports
        // queued before it are already in `current`; persist itself still
        // reconciles whatever another device wrote to Drive.
        await persist((current) => {
          const have = new Set(current.map((s) => s.id));
          const checked = dedupeCapture(current, Array.from(byId.values()).filter((s) => !have.has(s.id)));
          return [...checked.sparks, ...checked.added];
        });
        // Inbox files are write-once internal data whose contents have now
        // been saved in spark.txt; trashing them would still use Drive storage.
        for (const id of fileIds) await driveDeleteItem(token, id);
      } finally {
        endBusy();
      }
    })().catch(() => {
      // Nothing was trashed that isn't saved. Try again shortly.
      setTimeout(() => {
        if (inboxSeenRef.current !== inboxKey) return;
        inboxSeenRef.current = '';
        setInboxRetry((n) => n + 1);
      }, 30000);
    });
  }, [token, loaded, busy, inboxKey, inboxRetry, sync.internalFolder?.id, persist, startBusy, endBusy]);

  const linkPhone = useCallback(async () => {
    if (token?.local) throw new Error('Linking a phone needs Google Drive or Apps Script cloud storage.');
    const { folderId, sparkFileId } = await ensureSparkFile();
    let key;
    let api;
    if (isProxy(token)) {
      // In proxy mode the Apps Script deployment itself is the phone's API.
      // The key it returns is restricted to the phone routes; the master
      // proxy secret stays in the browser.
      ({ key } = await proxyPost(token, { action: 'createPhoneLink', folderId, sparkFileId }));
      api = token.url.replace(/\/$/, '');
    } else {
      const res = await fetch(`${BACKEND_URL}/api/sparks/link`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folderId, sparkFileId })
      });
      if (!res.ok) throw new Error(res.status === 401 ? 'Connect Google Drive storage first.' : 'Could not link the phone.');
      ({ key } = await res.json());
      api = new URL(BACKEND_URL || '/', window.location.href).toString().replace(/\/$/, '');
    }
    // `state` is the one-time code the Android app opened this page with;
    // it only accepts a link that carries it back. An intent: URL names
    // the app's package, so no other app claiming storesparks:// gets the key.
    const state = new URLSearchParams(window.location.search).get('state') || '';
    return `intent://link?key=${encodeURIComponent(key)}&api=${encodeURIComponent(api)}&state=${encodeURIComponent(state)}#Intent;scheme=storesparks;package=com.bloxy996.storesparks;end`;
  }, [token, ensureSparkFile]);

  // Uploads pictures or audio clips to `.store/spark-attachments/`; resolves to their ids.
  const uploadSparkImages = useCallback(
    async (files, onUploaded) => {
      const { folderId } = await ensureSparkFile();
      const attachmentsFolderId = await ensureAttachmentsFolder(folderId);
      // A bulk capture's files go up together (bounded so Drive is not
      // flooded); the ids keep the picker's order either way.
      const results = await mapWithConcurrency(files, 3, async (file) => {
        const created = await withRetry(() => driveUploadBinary(token, attachmentsFolderId, file));
        onUploaded?.(file);
        return created.id;
      });
      const failed = results.find((r) => !r.ok);
      if (failed) throw failed.error;
      return results.map((r) => r.value);
    },
    [ensureSparkFile, ensureAttachmentsFolder, token]
  );

  // Trash attachment uploads no spark references anymore (deleted sparks,
  // failed captures, replaced media). Only attachments at least a day old
  // are eligible, so an upload cannot be pulled away while the phone or web
  // save that is about to reference it is still finishing. Never run while
  // an inbox file is waiting: its media ids are not in `sparks` yet.
  const cleanupTried = useRef(new Set());
  useEffect(() => cleanupTried.current.clear(), [folder?.id]);
  useEffect(() => {
    if (!token || !loaded || busy || inboxKey || !sync.internalFolder?.id) return;
    const attachmentsFolder = (sync.internalFolders || []).find((f) => f.name === SPARK_ATTACHMENTS_FOLDER_NAME && f.parents?.[0] === sync.internalFolder.id);
    if (!attachmentsFolder) return;
    const orphans = orphanSparkAttachments(
      sync.internalFiles.filter((f) => f.parents?.[0] === attachmentsFolder.id),
      sparks
    ).filter((f) => !cleanupTried.current.has(f.id));
    if (!orphans.length) return;
    orphans.forEach((f) => cleanupTried.current.add(f.id));
    orphans.forEach((f) => {
      // Permanent deletion is safe here: the file is internal, unreferenced,
      // and old. Trashing it would leave it using Drive storage anyway.
      driveDeleteItem(token, f.id).catch(() => cleanupTried.current.delete(f.id));
    });
  }, [token, loaded, busy, inboxKey, sparks, sync.internalFolder?.id, sync.internalFolders, sync.internalFiles]);

  // { category, textLines, linkedFileIds, imageFiles } -> saves one or
  // more new sparks (see buildSparksFromCapture for the split-vs-single
  // rule) and uploads the images, if any, first.
  const addSparkCapture = useCallback(
    async ({ category, textLines, linkedFileIds, imageFiles, audioFiles, videoFiles, tags, groupMedia, onProgress }) => {
      setError('');
      try {
        // Files shared to the installed site get here without the pickers' check.
        if ([imageFiles, audioFiles, videoFiles].some((list) => list?.some((f) => f.size > SPARK_MAX_FILE_BYTES))) throw new Error('A file is over 200 MB, the most one spark file can be. Remove it and save again.');
        // Progress counts files; the bar goes by bytes, so a large video weighs more.
        const all = [imageFiles, audioFiles, videoFiles].flatMap((list) => list || []);
        const progress = { done: 0, total: all.length, sent: 0, size: all.reduce((n, f) => n + f.size, 0) };
        if (all.length) onProgress?.({ ...progress });
        const uploaded = (file) => {
          progress.done += 1;
          progress.sent += file.size;
          onProgress?.({ ...progress });
        };
        const sequence = [...(imageFiles || []), ...(audioFiles || []), ...(videoFiles || [])];
        const uploadedIds = sequence.length ? await uploadSparkImages(sequence, uploaded) : [];
        const imageFileIds = uploadedIds.slice(0, imageFiles?.length || 0);
        const audioFileIds = uploadedIds.slice(imageFileIds.length, imageFileIds.length + (audioFiles?.length || 0));
        const videoFileIds = uploadedIds.slice(imageFileIds.length + audioFileIds.length);
        const newSparks = buildSparksFromCapture({ category, textLines, linkedFileIds, imageFileIds, audioFileIds, videoFileIds, tags, groupMedia });
        if (!newSparks.length) return { added: [], report: [] };
        // Lines that are already sparks are reported, not added again. The
        // duplicate check runs inside the serialized write: another capture
        // can finish uploading while this one waits for its turn.
        let checked = { added: [], report: [] };
        // Only the write itself counts as spark-list busy. The uploads before
        // it must not lock editing, deleting or triage for minutes on a slow
        // connection; their order is already guaranteed by persist's queue.
        startBusy();
        try {
          await persist((current) => {
            checked = dedupeCapture(current, newSparks);
            return [...checked.sparks, ...checked.added];
          });
        } finally {
          endBusy();
        }
        // Read now, while the files are here, so sorts and searches needn't
        // download them. Not in the small capture window, which closes.
        if (!navigator.connection?.saveData && !new URLSearchParams(window.location.search).has('embed')) {
          [['image', imageFileIds, imageFiles], ['audio', audioFileIds, audioFiles], ['video', videoFileIds, videoFiles]].forEach(([kind, ids, files]) => ids.length && readAhead(kind, ids, files));
        }
        return { added: checked.added, report: checked.report };
      } catch (err) {
        setError(err.message || 'Failed to save spark');
        throw err;
      }
    },
    [sparks, persist, uploadSparkImages, startBusy, endBusy]
  );

  const deleteSpark = useCallback(
    async (id) => {
      startBusy();
      setError('');
      try {
        await persist((current) => current.filter((s) => s.id !== id));
      } catch (err) {
        setError(err.message || 'Failed to delete spark');
        throw err;
      } finally {
        endBusy();
      }
    },
    [sparks, persist, startBusy, endBusy]
  );

  // For callers that build a whole next `sparks` array themselves — e.g.
  // triage, import, or a similarity sort reordering part of the list. Pass a
  // function `(current) => next` when the change must include sparks saved
  // while files uploaded. `persist` already does the save + local
  // state update either way; this just exposes it under a name that
  // doesn't imply "append one capture" like addSparkCapture does.
  const saveSparks = useCallback(
    async (nextSparks) => {
      startBusy();
      setError('');
      try {
        await persist(nextSparks);
      } catch (err) {
        setError(err.message || 'Failed to save sparks');
        throw err;
      } finally {
        endBusy();
      }
    },
    [persist, startBusy, endBusy]
  );

  const categoryTree = useMemo(() => buildSparkCategoryTree(sparks, categoryOrder), [sparks, categoryOrder]);

  // Saves the order of the categories (full paths, as listed) to
  // `.store/spark-categories.json`, creating it the first time.
  const saveCategoryOrder = useCallback(
    async (order) => {
      const previous = categoryOrder;
      setCategoryOrder(order);
      try {
        const { folderId } = await ensureSparkFile();
        const body = JSON.stringify(order);
        if (idsRef.current.orderFileId) await driveUpdateFileContent(token, idsRef.current.orderFileId, body);
        else idsRef.current.orderFileId = (await driveCreateFile(token, folderId, SPARK_CATEGORY_ORDER_FILE_NAME, body, 'json', 'application/json')).id;
      } catch (err) {
        setCategoryOrder(previous);
        setError(err.message || 'Failed to save the category order');
        throw err;
      }
    },
    [categoryOrder, ensureSparkFile, token]
  );

  // Renames a category, or moves it when `to` sits under another parent.
  // Everything nested in it follows, and it keeps its place in the list.
  const renameCategory = useCallback(
    async (from, to) => {
      if (!from || !to || from === to) return;
      const order = renameInCategoryOrder(categoryTree, from, to);
      await saveSparks((current) => renameSparkCategory(current, from, to));
      await saveCategoryOrder(order).catch(() => {});
    },
    [categoryTree, saveSparks, saveCategoryOrder]
  );
  const sparksByFileId = useMemo(() => buildSparksByFileId(sparks), [sparks]);

  return {
    sparks,
    loaded,
    busy,
    error,
    addSparkCapture,
    ensureStoreFolder,
    uploadSparkImages,
    deleteSpark,
    saveSparks,
    linkPhone,
    categoryTree,
    categoryOrder,
    renameCategory,
    saveCategoryOrder,
    sparksByFileId,
    ensureStoreFolder
  };
}

export { useSparks };
