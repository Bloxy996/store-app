import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { bumpSearchIndexVersion, currentIndexEpoch, forgetBodies, pruneBodies, rememberBody, releaseSearchIndex, seedBodiesFromDevice } from './useVaultIndex.js';
import { mapWithConcurrency, withRetry } from '../lib/concurrency.js';
import { driveGetFileContent, driveListFolderTree, driveListVaultContentInFolders } from '../lib/driveApi.js';
import { idbDeleteMany, idbGetAll, idbPut, idbPutMany } from '../lib/indexedDb.js';
import { buildBacklinkIndex, buildLinkIndex, fuzzyScore } from '../lib/linkGraph.js';
import { parseWikilinks } from '../lib/markdownParse.js';
import { splitInternalVaultData } from '../lib/sparkStore.js';
import { AUTO_SYNC_FOCUS_GAP_MS, AUTO_SYNC_INTERVAL_MS, FETCH_CONCURRENCY, STORE_FILES, STORE_FOLDERS, STORE_LINKS } from '../lib/vaultConfig.js';


// ---------------------------------------------------------------------------
// Vault sync engine — diffs Drive against the IndexedDB cache, fetches only
// new/modified note bodies (concurrently), and maintains the in-memory
// backlink graph. Also seeds state instantly from whatever's cached locally
// so reopening a previously-loaded vault doesn't reshow a blank sidebar
// while a fresh listing comes back. Every note body it fetches (to parse
// wikilinks) is also handed to the search index for free — see
// rememberBody in useVaultIndex.js.
// ---------------------------------------------------------------------------
function useVaultSync(token, folder) {
  const [filesMeta, setFilesState] = useState([]); // notes AND images
  // The list as last set, for the callbacks below: several of them run in a
  // row within one Apply (a file made, then written), before a re-render
  // hands them the new list.
  const filesRef = useRef(filesMeta);
  const setFilesMeta = useCallback((next) => {
    filesRef.current = typeof next === 'function' ? next(filesRef.current) : next;
    setFilesState(filesRef.current);
  }, []);
  const [foldersMeta, setFoldersMeta] = useState([]);
  // The vault's internal `.store/` folder (spark.txt + attachments) and its
  // contents — deliberately kept OUT of filesMeta/foldersMeta above (and
  // out of the IndexedDB cache below) so it never reaches the file tree,
  // search, tags, or the wikilink graph. useSparks.js reads these two
  // instead of doing its own separate Drive folder listing. See
  // splitInternalVaultData (lib/sparkStore.js).
  const [internalFolder, setInternalFolder] = useState(null);
  const [internalFolders, setInternalFolders] = useState([]);
  const [internalFiles, setInternalFiles] = useState([]);
  const [internalVaultId, setInternalVaultId] = useState(null);
  const [linksByFileId, setLinksByFileId] = useState(new Map());
  const [backlinkIndex, setBacklinkIndex] = useState(new Map());
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState('');
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
  // Drives the loading screen / progress bars. `phase` picks the message;
  // `loaded`/`total` drive the bar once they're known (folder discovery
  // can't know a total up front, so the UI shows an indeterminate bar then).
  const [syncProgress, setSyncProgress] = useState({ phase: 'idle', loaded: 0, total: 0 });
  // True once we've at least tried seeding state from the local cache for
  // the current folder — used to tell "nothing cached yet, please wait"
  // apart from "genuinely empty vault".
  const [cacheLoaded, setCacheLoaded] = useState(false);
  // Body-cache pruning reads every cached body once; useful housekeeping at
  // the start of a vault session, wasteful on every periodic sync.
  const bodyPruneVaultRef = useRef('');

  const linkIndex = useMemo(() => buildLinkIndex(filesMeta, foldersMeta, folder?.id), [filesMeta, foldersMeta, folder?.id]);

  const recomputeBacklinks = useCallback((records, linksMap, index) => {
    setBacklinkIndex(buildBacklinkIndex(records, linksMap, index));
  }, []);

  // Seed instantly from the local cache the moment a folder is selected,
  // before syncNow()'s network round-trip even starts.
  useEffect(() => {
    if (!folder?.id) {
      setCacheLoaded(false);
      return;
    }
    let cancelled = false;
    setCacheLoaded(false);
    // `.store/` is never cached, so only a sync can find it. Cleared here,
    // not after the cache read, which can finish after a fast sync and would
    // then wipe what that sync found (leaving Sparks empty).
    setInternalFolder(null);
    setInternalFolders([]);
    setInternalFiles([]);
    setInternalVaultId(null);
    (async () => {
      const [cachedFiles, cachedFolders, cachedLinks] = await Promise.all([
        idbGetAll(STORE_FILES),
        idbGetAll(STORE_FOLDERS),
        idbGetAll(STORE_LINKS)
      ]);
      if (cancelled) return;
      const linksMap = new Map(cachedLinks.map((l) => [l.fileId, l.links]));
      // The cache holds whichever vault synced last. Right after a vault
      // switch that is the previous vault, so keep only what sits under
      // this folder.
      const inVault = new Set([folder.id]);
      for (let grew = true; grew; ) {
        grew = false;
        cachedFolders.forEach((f) => {
          if (!inVault.has(f.id) && (f.parents || []).some((p) => inVault.has(p))) {
            inVault.add(f.id);
            grew = true;
          }
        });
      }
      const ownFolders = cachedFolders.filter((f) => inVault.has(f.id));
      const ownFiles = cachedFiles.filter((f) => (f.parents || []).some((p) => inVault.has(p)));
      const split = splitInternalVaultData(ownFolders, ownFiles);
      await seedBodiesFromDevice(split.files);
      if (cancelled) return;
      const index = buildLinkIndex(split.files, split.folders, folder.id);
      setFilesMeta(split.files);
      setFoldersMeta(split.folders);
      setLinksByFileId(linksMap);
      recomputeBacklinks(split.files, linksMap, index);
      setCacheLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [folder?.id, recomputeBacklinks]);

  const syncNow = useCallback(async () => {
    if (!token || !folder?.id) return;
    setSyncing(true);
    setSyncError('');
    const epoch = currentIndexEpoch();
    try {
      setSyncProgress({ phase: 'listing-folders', loaded: 0, total: 0 });
      const rawRemoteFolders = await driveListFolderTree(token, folder.id);
      const folderIds = [folder.id, ...rawRemoteFolders.map((f) => f.id)];

      setSyncProgress({ phase: 'listing-files', loaded: 0, total: 0 });
      const rawRemoteFiles = await driveListVaultContentInFolders(token, folderIds);

      // folderIds (above) deliberately still included the internal `.store/`
      // folder, so its contents got listed in that one query — but every
      // downstream step from here on uses these split-out, public-only
      // lists, so `.store/` never touches the normal tree/search/link-graph
      // pipeline or the IndexedDB cache below. useSparks.js reads
      // `internalFolder`/`internalFiles` directly off this hook's return
      // value instead of doing its own separate Drive listing.
      const split = splitInternalVaultData(rawRemoteFolders, rawRemoteFiles);
      const remoteFolders = split.folders;
      const remoteFiles = split.files;
      setInternalFolder(split.internalFolder);
      setInternalFolders(split.internalFolders || []);
      setInternalFiles(split.internalFiles);
      setInternalVaultId(folder.id);

      // Transient cache: previously seen metadata + derived link graph.
      const [cachedFiles, cachedLinks] = await Promise.all([idbGetAll(STORE_FILES), idbGetAll(STORE_LINKS)]);
      const cachedMetaById = new Map(cachedFiles.map((f) => [f.id, f]));
      const cachedLinksById = new Map(cachedLinks.map((l) => [l.fileId, l.links]));

      // Only notes ever need their body fetched (to parse wikilinks) — and
      // only the new/modified ones. Images are cached as metadata only.
      const toFetch = remoteFiles.filter((f) => {
        if (f.kind !== 'note') return false;
        const cached = cachedMetaById.get(f.id);
        return !cached || cached.modifiedTime !== f.modifiedTime;
      });

      let loaded = 0;
      setSyncProgress({ phase: 'fetching-content', loaded: 0, total: toFetch.length });
      const fetchResults = await mapWithConcurrency(toFetch, FETCH_CONCURRENCY, async (file) => {
        const content = await withRetry(() => driveGetFileContent(token, file.id));
        rememberBody(file.id, content, file.modifiedTime, epoch); // seed the search/tag index for free
        loaded += 1;
        setSyncProgress({ phase: 'fetching-content', loaded, total: toFetch.length });
        return { fileId: file.id, links: parseWikilinks(content), cachedAt: Date.now() };
      });
      bumpSearchIndexVersion();

      const freshLinkRecords = [];
      const failedFiles = [];
      fetchResults.forEach((r, i) => {
        if (r.ok) freshLinkRecords.push(r.value);
        else failedFiles.push(toFetch[i]);
      });

      // Merge fresh links over cached graph; drop entries for deleted files.
      const remoteIds = new Set(remoteFiles.map((f) => f.id));
      const mergedLinks = new Map(cachedLinksById);
      freshLinkRecords.forEach((r) => mergedLinks.set(r.fileId, r.links));
      for (const id of Array.from(mergedLinks.keys())) {
        if (!remoteIds.has(id)) mergedLinks.delete(id);
      }
      const staleFileIds = cachedFiles.map((f) => f.id).filter((id) => !remoteIds.has(id));
      forgetBodies(staleFileIds);
      if (bodyPruneVaultRef.current !== folder.id) {
        bodyPruneVaultRef.current = folder.id;
        pruneBodies(remoteIds).catch(() => {});
      }

      // Folders have no content to diff — just cache the structure.
      const cachedFolders = await idbGetAll(STORE_FOLDERS);
      const remoteFolderIds = new Set(remoteFolders.map((f) => f.id));
      const staleFolderIds = cachedFolders.map((f) => f.id).filter((id) => !remoteFolderIds.has(id));

      // Metadata + structure + link graph. Note bodies were stored as they
      // were fetched (rememberBody above).
      await Promise.all([
        idbPutMany(STORE_FILES, remoteFiles),
        idbPutMany(STORE_FOLDERS, remoteFolders),
        idbPutMany(STORE_LINKS, freshLinkRecords),
        idbDeleteMany(STORE_FILES, staleFileIds),
        idbDeleteMany(STORE_FOLDERS, staleFolderIds),
        idbDeleteMany(STORE_LINKS, staleFileIds)
      ]);

      const nextIndex = buildLinkIndex(remoteFiles, remoteFolders, folder.id);
      setFilesMeta(remoteFiles);
      setFoldersMeta(remoteFolders);
      setLinksByFileId(mergedLinks);
      recomputeBacklinks(remoteFiles, mergedLinks, nextIndex);
      setLastSyncedAt(Date.now());
      setCacheLoaded(true);

      if (failedFiles.length) {
        setSyncError(
          `${failedFiles.length} file${failedFiles.length === 1 ? '' : 's'} couldn't be read and will be retried next sync`
        );
      }
    } catch (err) {
      setSyncError(err.message || 'Sync failed');
    } finally {
      setSyncing(false);
      setSyncProgress({ phase: 'idle', loaded: 0, total: 0 });
    }
  }, [token, folder, recomputeBacklinks]);

  // Refresh the graph immediately after a save, without a full resync.
  const applyLocalEdit = useCallback(
    (fileId, newContent, modifiedTime) => {
      const links = parseWikilinks(newContent);
      const nextFiles = filesRef.current.map((f) => (f.id === fileId ? { ...f, modifiedTime } : f));
      const nextLinks = new Map(linksByFileId);
      nextLinks.set(fileId, links);
      const index = buildLinkIndex(nextFiles, foldersMeta, folder?.id);

      setFilesMeta(nextFiles);
      setLinksByFileId(nextLinks);
      recomputeBacklinks(nextFiles, nextLinks, index);

      idbPut(STORE_LINKS, { fileId, links, cachedAt: Date.now() });
      const rec = nextFiles.find((f) => f.id === fileId);
      if (rec) idbPut(STORE_FILES, rec);
    },
    [filesMeta, foldersMeta, folder, linksByFileId, recomputeBacklinks]
  );

  const registerNewFile = useCallback(
    (file) => {
      const nextFiles = [...filesRef.current, file].sort((a, b) => a.name.localeCompare(b.name));
      const index = buildLinkIndex(nextFiles, foldersMeta, folder?.id);
      setFilesMeta(nextFiles);
      idbPut(STORE_FILES, file);
      recomputeBacklinks(nextFiles, linksByFileId, index);
    },
    [filesMeta, foldersMeta, folder, linksByFileId, recomputeBacklinks]
  );

  const renameFile = useCallback(
    (id, newName) => {
      const nextFiles = filesRef.current.map((f) => (f.id === id ? { ...f, name: newName } : f));
      const index = buildLinkIndex(nextFiles, foldersMeta, folder?.id);
      setFilesMeta(nextFiles);
      const rec = nextFiles.find((f) => f.id === id);
      if (rec) idbPut(STORE_FILES, rec);
      recomputeBacklinks(nextFiles, linksByFileId, index); // name changed => link resolution changes
    },
    [filesMeta, foldersMeta, folder, linksByFileId, recomputeBacklinks]
  );

  const moveFile = useCallback(
    (id, newParentId) => {
      const nextFiles = filesRef.current.map((f) => (f.id === id ? { ...f, parents: [newParentId] } : f));
      setFilesMeta(nextFiles);
      const rec = nextFiles.find((f) => f.id === id);
      if (rec) idbPut(STORE_FILES, rec);
    },
    [filesMeta]
  );

  const moveFolder = useCallback(
    (id, newParentId) => {
      const next = foldersMeta.map((f) => (f.id === id ? { ...f, parents: [newParentId] } : f));
      setFoldersMeta(next);
      const rec = next.find((f) => f.id === id);
      if (rec) idbPut(STORE_FOLDERS, rec);
    },
    [foldersMeta]
  );

  const removeFile = useCallback(
    (id) => {
      const nextFiles = filesRef.current.filter((f) => f.id !== id);
      const nextLinks = new Map(linksByFileId);
      nextLinks.delete(id);
      const index = buildLinkIndex(nextFiles, foldersMeta, folder?.id);
      setFilesMeta(nextFiles);
      setLinksByFileId(nextLinks);
      recomputeBacklinks(nextFiles, nextLinks, index);
      idbDeleteMany(STORE_FILES, [id]);
      idbDeleteMany(STORE_LINKS, [id]);
      forgetBodies([id]);
      bumpSearchIndexVersion();
    },
    [filesMeta, foldersMeta, folder, linksByFileId, recomputeBacklinks]
  );

  // Several moves in one state update (a multi-select drag). Calling
  // moveFile/moveFolder in a loop would have each call start from the same
  // stale list and keep only the last move.
  const moveMany = useCallback(
    (items, newParentId) => {
      const ids = new Set(items.map((it) => it.id));
      // From the current lists, not this render's: the target folder may
      // have been created (registerNewFolder) just before this call.
      const apply = (store) => (list) => {
        if (!list.some((f) => ids.has(f.id))) return list;
        const next = list.map((f) => (ids.has(f.id) ? { ...f, parents: [newParentId] } : f));
        next.forEach((f) => ids.has(f.id) && idbPut(store, f));
        return next;
      };
      setFilesMeta(apply(STORE_FILES));
      setFoldersMeta(apply(STORE_FOLDERS));
    },
    []
  );

  const registerNewFolder = useCallback(
    (folderRecord) => {
      const next = [...foldersMeta, folderRecord];
      setFoldersMeta(next);
      idbPut(STORE_FOLDERS, folderRecord);
    },
    [foldersMeta]
  );

  // Several new folders and files in one update (a dropped folder tree).
  // Calling registerNewFile / registerNewFolder in a row would each start
  // from the same lists and keep only the last one.
  const registerMany = useCallback(
    ({ files = [], folders = [] }) => {
      if (!files.length && !folders.length) return;
      const nextFolders = [...foldersMeta, ...folders];
      const nextFiles = [...filesRef.current, ...files].sort((a, b) => a.name.localeCompare(b.name));
      if (folders.length) setFoldersMeta(nextFolders);
      setFilesMeta(nextFiles);
      folders.forEach((f) => idbPut(STORE_FOLDERS, f));
      // Notes are cached without their modifiedTime, so the next sync sees
      // them as changed, reads them and indexes their links.
      files.forEach((f) => idbPut(STORE_FILES, f.kind === 'note' ? { ...f, modifiedTime: '' } : f));
      recomputeBacklinks(nextFiles, linksByFileId, buildLinkIndex(nextFiles, nextFolders, folder?.id));
    },
    [filesMeta, foldersMeta, folder, linksByFileId, recomputeBacklinks]
  );

  const renameFolder = useCallback(
    (id, newName) => {
      const next = foldersMeta.map((f) => (f.id === id ? { ...f, name: newName } : f));
      setFoldersMeta(next);
      const rec = next.find((f) => f.id === id);
      if (rec) idbPut(STORE_FOLDERS, rec);
    },
    [foldersMeta]
  );

  // Removes a folder and every descendant folder/file from local state (Drive
  // trashing already hides them remotely). Returns the ids of removed files
  // so the caller can close the editor if one of them was open.
  const removeMany = useCallback(
    (fileIds, folderIds) => {
      const toRemove = new Set(folderIds);
      let grew = true;
      while (grew) {
        grew = false;
        foldersMeta.forEach((f) => {
          if (!toRemove.has(f.id) && (f.parents || []).some((p) => toRemove.has(p))) {
            toRemove.add(f.id);
            grew = true;
          }
        });
      }
      const nextFolders = foldersMeta.filter((f) => !toRemove.has(f.id));
      const picked = new Set(fileIds);
      const nextFiles = filesRef.current.filter((f) => !picked.has(f.id) && !(f.parents || []).some((p) => toRemove.has(p)));
      const kept = new Set(nextFiles.map((f) => f.id));
      const removedFileIds = filesRef.current.filter((f) => !kept.has(f.id)).map((f) => f.id);
      const nextLinks = new Map(linksByFileId);
      removedFileIds.forEach((fid) => nextLinks.delete(fid));
      const index = buildLinkIndex(nextFiles, nextFolders, folder?.id);

      setFoldersMeta(nextFolders);
      setFilesMeta(nextFiles);
      setLinksByFileId(nextLinks);
      recomputeBacklinks(nextFiles, nextLinks, index);

      idbDeleteMany(STORE_FOLDERS, Array.from(toRemove));
      idbDeleteMany(STORE_FILES, removedFileIds);
      idbDeleteMany(STORE_LINKS, removedFileIds);
      forgetBodies(removedFileIds);
      bumpSearchIndexVersion();
      return removedFileIds;
    },
    [foldersMeta, filesMeta, folder, linksByFileId, recomputeBacklinks]
  );
  const removeFolder = useCallback((id) => removeMany([], [id]), [removeMany]);

  // Called when switching to a different vault folder — clears in-memory
  // state immediately so the old vault's file list doesn't flash on screen
  // while the new folder's sync is still in flight. IndexedDB entries for
  // the old vault self-prune on the next syncNow (their ids won't be in the
  // new folder's remote listing).
  const resetVault = useCallback(() => {
    setFilesMeta([]);
    setFoldersMeta([]);
    setLinksByFileId(new Map());
    setBacklinkIndex(new Map());
    setSyncError('');
    setLastSyncedAt(null);
    setCacheLoaded(false);
    releaseSearchIndex();
  }, []);

  // Periodic background refresh, so edits made on another device/tab (or
  // directly in Drive) show up without pressing Sync. Open, clean buffers
  // follow via App.jsx's stale-buffer effect; dirty ones are left alone and
  // go through the conflict check on their next save.
  const syncingRef = useRef(false);
  syncingRef.current = syncing;
  const lastSyncedRef = useRef(0);
  lastSyncedRef.current = lastSyncedAt || 0;
  useEffect(() => {
    if (!token || !folder) return undefined;
    const tick = () => {
      if (navigator.onLine && !syncingRef.current) syncNow();
    };
    const onVisible = () => {
      if (!document.hidden && Date.now() - lastSyncedRef.current > AUTO_SYNC_FOCUS_GAP_MS) tick();
    };
    const id = setInterval(tick, AUTO_SYNC_INTERVAL_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [token, folder, syncNow]);

  return {
    filesMeta,
    foldersMeta,
    linksByFileId,
    backlinkIndex,
    linkIndex,
    syncing,
    syncError,
    syncProgress,
    cacheLoaded,
    lastSyncedAt,
    syncNow,
    applyLocalEdit,
    registerNewFile,
    renameFile,
    moveFile,
    moveFolder,
    moveMany,
    removeFile,
    registerNewFolder,
    registerMany,
    renameFolder,
    removeFolder,
    removeMany,
    resetVault,
    internalFolder,
    internalFolders,
    internalFiles,
    internalVaultId
  };
}


// ---------------------------------------------------------------------------
// Builds a nested { type, id, name, kind?, children? } tree from the flat
// folder + file metadata lists, rooted at the vault folder. Folders sort
// before files at each level; both alphabetically.
// ---------------------------------------------------------------------------
function buildVaultTree(rootId, folders, files) {
  if (!rootId) return [];
  const childrenByParent = new Map();
  const addChild = (parentId, node) => {
    if (!childrenByParent.has(parentId)) childrenByParent.set(parentId, []);
    childrenByParent.get(parentId).push(node);
  };
  folders.forEach((f) => addChild((f.parents && f.parents[0]) || rootId, { type: 'folder', id: f.id, name: f.name }));
  files.forEach((f) =>
    addChild((f.parents && f.parents[0]) || rootId, {
      type: 'file',
      kind: f.kind || 'note',
      id: f.id,
      name: f.name,
      modifiedTime: f.modifiedTime
    })
  );

  const build = (parentId) => {
    const kids = (childrenByParent.get(parentId) || []).slice().sort((a, b) => {
      if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return kids.map((k) => (k.type === 'folder' ? { ...k, children: build(k.id) } : k));
  };
  return build(rootId);
}


// Flat, search-filtered list of files (used by the quick switcher).
function flattenFiles(files, query) {
  if (!query.trim()) return files.slice().sort((a, b) => a.name.localeCompare(b.name));
  return files
    .map((f) => ({ f, score: fuzzyScore(query, f.name) }))
    .filter((s) => s.score !== null)
    .sort((a, b) => a.score - b.score)
    .map((s) => s.f);
}

export { useVaultSync, buildVaultTree, flattenFiles };
