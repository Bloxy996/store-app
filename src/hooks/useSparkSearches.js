import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { isPhone } from '../lib/device.js';
import { driveCreateFile, driveGetFileBlob, driveGetFileContent, driveListVaultContentInFolders, driveUpdateFileContent } from '../lib/driveApi.js';
import { readFiles, runMediaJob } from '../lib/mediaSimilarity.js';
import { CANCELLED, runSimilarityJob } from '../lib/similarity.js';
import { mediaIds } from '../lib/sparkStore.js';
import { SPARK_SEARCHES_FILE_NAME, mergeSearchItems, parseSearches, planSearch, renameSearchCategory, sameDefinition, searchItems } from '../lib/sparkSearches.js';

// ---------------------------------------------------------------------------
// Saved searches (lib/sparkSearches.js) and the background work that keeps
// their result order current. A computer re-ranks a search when its sparks
// change; every write re-reads the file first and changes only its own search.
// A phone only reads the saved results, so it never has to load a model.
// ---------------------------------------------------------------------------
async function rankSearch(members, kind, query, token, onProgress) {
  if (!members.length) return { items: [], unread: [] };
  let scores;
  const unread = [];
  let ranked = members;
  if (kind === 'text') {
    scores = await runSimilarityJob('search', { query, texts: members.map((s) => s.text) }, onProgress);
  } else {
    const ids = members.map((s) => mediaIds(kind, s));
    const missed = await readFiles(kind, ids.flat(), (id) => driveGetFileBlob(token, id), onProgress);
    // A new media spark none of whose files could be read is left out, to be
    // placed once they can, rather than saved with an arbitrary zero score.
    const bad = (s) => mediaIds(kind, s).every((id) => missed.has(id));
    members.filter(bad).forEach((s) => unread.push(s.id));
    ranked = members.filter((s) => !bad(s));
    const raw = ranked.length ? await runMediaJob('search', { kind, sparks: ranked.map((s) => mediaIds(kind, s)), query }, onProgress) : [];
    scores = ranked.map((_, i) => raw[i] || 0);
  }
  const items = [...ranked]
    .map((s, i) => [s, scores[i] || 0])
    .sort((a, b) => b[1] - a[1] || b[0].createdAt - a[0].createdAt)
    .map(([s], i, list) => searchItems([s], kind, [list[i][1]])[0]);
  return { items, unread };
}

