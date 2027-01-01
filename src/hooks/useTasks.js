import { useCallback, useEffect, useRef, useState } from 'react';

import { driveCreateFile, driveGetFileContent, driveListVaultContentInFolders, driveUpdateFileContent } from '../lib/driveApi.js';
import { TASKS_FILE_NAME, applyTaskMutation, makeTaskId, mergeTasks, parseTasksFile, serializeTasksFile, visibleTasks } from '../lib/taskStore.js';

// The shared checkbox task list. Rows live in `.store/tasks.json` (see
// lib/taskStore.js): RAM-only here, Drive is the source of truth, and every
// mutation round-trips immediately. Writes are serialized in this tab and
// merged row-wise against Drive so a phone/web change does not overwrite an
// independent change made elsewhere.
function useTasks(token, folder, sync, ensureStoreFolder) {
  const [tasks, setTasks] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const idsRef = useRef({ folderId: null, tasksFileId: null });
  const tasksRef = useRef([]);
  const lastRawRef = useRef('');
  const fileStampRef = useRef('');
  const storeGenRef = useRef(0);
  const persistTail = useRef(Promise.resolve());
  const busyCount = useRef(0);

  useEffect(() => {
    idsRef.current = { folderId: null, tasksFileId: null };
    tasksRef.current = [];
    lastRawRef.current = '';
    fileStampRef.current = '';
    storeGenRef.current += 1;
    setTasks([]);
    setLoaded(false);
    setError('');
  }, [folder?.id]);

  const tasksFile = sync.internalFiles.find((f) => f.name === TASKS_FILE_NAME && (!sync.internalFolder || f.parents?.[0] === sync.internalFolder.id));
  const fileStamp = tasksFile ? `${tasksFile.id}:${tasksFile.modifiedTime || ''}` : '';

  useEffect(() => {
    if (!token || !folder?.id) return;
    if (!sync.internalFolder) {
      if (sync.lastSyncedAt) setLoaded(true);
      return;
    }
    idsRef.current.folderId = sync.internalFolder.id;
    if (!tasksFile) {
      setLoaded(true);
      return;
    }
    if (fileStampRef.current === fileStamp) return;
    let cancelled = false;
    fileStampRef.current = fileStamp;
    idsRef.current.tasksFileId = tasksFile.id;
    driveGetFileContent(token, tasksFile.id)
      .then((raw) => {
        if (cancelled) return;
        lastRawRef.current = raw;
        tasksRef.current = parseTasksFile(raw);
        setTasks(tasksRef.current);
        setLoaded(true);
      })
      .catch((err) => {
        if (cancelled) return;
        fileStampRef.current = '';
        setError(err.message || 'Failed to load tasks');
        setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [token, folder?.id, sync.internalFolder, sync.lastSyncedAt, tasksFile, fileStamp]);

  const ensureTasksFile = useCallback(async () => {
    const gen = storeGenRef.current;
    if (idsRef.current.tasksFileId) return idsRef.current;
    const folderId = await ensureStoreFolder();
    idsRef.current.folderId = folderId;
    const existing = (await driveListVaultContentInFolders(token, [folderId])).find((item) => item.name === TASKS_FILE_NAME);
    if (existing) {
      idsRef.current.tasksFileId = existing.id;
      // Do not make this file the merge baseline: the tab has not seen its
      // rows yet, so doing that would drop them from the pending first write.
      fileStampRef.current = `${existing.id}:${existing.modifiedTime || ''}`;
      return idsRef.current;
    }
    const empty = serializeTasksFile([]);
    const created = await driveCreateFile(token, folderId, TASKS_FILE_NAME, empty, 'json', 'application/json');
    if (gen !== storeGenRef.current) throw new Error('The store changed while saving.');
    idsRef.current.tasksFileId = created.id;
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
      const localNext = change(tasksRef.current);
      const { tasksFileId } = await ensureTasksFile();
      const raw = await driveGetFileContent(token, tasksFileId);
      const base = parseTasksFile(lastRawRef.current);
      const remote = parseTasksFile(raw);
      const next = raw === lastRawRef.current ? localNext : mergeTasks(base, localNext, remote);
      const body = serializeTasksFile(next);
      const updated = await driveUpdateFileContent(token, tasksFileId, body);
      if (gen !== storeGenRef.current) return;
      lastRawRef.current = body;
      fileStampRef.current = `${tasksFileId}:${updated.modifiedTime || ''}`;
      tasksRef.current = next;
      setTasks(next);
    });
    persistTail.current = run.catch(() => {});
    return run;
  }, [token, ensureTasksFile]);

  const mutate = useCallback(async (mutation) => {
    startBusy();
    setError('');
    const optimistic = applyTaskMutation(tasksRef.current, mutation);
    tasksRef.current = optimistic;
    setTasks(optimistic);
    try {
      await persist((current) => applyTaskMutation(current, mutation));
    } catch (err) {
      setError(err.message || 'Failed to save tasks');
      throw err;
    } finally {
      endBusy();
    }
  }, [persist, startBusy, endBusy]);

  const addTask = useCallback((text, tag) => mutate({ op: 'add', id: makeTaskId(), text, tag }), [mutate]);
  const setTaskDone = useCallback((id, done) => mutate({ op: 'toggle', id, done }), [mutate]);
  const deleteTask = useCallback((id) => mutate({ op: 'delete', id }), [mutate]);

  return { tasks, visibleTasks: visibleTasks(tasks), loaded, busy, error, addTask, setTaskDone, deleteTask };
}

export { useTasks };
