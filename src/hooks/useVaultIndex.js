import { useCallback, useEffect, useRef, useState } from 'react';

import { mapWithConcurrency, withRetry } from '../lib/concurrency.js';
import { driveGetFileContent } from '../lib/driveApi.js';
import { extractTags } from '../lib/markdownParse.js';
import { idbClear, idbDeleteMany, idbGet, idbGetAll, idbPut } from '../lib/indexedDb.js';
import { FETCH_CONCURRENCY, STORE_BODIES } from '../lib/vaultConfig.js';


// ---------------------------------------------------------------------------
// Full-text search / tag index. `noteBodyCache` (RAM) lets the tab search
// and list tags across the whole vault without fetching on every
// keystroke. Each body is also kept in IndexedDB (STORE_BODIES) with the
// Drive modifiedTime it was read at, so a page load only fetches notes
// that changed since (useVaultSync's sync pass) instead of the whole
// vault. Both are wiped on sign-out / vault switch by releaseSearchIndex().
// ---------------------------------------------------------------------------
const noteBodyCache = new Map(); // fileId -> content string, RAM only

const searchIndexListeners = new Set();


function bumpSearchIndexVersion() {
  searchIndexListeners.forEach((fn) => fn());
}


// Bumped on every wipe. A Drive read that started before a sign-out can
// finish after it; passing the epoch it started in to rememberBody keeps
// that late result from being written back.
let indexEpoch = 0;
const currentIndexEpoch = () => indexEpoch;

function releaseSearchIndex() {
  indexEpoch += 1;
  noteBodyCache.clear();
  docCache.clear();
  idbClear(STORE_BODIES).catch(() => {});
  bumpSearchIndexVersion();
}


// Databases, boards and timelines (the kinds lib/fileText.js reads), kept the
// same way as note bodies but apart from them, so tags and word search over
// notes never see their JSON.
const docCache = new Map(); // id -> { modifiedTime, content }
const cachedDoc = (fileId) => docCache.get(fileId);

// Brings `files` into docCache: from the device, else with `getContent(id)`.
// Resolves to how many could not be read and how many were downloaded.
async function loadDocs(files, getContent) {
  const queue = files.filter((f) => docCache.get(f.id)?.modifiedTime !== f.modifiedTime);
  const epoch = indexEpoch;
  let failed = 0;
  let fetched = 0;
  const worker = async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      try {
        const saved = await idbGet(STORE_BODIES, f.id).catch(() => null);
        const kept = saved && saved.modifiedTime === f.modifiedTime;
        const content = kept ? saved.content : await getContent(f.id);
        if (epoch !== indexEpoch) return;
        docCache.set(f.id, { modifiedTime: f.modifiedTime, content });
        if (!kept) {
          fetched += 1;
          idbPut(STORE_BODIES, { fileId: f.id, modifiedTime: f.modifiedTime, content }).catch(() => {});
        }
      } catch {
        failed += 1;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, queue.length) }, worker));
  return { failed, fetched };
}


// Records a note's body. With the Drive `modifiedTime` the body belongs to,
// it is also kept on the device; without one the stored copy is dropped (it
// can no longer be trusted) and the note is fetched again on the next load.
// Storage failures (quota, private mode) only cost that refetch.
function rememberBody(fileId, content, modifiedTime, epoch = indexEpoch) {
  if (epoch !== indexEpoch) return;
  noteBodyCache.set(fileId, content);
  (modifiedTime ? idbPut(STORE_BODIES, { fileId, modifiedTime, content }) : idbDeleteMany(STORE_BODIES, [fileId])).catch(() => {});
}


function forgetBodies(fileIds) {
  fileIds.forEach((id) => noteBodyCache.delete(id));
  idbDeleteMany(STORE_BODIES, fileIds).catch(() => {});
}


// On startup: fills noteBodyCache from the device for every note in
// `files` (cached metadata) whose stored body was read at the same
// modifiedTime. Anything else is left for the sync pass / ensureIndexed.
async function seedBodiesFromDevice(files) {
  const rows = await idbGetAll(STORE_BODIES).catch(() => []);
  const timeById = new Map(files.filter((f) => f.kind === 'note').map((f) => [f.id, f.modifiedTime]));
  let seeded = 0;
  rows.forEach((r) => {
    if (timeById.get(r.fileId) !== r.modifiedTime || noteBodyCache.has(r.fileId)) return;
    noteBodyCache.set(r.fileId, r.content);
    seeded += 1;
  });
  if (seeded) bumpSearchIndexVersion();
}


