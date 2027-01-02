import { useEffect, useMemo, useState } from 'react';
import { driveCreateFile, driveCreateFolder, driveGetFileContent, driveUpdateFileContent } from '../lib/driveApi.js';
import { deleteSegment, findSegmentsFile, parseSegments, saveSegment, SEGMENTS_FILE_NAME } from '../lib/segmentStore.js';
import { SPARK_FOLDER_NAME } from '../lib/sparkStore.js';

const LOCAL_KEY = 'store-segments';
const readLocal = () => parseSegments(localStorage.getItem(LOCAL_KEY));

function useSegments(token, folder, sync) {
  const vault = token && folder?.id ? folder.id : null;
  const store = useMemo(() => ({ queue: Promise.resolve(), folderId: null, fileId: null }), [vault]);
  const [state, setState] = useState({ store: null, items: [], ready: false, error: '' });
  const [retry, setRetry] = useState(0);
  const synced = !!vault && sync.internalVaultId === vault;
  const internal = synced ? sync.internalFolder : null;
  const internalId = internal?.id;
  const file = synced ? findSegmentsFile(sync.internalFiles) : null;
  const fileId = file?.id;
  const revision = file?.modifiedTime;

  useEffect(() => {
    if (vault && !synced) return;
    let cancelled = false;
    const load = store.queue.then(async () => {
      if (cancelled) return;
      try {
        store.folderId ||= file?.parents?.[0] || internalId;
        store.fileId ||= fileId;
        let items = !vault ? readLocal() : store.fileId ? parseSegments(await driveGetFileContent(token, store.fileId)) : [];
        if (vault && token?.local) {
          const legacy = readLocal();
          const missing = legacy.filter((segment) => !items.some((item) => item.id === segment.id));
          if (missing.length) {
            items = [...items, ...missing];
            const body = JSON.stringify(items);
            if (store.fileId) await driveUpdateFileContent(token, store.fileId, body);
            else {
              store.folderId ||= internalId || (await driveCreateFolder(token, vault, SPARK_FOLDER_NAME)).id;
              store.fileId = (await driveCreateFile(token, store.folderId, SEGMENTS_FILE_NAME, body, 'json', 'application/json')).id;
            }
          }
          if (legacy.length) localStorage.removeItem(LOCAL_KEY);
        }
        if (!cancelled) setState({ store, items, ready: true, error: '' });
      } catch (error) {
        if (!cancelled) setState((old) => ({ store, items: old.store === store ? old.items : [], ready: false, error: error.message }));
      }
    });
    store.queue = load;
    return () => { cancelled = true; };
  }, [store, vault, token, synced, internalId, fileId, file?.parents?.[0], revision, retry]);

  const ready = state.store === store && state.ready;
  const change = (apply) => {
    if (!ready) return Promise.reject(new Error('Segment library is not ready'));
    const run = store.queue.then(async () => {
      const current = !vault ? readLocal() : store.fileId ? parseSegments(await driveGetFileContent(token, store.fileId)) : [];
      const items = apply(current);
      const body = JSON.stringify(items);
      if (!vault) localStorage.setItem(LOCAL_KEY, body);
      else if (store.fileId) await driveUpdateFileContent(token, store.fileId, body);
      else {
        store.folderId ||= internalId || (await driveCreateFolder(token, vault, SPARK_FOLDER_NAME)).id;
        store.fileId = (await driveCreateFile(token, store.folderId, SEGMENTS_FILE_NAME, body, 'json', 'application/json')).id;
      }
      setState((old) => old.store === store ? { store, items, ready: true, error: '' } : old);
    });
    store.queue = run.catch(() => {});
    return run;
  };

  return {
    items: state.store === store ? state.items : [],
    ready,
    error: state.store === store ? state.error : '',
    retry: () => setRetry((n) => n + 1),
    save: (segment) => change((items) => saveSegment(items, segment)),
    remove: (id) => change((items) => deleteSegment(items, id))
  };
}

export { useSegments };
