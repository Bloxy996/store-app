import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { BACKEND_URL } from '../lib/vaultConfig.js';
import { driveCreateFile, driveCreateFolder, driveGetFileContent, driveUpdateFileContent, driveUploadBinary } from '../lib/driveApi.js';
import {
  SPARK_ATTACHMENTS_FOLDER_NAME,
  SPARK_CATEGORY_ORDER_FILE_NAME,
  SPARK_FILE_NAME,
  SPARK_INBOX_FILE_NAME,
  SPARK_FOLDER_NAME,
  buildSparkCategoryTree,
  buildSparksByFileId,
  buildSparksFromCapture,
  dedupeCapture,
  parseSparkFile,
  renameInCategoryOrder,
  renameSparkCategory,
  serializeSparkFile
} from '../lib/sparkStore.js';
import { clearLegacySortedCategories, loadLegacySortedCategories } from '../lib/sortedCategories.js';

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
  const idsRef = useRef({ folderId: null, sparkFileId: null, attachmentsFolderId: null, orderFileId: null, inboxFileId: null });
  // The list as last saved, for work that finishes after a render.
  const sparksRef = useRef(sparks);
  sparksRef.current = sparks;
  // The inbox file's modifiedTime when it was last folded in.
  const inboxSeenRef = useRef('');

  useEffect(() => {
    idsRef.current = { folderId: null, sparkFileId: null, attachmentsFolderId: null, orderFileId: null, inboxFileId: null };
    inboxSeenRef.current = '';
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
        // Categories that used the old per-category sorter keep their order.
        const legacy = loadLegacySortedCategories();
        setSparks(parseSparkFile(raw).map((s) => (!s.sorted && legacy.has(s.category) ? { ...s, sorted: true } : s)));
        setLoaded(true);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err.message || 'Failed to load sparks');
        setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [token, folder?.id, loaded, sync.internalFolder, sync.internalFiles, sync.lastSyncedAt]);

  // Ensures .store/ and .store/spark.txt exist, creating whichever is
  // missing, and returns their ids. Safe to call on every capture — it's a
  // no-op (just returns the cached ids) once both exist.
  const ensureSparkFile = useCallback(async () => {
    if (idsRef.current.sparkFileId) return idsRef.current;
    let folderId = idsRef.current.folderId;
    if (!folderId) {
      const created = await driveCreateFolder(token, folder.id, SPARK_FOLDER_NAME);
      folderId = created.id;
      idsRef.current.folderId = folderId;
    }
    const created = await driveCreateFile(token, folderId, SPARK_FILE_NAME, '', 'txt', 'text/plain');
    idsRef.current.sparkFileId = created.id;
    return idsRef.current;
  }, [token, folder?.id]);

  const ensureAttachmentsFolder = useCallback(async (parentFolderId) => {
    if (idsRef.current.attachmentsFolderId) return idsRef.current.attachmentsFolderId;
    const created = await driveCreateFolder(token, parentFolderId, SPARK_ATTACHMENTS_FOLDER_NAME);
    idsRef.current.attachmentsFolderId = created.id;
    return created.id;
  }, [token]);

  const persist = useCallback(
    async (nextSparks) => {
      const { sparkFileId } = await ensureSparkFile();
      await driveUpdateFileContent(token, sparkFileId, serializeSparkFile(nextSparks));
      clearLegacySortedCategories();
      sparksRef.current = nextSparks;
      setSparks(nextSparks);
    },
    [token, ensureSparkFile]
  );

  // Sparks written on the phone's floating panel land in
  // `.store/spark-inbox.txt` (server/src/routes/sparks.js), because this
  // hook rewrites spark.txt whole. Fold them in whenever that file changes:
  // add the new ones (same duplicate rule as a capture), then take them out
  // of the inbox file.
  const inboxFile = sync.internalFiles.find((f) => f.name === SPARK_INBOX_FILE_NAME && f.parents?.[0] === sync.internalFolder?.id);
  useEffect(() => {
    if (!token || !loaded || busy || !inboxFile) return;
    idsRef.current.inboxFileId = inboxFile.id;
    const stamp = `${inboxFile.id}:${inboxFile.modifiedTime || ''}`;
    if (inboxSeenRef.current === stamp) return;
    inboxSeenRef.current = stamp;
    let stale = false;
    (async () => {
      const incoming = parseSparkFile(await driveGetFileContent(token, inboxFile.id));
      if (!incoming.length || stale) return;
      setBusy(true);
      try {
        // Fold into what Drive holds now, not this tab's copy: another
        // device may have folded (and cleared) earlier inbox lines since
        // this tab loaded. A failed read stops here, before any write.
        const sparkFileId = idsRef.current.sparkFileId;
        const legacy = loadLegacySortedCategories();
        const base = sparkFileId
          ? parseSparkFile(await driveGetFileContent(token, sparkFileId)).map((s) => (!s.sorted && legacy.has(s.category) ? { ...s, sorted: true } : s))
          : sparksRef.current;
        // The store was switched while reading: not this store's sparks.
        if (idsRef.current.sparkFileId !== sparkFileId || idsRef.current.inboxFileId !== inboxFile.id) return;
        const have = new Set(base.map((s) => s.id));
        const checked = dedupeCapture(base, incoming.filter((s) => !have.has(s.id)));
        if (checked.added.length || checked.report.some((r) => r.action === 'replaced')) await persist([...checked.sparks, ...checked.added]);
        else setSparks(base);
        // Re-read: the phone may have added more while this was saving.
        const taken = new Set(incoming.map((s) => s.id));
        const rest = (await driveGetFileContent(token, inboxFile.id)).split('\n').filter((line) => line.trim() && !taken.has(line.split('\t')[0]));
        await driveUpdateFileContent(token, inboxFile.id, rest.length ? `${rest.join('\n')}\n` : '');
      } finally {
        setBusy(false);
      }
    })().catch(() => {
      // Try again on the next sync.
      inboxSeenRef.current = '';
    });
    return () => {
      stale = true;
    };
  }, [token, loaded, busy, inboxFile?.id, inboxFile?.modifiedTime, persist]);

  // Links the Android companion: makes sure the inbox file exists, asks the
  // server for a key bound to it, and returns the storesparks:// address
  // that hands the key to the companion app.
  const linkPhone = useCallback(async () => {
    const { folderId, sparkFileId } = await ensureSparkFile();
    if (!idsRef.current.inboxFileId) idsRef.current.inboxFileId = (await driveCreateFile(token, folderId, SPARK_INBOX_FILE_NAME, '', 'txt', 'text/plain')).id;
    const res = await fetch(`${BACKEND_URL}/api/sparks/link`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inboxFileId: idsRef.current.inboxFileId, sparkFileId })
    });
    if (!res.ok) throw new Error(res.status === 401 ? 'Sign in with Google first.' : 'Could not link the phone.');
    const { key } = await res.json();
    const api = new URL(BACKEND_URL || '/', window.location.href).toString().replace(/\/$/, '');
    // `state` is the one-time code the Android app opened this page with;
    // it only accepts a link that carries it back. An intent: URL names
    // the app's package, so no other app claiming storesparks:// gets the key.
    const state = new URLSearchParams(window.location.search).get('state') || '';
    return `intent://link?key=${encodeURIComponent(key)}&api=${encodeURIComponent(api)}&state=${encodeURIComponent(state)}#Intent;scheme=storesparks;package=com.bloxy996.storesparks;end`;
  }, [token, ensureSparkFile]);

  // { category, textLines, linkedFileIds, screenshotFile } -> saves one or
  // more new sparks (see buildSparksFromCapture for the split-vs-single
  // rule) and uploads the screenshot, if any, first.
  const addSparkCapture = useCallback(
    async ({ category, textLines, linkedFileIds, screenshotFile, tags }) => {
      setBusy(true);
      setError('');
      try {
        let screenshotFileId = '';
        if (screenshotFile) {
          const { folderId } = await ensureSparkFile();
          const attachmentsFolderId = await ensureAttachmentsFolder(folderId);
          const uploaded = await driveUploadBinary(token, attachmentsFolderId, screenshotFile);
          screenshotFileId = uploaded.id;
        }
        const newSparks = buildSparksFromCapture({ category, textLines, linkedFileIds, screenshotFileId, tags });
        if (!newSparks.length) return { added: [], report: [] };
        // Lines that are already sparks are reported, not added again.
        const checked = dedupeCapture(sparks, newSparks);
        if (checked.added.length || checked.report.some((r) => r.action === 'replaced')) await persist([...checked.sparks, ...checked.added]);
        else setSparks(base);
        return { added: checked.added, report: checked.report };
      } catch (err) {
        setError(err.message || 'Failed to save spark');
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [sparks, persist, ensureSparkFile, ensureAttachmentsFolder, token]
  );

  const deleteSpark = useCallback(
    async (id) => {
      setBusy(true);
      setError('');
      try {
        await persist(sparks.filter((s) => s.id !== id));
      } catch (err) {
        setError(err.message || 'Failed to delete spark');
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [sparks, persist]
  );

  // For callers that build a whole next `sparks` array themselves — e.g.
  // triage, import, or a similarity sort reordering part of the list. `persist` already does the save + local
  // state update either way; this just exposes it under a name that
  // doesn't imply "append one capture" like addSparkCapture does.
  const saveSparks = useCallback(
    async (nextSparks) => {
      setBusy(true);
      setError('');
      try {
        await persist(nextSparks);
      } catch (err) {
        setError(err.message || 'Failed to save sparks');
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [persist]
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
      await saveSparks(renameSparkCategory(sparks, from, to));
      await saveCategoryOrder(order).catch(() => {});
    },
    [sparks, categoryTree, saveSparks, saveCategoryOrder]
  );
  const sparksByFileId = useMemo(() => buildSparksByFileId(sparks), [sparks]);

  return {
    sparks,
    loaded,
    busy,
    error,
    addSparkCapture,
    deleteSpark,
    saveSparks,
    linkPhone,
    categoryTree,
    renameCategory,
    saveCategoryOrder,
    sparksByFileId
  };
}

export { useSparks };