function useSparkSearches({ token, sparks, ready, storeId, internalFiles, ensureStoreFolder }) {
  const [searches, setSearches] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  const [round, setRound] = useState(0);
  const fileId = useRef(null);
  const queue = useRef(Promise.resolve());
  const running = useRef(false);
  const failed = useRef(new Set());
  // Media sparks whose files could not be read; tried again when the app
  // comes back into view or online.
  const unread = useRef(new Set());
  const store = useRef(storeId);
  const readModified = useRef('');

  useEffect(() => {
    store.current = storeId;
    fileId.current = null;
    failed.current = new Set();
    unread.current = new Set();
    readModified.current = '';
    setSearches([]);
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

  const listedFile = internalFiles.find((f) => f.name === SPARK_SEARCHES_FILE_NAME);
  const listed = listedFile?.id;
  useEffect(() => {
    if (!token || !ready || loaded) return undefined;
    fileId.current = fileId.current || listed || null;
    let stale = false;
    (fileId.current ? driveGetFileContent(token, fileId.current) : Promise.resolve(''))
      .then((raw) => {
        if (stale) return;
        readModified.current = listedFile?.modifiedTime || '';
        setSearches(parseSearches(raw));
        setLoaded(true);
      })
      .catch((err) => !stale && setError(err.message || 'Could not read the searches'));
    return () => {
      stale = true;
    };
  }, [token, ready, loaded, listed, listedFile?.modifiedTime]);

  useEffect(() => {
    if (!token || !ready || !loaded || !listed) return undefined;
    const modified = listedFile?.modifiedTime || '';
    // The file may first appear, or change on another device, after this
    // tab's initial read. Sync only refreshes its metadata, so read the
    // content again here; a phone depends on these saved rankings.
    if (fileId.current === listed && (!modified || modified === readModified.current)) return undefined;
    fileId.current = listed;
    let stale = false;
    driveGetFileContent(token, listed)
      .then((raw) => {
        if (stale) return;
        readModified.current = modified;
        setSearches(parseSearches(raw));
      })
      .catch((err) => !stale && setError(err.message || 'Could not read the searches'));
    return () => {
      stale = true;
    };
  }, [token, ready, loaded, listed, listedFile?.modifiedTime]);

  const update = useCallback(
    (change) => {
      const at = store.current;
      const done = queue.current.then(async () => {
        if (!fileId.current) {
          const folderId = await ensureStoreFolder();
          // Another device may have made the file after this tab first
          // looked: check Drive before creating, or the searches split
          // across two files of the same name.
          const existing = (await driveListVaultContentInFolders(token, [folderId])).find((f) => f.name === SPARK_SEARCHES_FILE_NAME);
          fileId.current = existing?.id || (await driveCreateFile(token, folderId, SPARK_SEARCHES_FILE_NAME, '[]', 'json', 'application/json')).id;
        }
        const next = change(parseSearches(await driveGetFileContent(token, fileId.current)));
        if (store.current !== at) return;
        await driveUpdateFileContent(token, fileId.current, JSON.stringify(next));
        setSearches(next);
      });
      queue.current = done.catch(() => {});
      return done;
    },
    [token, ensureStoreFolder]
  );

  useEffect(() => {
    if (isPhone || !loaded || !ready || running.current) return;
    let work = null;
    for (const search of searches) {
      for (const kind of search.kinds) {
        const fullPlan = planSearch(search, kind, sparks);
        if (!fullPlan) continue;
        // A media spark whose files could not be read stays out of the saved
        // results until the app is online/visible again; an unchanged one
        // keeps its old score because it needn't be read again.
        const fresh = fullPlan.fresh.filter((s) => !unread.current.has(s.id));
        if (!fresh.length && fullPlan.fresh.length) continue;
        const plan = { ...fullPlan, fresh };
        const key = `${search.id}|${kind}|${plan.fresh.map((s) => `${s.id}:${s.text}:${[...(s.imageFileIds || []), ...(s.audioFileIds || []), ...(s.videoFileIds || [])].join()}`).join()}`;
        if (!failed.current.has(key)) work = { search, kind, plan, key };
        if (work) break;
      }
      if (work) break;
    }
    if (!work) return;
    const { search, kind, plan, key } = work;
    running.current = true;
    setError('');
    const onProgress = (p) => setProgress({ ...p, id: search.id });
    onProgress({ label: 'Searching', done: 0, total: 0 });
    (async () => {
      try {
        const ranked = await rankSearch(plan.fresh, kind, search.query, token, onProgress);
        ranked.unread.forEach((id) => unread.current.add(id));
        const items = mergeSearchItems(plan, kind, ranked.items, new Set(ranked.unread));
        await update((list) => list.map((s) => (s.id === search.id && sameDefinition(s, search) ? { ...s, results: { ...s.results, [kind]: items } } : s)));
      } catch (err) {
        if (err.message !== CANCELLED) {
          failed.current.add(key);
          setError(err.message || 'Searching failed');
        }
      } finally {
        running.current = false;
        setProgress(null);
        setRound((n) => n + 1);
      }
    })();
  }, [searches, sparks, loaded, ready, round, token, update]);

  const saveSearch = useCallback(
    (search) =>
      update((list) =>
        list.some((s) => s.id === search.id)
          ? list.map((s) => {
              if (s.id !== search.id) return s;
              const next = { ...s, ...search };
              if (!sameDefinition(s, next)) next.results = {};
              return next;
            })
          : [...list, { results: {}, ...search }]
      ),
    [update]
  );
  const deleteSearch = useCallback((id) => update((list) => list.filter((s) => s.id !== id)), [update]);
  const renameCategory = useCallback((from, to) => (searches.length ? update((list) => renameSearchCategory(list, from, to)) : Promise.resolve()), [searches.length, update]);

  return useMemo(() => ({ searches, loaded, progress, error, saveSearch, deleteSearch, renameCategory }), [searches, loaded, progress, error, saveSearch, deleteSearch, renameCategory]);
}

export { useSparkSearches };
