import { useCallback, useEffect, useRef, useState } from 'react';

import { encodeBody, decodeBody, needsBodyReencode } from '../lib/bodyEncoding.js';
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
  // One read of the body store, not one transaction per file: bulk vaults
  // can have thousands of structured files.
  const savedRows = queue.length ? await idbGetAll(STORE_BODIES).catch(() => []) : [];
  const savedById = new Map(savedRows.map((r) => [r.fileId, r]));
  let failed = 0;
  let fetched = 0;
  const worker = async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      try {
        const saved = savedById.get(f.id);
        const savedContent = saved && saved.modifiedTime === f.modifiedTime ? await decodeBody(saved) : null;
        const content = savedContent !== null ? savedContent : await getContent(f.id);
        if (epoch !== indexEpoch) return;
        docCache.set(f.id, { modifiedTime: f.modifiedTime, content });
        if (savedContent === null) {
          fetched += 1;
          writeBody(f.id, f.modifiedTime, content, epoch).catch(() => {});
        }
      } catch {
        failed += 1;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, queue.length) }, worker));
  return { failed, fetched };
}


// Compression is asynchronous, so writes for one body are serialized:
// otherwise a slow older encode could land after a newer edit. Deletions
// share the same lane for the same reason.
const bodyWriteTails = new Map();

function enqueueBodyWrite(fileId, work) {
  const run = (bodyWriteTails.get(fileId) || Promise.resolve()).then(work);
  bodyWriteTails.set(fileId, run.catch(() => {}));
  return run;
}

async function writeBody(fileId, modifiedTime, content, epoch = indexEpoch) {
  return enqueueBodyWrite(fileId, async () => {
    const encoded = await encodeBody(content);
    if (epoch !== indexEpoch) return;
    await idbPut(STORE_BODIES, { fileId, modifiedTime, ...encoded });
  });
}

// Records a note's body. With the Drive `modifiedTime` the body belongs to,
// it is also kept on the device; without one the stored copy is dropped (it
// can no longer be trusted) and the note is fetched again on the next load.
// Storage failures (quota, private mode) only cost that refetch.
function rememberBody(fileId, content, modifiedTime, epoch = indexEpoch) {
  if (epoch !== indexEpoch) return;
  noteBodyCache.set(fileId, content);
  (modifiedTime ? writeBody(fileId, modifiedTime, content, epoch) : enqueueBodyWrite(fileId, () => idbDeleteMany(STORE_BODIES, [fileId]))).catch(() => {});
}


function forgetBodies(fileIds) {
  fileIds.forEach((id) => {
    noteBodyCache.delete(id);
    enqueueBodyWrite(id, () => idbDeleteMany(STORE_BODIES, [id])).catch(() => {});
  });
}


// Drops cached bodies/docs for anything Drive no longer lists (or for a
// vault left behind by a switch). The metadata cache prunes itself every
// sync; without this pass their bodies could otherwise sit on the device
// indefinitely.
async function pruneBodies(validIds) {
  const rows = await idbGetAll(STORE_BODIES).catch(() => []);
  const stale = rows.map((r) => r.fileId).filter((id) => !validIds.has(id));
  if (!stale.length) return;
  stale.forEach((id) => {
    noteBodyCache.delete(id);
    docCache.delete(id);
    enqueueBodyWrite(id, () => idbDeleteMany(STORE_BODIES, [id])).catch(() => {});
  });
}


// On startup: fills noteBodyCache from the device for every note in
// `files` (cached metadata) whose stored body was read at the same
// modifiedTime. Anything else is left for the sync pass / ensureIndexed.
async function seedBodiesFromDevice(files) {
  const rows = await idbGetAll(STORE_BODIES).catch(() => []);
  const timeById = new Map(files.filter((f) => f.kind === 'note').map((f) => [f.id, f.modifiedTime]));
  let seeded = 0;
  const candidates = rows.filter((r) => timeById.get(r.fileId) === r.modifiedTime && !noteBodyCache.has(r.fileId));
  await mapWithConcurrency(candidates, 4, async (r) => {
    const content = await decodeBody(r);
    if (content === null) return;
    noteBodyCache.set(r.fileId, content);
    seeded += 1;
    // Plain rows left by older versions shrink lazily as they are read.
    if (r.encoding !== 'gzip') {
      enqueueBodyWrite(r.fileId, async () => {
        const encoded = await encodeBody(content);
        const current = await idbGet(STORE_BODIES, r.fileId).catch(() => null);
        // A save queued before this migration must win even when this row
        // was read before it. Every body write uses this same per-file lane.
        if (current?.modifiedTime === r.modifiedTime && needsBodyReencode(current, encoded)) await idbPut(STORE_BODIES, { fileId: r.fileId, modifiedTime: r.modifiedTime, ...encoded });
      }).catch(() => {});
    }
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

export { cachedDoc, loadDocs, noteBodyCache, rememberBody, currentIndexEpoch, forgetBodies, pruneBodies, seedBodiesFromDevice, searchIndexListeners, bumpSearchIndexVersion, releaseSearchIndex, useVaultIndex, buildTagIndex, buildTagTree };