// Fetches (and caches) every note body not already in noteBodyCache, with
// bounded concurrency — the same approach useVaultSync uses for the
// wikilink pass. Called automatically in the background after the first
// sync, and again (awaited) the moment the Search or Tags panel opens, so
// results are never silently incomplete.
function useVaultIndex(token, filesMeta) {
  const [version, setVersion] = useState(0);
  const [building, setBuilding] = useState(false);
  const [progress, setProgress] = useState({ loaded: 0, total: 0 });
  const inFlight = useRef(false);

  useEffect(() => {
    const listener = () => setVersion((v) => v + 1);
    searchIndexListeners.add(listener);
    return () => searchIndexListeners.delete(listener);
  }, []);

  const ensureIndexed = useCallback(async () => {
    if (!token || inFlight.current) return;
    const notes = filesMeta.filter((f) => f.kind === 'note');
    const missing = notes.filter((f) => !noteBodyCache.has(f.id));
    if (!missing.length) return;
    inFlight.current = true;
    setBuilding(true);
    const epoch = indexEpoch;
    let loaded = 0;
    setProgress({ loaded: 0, total: missing.length });
    await mapWithConcurrency(missing, FETCH_CONCURRENCY, async (file) => {
      try {
        const content = await withRetry(() => driveGetFileContent(token, file.id));
        rememberBody(file.id, content, file.modifiedTime, epoch);
      } catch {
        // leave it unindexed; a later sync/search retry can pick it up
      }
      loaded += 1;
      setProgress({ loaded, total: missing.length });
      if (loaded % 10 === 0) bumpSearchIndexVersion();
    });
    bumpSearchIndexVersion();
    inFlight.current = false;
    setBuilding(false);
  }, [token, filesMeta]);

  // Kick off background indexing shortly after the vault's file list first
  // appears, so Search/Tags are usually ready before the user opens them.
  useEffect(() => {
    if (!token || !filesMeta.length) return;
    const t = setTimeout(() => ensureIndexed(), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, filesMeta.length]);

  const getBody = useCallback((fileId) => noteBodyCache.get(fileId) || '', []);
  const updateBody = useCallback((fileId, content, modifiedTime) => {
    rememberBody(fileId, content, modifiedTime);
    bumpSearchIndexVersion();
  }, []);
  const indexedCount = filesMeta.filter((f) => f.kind === 'note' && noteBodyCache.has(f.id)).length;
  const totalNotes = filesMeta.filter((f) => f.kind === 'note').length;

  return {
    ensureIndexed,
    building,
    progress,
    getBody,
    updateBody,
    ready: indexedCount === totalNotes,
    indexedCount,
    totalNotes,
    version
  };
}


// Tag index: tag -> [{ file }] built from every indexed note's body.
function buildTagIndex(filesMeta, getBody) {
  const byTag = new Map();
  filesMeta.forEach((f) => {
    if (f.kind !== 'note') return;
    const body = getBody(f.id);
    if (!body) return;
    extractTags(body).forEach((tag) => {
      const key = tag.toLowerCase();
      if (!byTag.has(key)) byTag.set(key, { tag, files: [] });
      byTag.get(key).files.push(f);
    });
  });
  return Array.from(byTag.values()).sort((a, b) => a.tag.localeCompare(b.tag));
}


// Turns the flat tag list above into a nested-tag tree for display: every
// prefix of a nested tag ("project" and "project/alpha" for a note tagged
// #project/alpha) becomes its own row, with `depth` for indentation and
// `count` aggregating every distinct note tagged with it or any descendant.
// Clicking a parent row still works with search's existing `tag:` semantics
// (a tag search already matches descendants of the given prefix).
function buildTagTree(tagRows) {
  const filesByPath = new Map(); // full path -> Set(fileId)
  tagRows.forEach(({ tag, files }) => {
    const parts = tag.split('/');
    let path = '';
    parts.forEach((part) => {
      path = path ? `${path}/${part}` : part;
      if (!filesByPath.has(path)) filesByPath.set(path, new Set());
      files.forEach((f) => filesByPath.get(path).add(f.id));
    });
  });
  return Array.from(filesByPath.keys())
    .sort((a, b) => a.localeCompare(b))
    .map((path) => {
      const parts = path.split('/');
      return { path, name: parts[parts.length - 1], depth: parts.length - 1, count: filesByPath.get(path).size };
    });
}

export { cachedDoc, loadDocs, noteBodyCache, rememberBody, currentIndexEpoch, forgetBodies, seedBodiesFromDevice, searchIndexListeners, bumpSearchIndexVersion, releaseSearchIndex, useVaultIndex, buildTagIndex, buildTagTree };
