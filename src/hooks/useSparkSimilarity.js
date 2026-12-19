import { useCallback, useMemo, useRef, useState } from 'react';

import { CANCELLED, cancelSimilarityJobs, runSimilarityJob } from '../lib/similarity.js';

// Similarity actions for sparks: sort a set of sparks, place unsorted ones
// into a sorted set, rank sparks against one or several phrases, and spell
// check text. The work runs in a
// Web Worker (lib/similarity.js); this hook lives in App.jsx so a job keeps
// going, and its result is still saved, after the Sparks tab is closed.
// `job` is { label, done, total } while one is running, else null.
function useSparkSimilarity(sparks, saveSparks, busy) {
  const [job, setJob] = useState(null);
  const [error, setError] = useState('');
  const latest = useRef(sparks);
  latest.current = sparks;
  const running = useRef(false);
  const busyRef = useRef(busy);
  busyRef.current = busy;

  const run = useCallback(async (label, op, args) => {
    if (running.current) return null;
    running.current = true;
    setError('');
    setJob({ label, done: 0, total: 0 });
    try {
      return await runSimilarityJob(op, args, (p) => setJob(p.label === 'Reading sparks' && !p.done ? { ...p, label: 'Loading the language model' } : p));
    } catch (err) {
      if (err.message !== CANCELLED) setError(err.message || 'Similarity failed');
      return null;
    } finally {
      running.current = false;
      setJob(null);
    }
  }, []);

  // Sorts the sparks with these ids by similarity. Sparks already sorted
  // keep their order and the others are placed among them, unless `resort`
  // (or nothing is sorted yet), which orders the whole set from scratch.
  // The set keeps the positions it already has in the stored list, so
  // sparks outside it are not moved.
  const sortSparks = useCallback(
    async (ids, { resort = false } = {}) => {
      const idSet = new Set(ids);
      const picked = latest.current.filter((s) => idSet.has(s.id) && s.text);
      const sorted = picked.filter((s) => s.sorted);
      const fresh = picked.filter((s) => !s.sorted).sort((a, b) => a.createdAt - b.createdAt);
      if (picked.length < 2 || (!resort && sorted.length && !fresh.length)) return;
      const full = resort || !sorted.length;
      const input = [...sorted, ...fresh];
      const texts = input.map((s) => s.text);
      const order = full ? await run('Sorting', 'sort', { texts }) : await run('Placing', 'place', { texts, freshCount: fresh.length });
      if (!order) return;
      // Let a save that is still in flight (a delete, a capture) land first,
      // so the order is applied to the list as it is after that save.
      while (busyRef.current) await new Promise((resolve) => setTimeout(resolve, 100));
      const current = latest.current;
      const byId = new Map(current.map((s) => [s.id, s]));
      const ordered = order.map((i) => byId.get(input[i].id)).filter(Boolean);
      // Nothing left to reorder (deleted meanwhile, or the vault changed).
      if (ordered.length < 2) return;
      const moved = new Set(ordered.map((s) => s.id));
      const next = current.slice();
      let k = 0;
      current.forEach((s, slot) => {
        if (moved.has(s.id)) next[slot] = { ...ordered[k++], sorted: true };
      });
      try {
        await saveSparks(next);
      } catch (err) {
        setError(err.message || 'Could not save the sorted sparks');
      }
    },
    [run, saveSparks]
  );

  // Scores the sparks with these ids against `query`. Resolves to a
  // Map(id -> score), or null if cancelled or failed.
  const findSimilar = useCallback(
    async (query, ids) => {
      const idSet = new Set(ids);
      const picked = latest.current.filter((s) => idSet.has(s.id) && s.text);
      if (!picked.length) return new Map();
      const scores = await run('Searching', 'search', { query, texts: picked.map((s) => s.text) });
      return scores && new Map(picked.map((s, i) => [s.id, scores[i]]));
    },
    [run]
  );

  // For each phrase in `queries`, the `n` sparks (among these ids) most like
  // it. Resolves to [{ query, matches: [{ id, score }] }], or null.
  const lookupSimilar = useCallback(
    async (queries, ids, n) => {
      const idSet = new Set(ids);
      const picked = latest.current.filter((s) => idSet.has(s.id) && s.text);
      if (!picked.length || !queries.length) return [];
      const found = await run('Looking up', 'lookup', { queries, texts: picked.map((s) => s.text), n });
      return found && found.map((r) => ({ query: r.query, matches: r.matches.map((m) => ({ id: picked[m.index].id, score: m.score })) }));
    },
    [run]
  );

  // The `n` sparks most like `text`, for the "similar sparks" list shown
  // while a new spark is typed. Quiet: no progress bar, and it does not
  // wait for or block a running job. Resolves to [{ spark, score }], or
  // null if it failed or was cancelled.
  const suggestSimilar = useCallback(async (text, n = 5) => {
    const picked = latest.current.filter((s) => s.text);
    if (!picked.length || !text.trim()) return [];
    try {
      const [found] = await runSimilarityJob('lookup', { queries: [text.trim()], texts: picked.map((s) => s.text), n });
      return found.matches.map((m) => ({ spark: picked[m.index], score: m.score }));
    } catch {
      return null;
    }
  }, []);

  // Resolves to [{ phrase, issues: [{ word, suggestion }] }], or null.
  const checkSpelling = useCallback((phrases, known = []) => run('Checking spelling', 'spell', { phrases, known }), [run]);

  return useMemo(
    () => ({ job, error, sortSparks, findSimilar, lookupSimilar, suggestSimilar, checkSpelling, cancel: cancelSimilarityJobs }),
    [job, error, sortSparks, findSimilar, lookupSimilar, suggestSimilar, checkSpelling]
  );
}

export { useSparkSimilarity };
