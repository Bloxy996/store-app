// Web Worker for similarity between image, audio or video sparks:
// runs the picture and sound models (mediaModel.js), keeps each file's
// vector in IndexedDB, and orders or scores sparks by them. A spark is a
// list of file ids; its vector is the mean of its files' vectors. One job
// per message, like similarityWorker.js:
//   in:  { id, op, kind: 'image' | 'audio' | 'video', ...args }
//   out: { id, progress: { label, done, total } }*, then { id, result } or { id, error }
// Ops:
//   missing { fileIds }                 -> the ids with no saved vector
//   untaken { fileIds }                 -> the shared files not yet imported
//   import  { fileId, entries }         -> saves a shared file's [key, vector]s
//   unshared { fileIds }                -> [key, vector] of those no shared file holds
//   shared  { keys, fileId }            -> notes that `fileId` now holds them
//   gpu                                 -> whether the model runs on the graphics chip
//   keep    { fileId, vector }          -> saves a vector another copy read
//   read    { fileId, input }           -> saves and returns one file's vector. input: Blob (image),
//                                          [Float32Array] stretches (audio) or [Blob] frames (video)
//   sort    { sparks }                  -> order (positions), similar ones together
//   place   { sparks, freshCount }      -> order with the last freshCount placed among the others
//   chain   { sparks }                  -> how alike each is to the next (-1 unknown)
//   search  { sparks, query }           -> Float32Array of scores against a typed phrase
//   copies  { sparks, floor }           -> for each spark, the position of the earlier
//                                          spark it is a copy of, or -1
import { modelId, readMedia, readWords, usingGpu } from './mediaModel.js';

const DB_NAME = 'store-media-vectors';
const DB_STORE = 'vectors';
let dbPromise = null;
const session = new Map();

// Resolves to null when IndexedDB is unavailable; vectors then last the session.
function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

// Keyed by model too, so a change of model never mixes vectors.
const keyOf = (kind, fileId) => `${modelId(kind)}:${fileId}`;

async function load(kind, fileIds) {
  const want = fileIds.map((f) => keyOf(kind, f)).filter((k) => !session.has(k));
  const db = await openDb();
  if (!db || !want.length) return;
  await new Promise((resolve) => {
    const tx = db.transaction(DB_STORE, 'readonly');
    const store = tx.objectStore(DB_STORE);
    want.forEach((k) => {
      store.get(k).onsuccess = (e) => e.target.result && session.set(k, e.target.result);
    });
    tx.oncomplete = resolve;
    tx.onerror = resolve;
    tx.onabort = resolve;
  });
}

async function save(key, vector) {
  session.set(key, vector);
  const db = await openDb();
  if (!db) return;
  await new Promise((resolve) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).put(vector, key);
    tx.oncomplete = resolve;
    tx.onerror = resolve;
    tx.onabort = resolve;
  });
}

// Marks kept beside the vectors: `s:<key>` for a vector some shared file
// holds, `f:<id>` for a shared file already imported (lib/sharedVectors.js).
async function marked(mark) {
  if (session.has(mark)) return true;
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    const req = db.transaction(DB_STORE, 'readonly').objectStore(DB_STORE).get(mark);
    req.onsuccess = () => resolve(!!req.result);
    req.onerror = () => resolve(false);
  });
}

async function shared(keys, fileId) {
  for (const key of keys) await save(`s:${key}`, 1);
  await save(`f:${fileId}`, 1);
}

async function filter(list, keep) {
  const out = [];
  for (const item of list) if (await keep(item)) out.push(item);
  return out;
}

function mean(vectors) {
  if (!vectors.length) return null;
  const out = new Float32Array(vectors[0].length);
  vectors.forEach((v) => v.forEach((x, i) => (out[i] += x)));
  let norm = 0;
  out.forEach((x) => (norm += x * x));
  norm = Math.sqrt(norm) || 1;
  return out.map((x) => x / norm);
}

// Vectors are unit length, so this is the cosine. A spark with no vector
// (its file could not be read) is like nothing.
function closeness(a, b) {
  if (!a || !b) return -1;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}

async function sparkVectors(kind, sparks) {
  await load(kind, sparks.flat());
  return sparks.map((ids) => mean(ids.map((f) => session.get(keyOf(kind, f))).filter(Boolean)));
}

