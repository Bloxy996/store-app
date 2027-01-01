import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { driveCreateFile, driveGetFileContent, driveListVaultContentInFolders, driveUpdateFileContent } from '../lib/driveApi.js';
import { idbGet, idbPut } from '../lib/indexedDb.js';
import { STORE_META } from '../lib/vaultConfig.js';
import {
  SPECIAL_NOTES_FILE_NAME,
  bookmarkedIds,
  emptySpecialNotes,
  mergeSpecialNotes,
  parseSpecialNotesFile,
  serializeSpecialNotesFile,
  withBookmark,
  withOfflineDeviceNotes
} from '../lib/specialNotesStore.js';

const deviceId = () => {
  const key = 'store:special-notes-device';
  let id = localStorage.getItem(key);
  if (!id) {
    id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem(key, id);
  }
  return id;
};

// Bookmarked/offline notes shown on Home and in the Android companion.
// Bookmarks are shared state in `.store/special-notes.json`; offline roots
// themselves remain device-local rules, and this hook only publishes the
// notes those rules currently resolve to so the phone can show them too.
function useSpecialNotes(token, folder, sync, ensureStoreFolder) {
  const [data, setData] = useState(emptySpecialNotes);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const idsRef = useRef({ folderId: null, fileId: null });
  const dataRef = useRef(emptySpecialNotes());
  const lastRawRef = useRef('');
  const fileStampRef = useRef('');
  const storeGenRef = useRef(0);
  const persistTail = useRef(Promise.resolve());
  const busyCount = useRef(0);
  const migratedRef = useRef(false);

  useEffect(() => {
    idsRef.current = { folderId: null, fileId: null };
    dataRef.current = emptySpecialNotes();
    lastRawRef.current = '';
    fileStampRef.current = '';
    migratedRef.current = false;
    storeGenRef.current += 1;
    setData(dataRef.current);
    setLoaded(false);
    setError('');
  }, [folder?.id]);

  const file = sync.internalFiles.find((f) => f.name === SPECIAL_NOTES_FILE_NAME && (!sync.internalFolder || f.parents?.[0] === sync.internalFolder.id));
  const fileStamp = file ? `${file.id}:${file.modifiedTime || ''}` : '';

  useEffect(() => {
    if (!token || !folder?.id) return;
    if (!sync.internalFolder) {
      if (sync.lastSyncedAt) setLoaded(true);
      return;
    }
    idsRef.current.folderId = sync.internalFolder.id;
    if (!file) {
      setLoaded(true);
      return;
    }
    if (fileStampRef.current === fileStamp) return;
    let cancelled = false;
    fileStampRef.current = fileStamp;
    idsRef.current.fileId = file.id;
    driveGetFileContent(token, file.id)
      .then((raw) => {
        if (cancelled) return;
        lastRawRef.current = raw;
        dataRef.current = parseSpecialNotesFile(raw);
        setData(dataRef.current);
        setLoaded(true);
      })
      .catch((err) => {
        if (cancelled) return;
        fileStampRef.current = '';
        setError(err.message || 'Failed to load special notes');
        setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [token, folder?.id, sync.internalFolder, sync.lastSyncedAt, file, fileStamp]);

  const ensureFile = useCallback(async () => {
    const gen = storeGenRef.current;
    if (idsRef.current.fileId) return idsRef.current;
    const folderId = await ensureStoreFolder();
    idsRef.current.folderId = folderId;
    const existing = (await driveListVaultContentInFolders(token, [folderId])).find((item) => item.name === SPECIAL_NOTES_FILE_NAME);
    if (existing) {
      idsRef.current.fileId = existing.id;
      // Do not make this file the merge baseline: the tab has not seen its
      // rows yet, so doing that would drop them from the pending first write.
      fileStampRef.current = `${existing.id}:${existing.modifiedTime || ''}`;
      return idsRef.current;
    }
    const empty = serializeSpecialNotesFile(emptySpecialNotes());
    const created = await driveCreateFile(token, folderId, SPECIAL_NOTES_FILE_NAME, empty, 'json', 'application/json');
    if (gen !== storeGenRef.current) throw new Error('The store changed while saving.');
    idsRef.current.fileId = created.id;
    lastRawRef.current = empty;
    fileStampRef.current = `${created.id}:${created.modifiedTime || ''}`;
    return idsRef.current;
  }, [token, ensureStoreFolder]);

  const startBusy = useCallback(() => {
    busyCount.current += 1;
    setBusy(true);
  }, []);
  const endBusy = useCallback(() => {
    busyCount.current = Math.max(0, busyCount.current - 1);
    if (!busyCount.current) setBusy(false);
  }, []);

  const persist = useCallback((change) => {
    const gen = storeGenRef.current;
    const run = persistTail.current.then(async () => {
      if (gen !== storeGenRef.current) throw new Error('The store changed while saving.');
      const localNext = change(dataRef.current);
      const { fileId } = await ensureFile();
      const raw = await driveGetFileContent(token, fileId);
      const base = parseSpecialNotesFile(lastRawRef.current);
      const remote = parseSpecialNotesFile(raw);
      const next = raw === lastRawRef.current ? localNext : mergeSpecialNotes(base, localNext, remote);
      const body = serializeSpecialNotesFile(next);
      const updated = await driveUpdateFileContent(token, fileId, body);
      if (gen !== storeGenRef.current) return;
      lastRawRef.current = body;
      fileStampRef.current = `${fileId}:${updated.modifiedTime || ''}`;
      dataRef.current = next;
      setData(next);
    });
    persistTail.current = run.catch(() => {});
    return run;
  }, [token, ensureFile]);

  const mutate = useCallback(async (change, optimistic = change) => {
    startBusy();
    setError('');
    const next = optimistic(dataRef.current);
    dataRef.current = next;
    setData(next);
    try {
      await persist(change);
    } catch (err) {
      setError(err.message || 'Failed to save special notes');
      throw err;
    } finally {
      endBusy();
    }
  }, [persist, startBusy, endBusy]);

  // One-time import of this device's old IndexedDB bookmark list. Rows are
  // tombstoned once written, so an empty shared object really means "never
  // migrated", not "all bookmarks removed".
  useEffect(() => {
    if (!loaded || migratedRef.current || !folder?.id || Object.keys(data.bookmarks || {}).length) return;
    migratedRef.current = true;
    idbGet(STORE_META, `bookmarks:${folder.id}`).then((rec) => {
      const ids = Array.isArray(rec?.value) ? rec.value : [];
      if (!ids.length) return;
      const now = Date.now();
      mutate((current) => ids.reduce((next, id) => withBookmark(next, id, true, now), current));
    }).catch(() => {});
  }, [loaded, folder?.id, data.bookmarks, mutate]);

  const setBookmark = useCallback((id, on) => mutate((current) => withBookmark(current, id, on)), [mutate]);
  const toggleBookmark = useCallback((id) => {
    const on = !dataRef.current.bookmarks?.[id]?.on;
    return mutate((current) => withBookmark(current, id, on));
  }, [mutate]);
  const publishOfflineNotes = useCallback((notes) => mutate((current) => withOfflineDeviceNotes(current, deviceId(), notes)), [mutate]);

  const bookmarks = useMemo(() => new Set(bookmarkedIds(data)), [data]);
  return { data, bookmarks, loaded, busy, error, setBookmark, toggleBookmark, publishOfflineNotes };
}

export { useSpecialNotes };
