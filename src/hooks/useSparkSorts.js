import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { isPhone } from '../lib/device.js';
import { driveCreateFile, driveGetFileBlob, driveGetFileContent, driveUpdateFileContent } from '../lib/driveApi.js';
import { readFiles, runMediaJob } from '../lib/mediaSimilarity.js';
import { CANCELLED, runSimilarityJob } from '../lib/similarity.js';
import { mediaIds } from '../lib/sparkStore.js';
import { SPARK_SORTS_FILE_NAME, parseSorts, planSort, renameSortCategory, sortItems } from '../lib/sparkSorts.js';

// ---------------------------------------------------------------------------
// The saved sorts (lib/sparkSorts.js) and the background work that keeps
// their order current: whenever the sparks or a sort change, new and edited
// sparks are placed and the likeness of neighbours is measured. Owned by
// App.jsx, so it runs whatever page is open. Every write re-reads the file
// first and changes only its own sort.
// `progress` is { id, label, done, total } while a sort is being ordered.
// ---------------------------------------------------------------------------
async function orderSort({ keep, fresh }, kind, token, onProgress, unread) {
  const input = [...keep, ...fresh];
  const op = keep.length ? 'place' : 'sort';
  let ordered;
  let scores = [];
  if (kind === 'text') {
    const texts = input.map((s) => s.text);
    if (input.length) ordered = (await runSimilarityJob(op, { texts, freshCount: fresh.length }, onProgress)).map((i) => input[i]);
    else ordered = [];
    if (ordered.length > 1) scores = await runSimilarityJob('chain', { texts: ordered.map((s) => s.text) }, onProgress);
  } else {
    const files = input.map((s) => mediaIds(kind, s));
    const missed = input.length ? await readFiles(kind, files.flat(), (id) => driveGetFileBlob(token, id), onProgress) : new Set();
    // A new spark none of whose files could be read is left out, to be placed
    // once they can, rather than saved in an arbitrary spot.
    const bad = (s) => mediaIds(kind, s).every((id) => missed.has(id));
    fresh.filter(bad).forEach((s) => unread.add(s.id));
    const placed = fresh.filter((s) => !bad(s));
    input.splice(keep.length, Infinity, ...placed);
    ordered = input.length ? (await runMediaJob(op, { kind, sparks: input.map((s) => mediaIds(kind, s)), freshCount: placed.length }, onProgress)).map((i) => input[i]) : [];
    if (ordered.length > 1) scores = await runMediaJob('chain', { kind, sparks: ordered.map((s) => mediaIds(kind, s)) }, onProgress);
  }
  return sortItems(ordered, kind, scores);
}

function useSparkSorts({ token, sparks, ready, storeId, internalFiles, ensureStoreFolder }) {
  const [sorts, setSorts] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  // Bumped to look for work again after a job ends.
  const [round, setRound] = useState(0);
  const fileId = useRef(null);
  const queue = useRef(Promise.resolve());
  const running = useRef(false);
  // Work that failed, so it isn't retried until something changes.
  const failed = useRef(new Set());
  // Sparks whose files could not be read; tried again when the app comes
  // back into view or online.
  const unread = useRef(new Set());
  const store = useRef(storeId);

  useEffect(() => {
    store.current = storeId;
    fileId.current = null;
    failed.current = new Set();
    unread.current = new Set();
    setSorts([]);
    setLoaded(false);
  }, [storeId]);

  useEffect(() => {
    const retry = () => {
      if (document.visibilityState !== 'visible' || (!failed.current.size && !unread.current.size)) return;
      failed.current = new Set();
      unread.current = new Set();
      setRound((n) => n + 1);
    };
    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', retry);
    return () => {
      window.removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', retry);
    };
  }, []);

  const listed = internalFiles.find((f) => f.name === SPARK_SORTS_FILE_NAME)?.id;
  useEffect(() => {
    if (!token || !ready || loaded) return undefined;
    fileId.current = fileId.current || listed || null;
    let stale = false;
    (fileId.current ? driveGetFileContent(token, fileId.current) : Promise.resolve(''))
      .then((raw) => {
        if (stale) return;
        setSorts(parseSorts(raw));
        setLoaded(true);
      })
      .catch((err) => !stale && setError(err.message || 'Could not read the sorts'));
    return () => {
      stale = true;
    };
  }, [token, ready, loaded, listed]);

  // `change(list) -> list`, applied to what the file holds now.
  const update = useCallback(
    (change) => {
      const at = store.current;
      const done = queue.current.then(async () => {
        if (!fileId.current) {
          const folderId = await ensureStoreFolder();
          fileId.current = (await driveCreateFile(token, folderId, SPARK_SORTS_FILE_NAME, '[]', 'json', 'application/json')).id;
        }
        const next = change(parseSorts(await driveGetFileContent(token, fileId.current)));
        if (store.current !== at) return;
        await driveUpdateFileContent(token, fileId.current, JSON.stringify(next));
        setSorts(next);
      });
      queue.current = done.catch(() => {});
      return done;
    },
    [token, ensureStoreFolder]
  );

  useEffect(() => {
    // Not on a phone, where the models may not fit: it shows the order a
    // computer saved.
    if (isPhone || !loaded || !ready || running.current) return;
    let work = null;
    for (const sort of sorts) {
      for (const kind of sort.kinds) {
        const plan = planSort(sort, kind, unread.current.size ? sparks.filter((s) => !unread.current.has(s.id)) : sparks);
        if (!plan) continue;
        const key = `${sort.id}|${kind}|${[...plan.keep, ...plan.fresh].map((s) => s.id).join()}`;
        if (!failed.current.has(key)) work = { sort, kind, plan, key };
        if (work) break;
      }
      if (work) break;
    }
    if (!work) return;
    const { sort, kind, plan, key } = work;
    running.current = true;
    setError('');
    const onProgress = (p) => setProgress({ ...p, id: sort.id });
    onProgress({ label: 'Sorting', done: 0, total: 0 });
    (async () => {
      try {
        const items = await orderSort(plan, kind, token, onProgress, unread.current);
        await update((list) => list.map((s) => (s.id === sort.id ? { ...s, order: { ...s.order, [kind]: items } } : s)));
      } catch (err) {
        // Cancel on another job stops the shared workers: just go again.
        if (err.message !== CANCELLED) {
          failed.current.add(key);
          setError(err.message || 'Sorting failed');
        }
      } finally {
        running.current = false;
        setProgress(null);
        setRound((n) => n + 1);
      }
    })();
  }, [sorts, sparks, loaded, ready, round, token, update]);

  const saveSort = useCallback(
    (sort) => update((list) => (list.some((s) => s.id === sort.id) ? list.map((s) => (s.id === sort.id ? { ...s, ...sort } : s)) : [...list, { order: {}, ...sort }])),
    [update]
  );
  const deleteSort = useCallback((id) => update((list) => list.filter((s) => s.id !== id)), [update]);
  const renameCategory = useCallback((from, to) => (sorts.length ? update((list) => renameSortCategory(list, from, to)) : Promise.resolve()), [sorts.length, update]);

  return useMemo(() => ({ sorts, loaded, progress, error, saveSort, deleteSort, renameCategory }), [sorts, loaded, progress, error, saveSort, deleteSort, renameCategory]);
}

export { useSparkSorts };