// Each spark is followed by the remaining one most like it, from the first.
function sortOrder(vecs) {
  if (!vecs.length) return [];
  const order = [0];
  const left = new Set(vecs.keys());
  left.delete(0);
  while (left.size) {
    const anchor = vecs[order[order.length - 1]];
    let best = -1;
    let bestScore = -Infinity;
    left.forEach((i) => {
      const score = closeness(anchor, vecs[i]);
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    });
    order.push(best);
    left.delete(best);
  }
  return order;
}

// Same rule as statementsEngine.js's placeOrder: next to the closest one,
// on the side whose neighbour is closer.
function placeOrder(vecs, freshCount) {
  const firstFresh = vecs.length - freshCount;
  const working = Array.from({ length: firstFresh }, (_, i) => i);
  for (let i = firstFresh; i < vecs.length; i++) {
    if (!working.length || !vecs[i]) {
      working.push(i);
      continue;
    }
    let at = 0;
    working.forEach((j, k) => {
      if (closeness(vecs[i], vecs[j]) > closeness(vecs[i], vecs[working[at]])) at = k;
    });
    const score = (j) => (j === undefined ? -Infinity : closeness(vecs[i], vecs[j]));
    working.splice(score(working[at - 1]) > score(working[at + 1]) ? at : at + 1, 0, i);
  }
  return working;
}

// A copy has as many files as the spark it repeats, so none are lost with it.
function copies(vecs, floor, sizes) {
  const of = new Array(vecs.length).fill(-1);
  for (let i = 1; i < vecs.length; i++) {
    for (let j = 0; j < i; j++) {
      if (of[j] === -1 && sizes[i] === sizes[j] && closeness(vecs[i], vecs[j]) >= floor) {
        of[i] = j;
        break;
      }
    }
  }
  return of;
}

// One reading at a time: the model cannot run two at once.
let reading = Promise.resolve();
function readFile(kind, fileId, input) {
  const run = reading.then(async () => {
    const vectors = [];
    for (const part of kind === 'image' ? [input] : input) vectors.push(await readMedia(kind, part));
    const vector = mean(vectors);
    await save(keyOf(kind, fileId), vector);
    return vector;
  });
  reading = run.catch(() => {});
  return run;
}

self.onmessage = async ({ data }) => {
  const { id, op, kind } = data;
  try {
    let result;
    if (op === 'missing') {
      await load(kind, data.fileIds);
      result = data.fileIds.filter((f) => !session.has(keyOf(kind, f)));
    } else if (op === 'untaken') result = await filter(data.fileIds, async (f) => !(await marked(`f:${f}`)));
    else if (op === 'import') {
      for (const [key, vector] of data.entries) await save(key, vector);
      await shared(data.entries.map(([key]) => key), data.fileId);
      result = true;
    } else if (op === 'unshared') {
      await load(kind, data.fileIds);
      const keys = await filter(data.fileIds.map((f) => keyOf(kind, f)), async (k) => session.has(k) && !(await marked(`s:${k}`)));
      result = keys.map((k) => [k, session.get(k)]);
    } else if (op === 'shared') result = await shared(data.keys, data.fileId);
    else if (op === 'gpu') result = await usingGpu();
    else if (op === 'read') result = await readFile(kind, data.fileId, data.input);
    else if (op === 'keep') result = await save(keyOf(kind, data.fileId), data.vector);
    else if (op === 'sort') result = sortOrder(await sparkVectors(kind, data.sparks));
    else if (op === 'place') result = placeOrder(await sparkVectors(kind, data.sparks), data.freshCount);
    else if (op === 'chain') {
      const vecs = await sparkVectors(kind, data.sparks);
      result = vecs.slice(1).map((v, i) => Math.max(-1, Math.min(1, closeness(vecs[i], v))));
    } else if (op === 'search') {
      const vecs = await sparkVectors(kind, data.sparks);
      self.postMessage({ id, progress: { label: 'Loading the model for words', done: 0, total: 0 } });
      const q = await readWords(kind, data.query);
      result = Float32Array.from(vecs, (v) => Math.max(0, closeness(q, v)));
    } else if (op === 'copies') result = copies(await sparkVectors(kind, data.sparks), data.floor, data.sparks.map((s) => s.length));
    else throw new Error(`Unknown job: ${op}`);
    self.postMessage({ id, result });
  } catch (err) {
    self.postMessage({ id, error: err?.message || String(err) });
  }
};
