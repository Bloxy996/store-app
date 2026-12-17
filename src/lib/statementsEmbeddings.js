// ---------------------------------------------------------------------------
// The one in-browser meaning model behind both Sparks (Sort, Place, Similar,
// Lookup, similar-while-typing) and Chat's passage search:
// Snowflake/snowflake-arctic-embed-s, an ONNX build run by
// @xenova/transformers in the similarity worker. Picked over
// all-MiniLM-L6-v2 after a test on a real store: it finds the passage that
// answers a reworded question more often, at the same speed.
//
// It is a retrieval model, so two things differ from a plain sentence
// model:
//   - A question is embedded with QUERY_PREFIX (embedQuery); the texts it
//     is matched against are embedded as they are.
//   - Any two short phrases score a cosine near 0.8. phraseCloseness()
//     stretches that back to 0..1 for the Sparks engine, whose weights
//     expect unrelated phrases near 0.
//
// Model weights are fetched from Hugging Face's CDN on first use and cached
// by @xenova/transformers in the browser's Cache Storage, so first use
// needs network once.
//
// The model itself runs in helper workers (lib/embedWorker.js, started by
// the page on this worker's request), up to
// MAX_HELPERS copies side by side, each on its own processor core: one copy
// reads a store of thousands several times slower. Texts waiting to be read
// are grouped by length (the model pads a group to its longest text, so a
// long passage in a group of short ones wastes most of the work).
//
// Caching: a Map for this session, backed by an IndexedDB store keyed by
// the exact text, so a store of thousands is only run through the model
// once per device. The database is named after the model; the one left by
// the previous model is deleted.
// ---------------------------------------------------------------------------

const MODEL_ID = 'Snowflake/snowflake-arctic-embed-s';
const QUERY_PREFIX = 'Represent this sentence for searching relevant passages: ';
// Cosine below which two phrases count as unrelated (see the header).
const PHRASE_FLOOR = 0.75;
const MAX_CACHE_ENTRIES = 40000;

const embeddingCache = new Map();

let embedding = 0; // embed() calls in progress
// Only between jobs: a job in progress still needs what it found cached.
function maybeTrimCache() {
  if (!embedding && embeddingCache.size > MAX_CACHE_ENTRIES) embeddingCache.clear();
}

const DB_NAME = 'store-embeddings-arctic-s';
const OLD_DB_NAME = 'store-spark-embeddings';
const DB_STORE = 'vectors';
let dbPromise = null;

// Resolves to null when IndexedDB is unavailable; embeddings are then just
// recomputed each session.
function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        indexedDB.deleteDatabase(OLD_DB_NAME);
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

async function readStored(phrases) {
  const db = await openDb();
  if (!db || !phrases.length) return;
  await new Promise((resolve) => {
    const tx = db.transaction(DB_STORE, 'readonly');
    const store = tx.objectStore(DB_STORE);
    phrases.forEach((p) => {
      store.get(p).onsuccess = (e) => e.target.result && embeddingCache.set(p, e.target.result);
    });
    tx.oncomplete = resolve;
    tx.onerror = resolve;
    tx.onabort = resolve;
  });
}

async function writeStored(phrases) {
  const db = await openDb();
  if (!db) return;
  await new Promise((resolve) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    const store = tx.objectStore(DB_STORE);
    phrases.forEach((p) => store.put(embeddingCache.get(p), p));
    tx.oncomplete = resolve;
    tx.onerror = resolve;
    tx.onabort = resolve;
  });
}

// --- Reading texts with the model ----------------------------------------
// Texts waiting for the model, as groups; a helper takes the next group
// when it is free. `inflight` holds a promise per text being read or
// waiting, so two jobs wanting the same text share one reading.
const groups = [];
const inflight = new Map();
const helpers = [];
let idleTimer = null;
// Set once one copy has read something, so the model is downloaded: the
// other copies wait for that instead of each downloading it at once.
let modelLoaded = false;
// Copies of the model: one per spare core, fewer on a device short of memory.
const MAX_HELPERS = Math.max(1, Math.min(4, (self.navigator?.hardwareConcurrency || 2) - 1, (self.navigator?.deviceMemory || 8) <= 4 ? 2 : 4));
const GROUP_CHARS = 800;
const MAX_GROUP = 16;

// Shortest first, in groups of up to MAX_GROUP texts whose padded size
// stays near GROUP_CHARS: a long passage goes alone.
function groupByLength(texts) {
  const sorted = texts.slice().sort((a, b) => a.length - b.length);
  const out = [];
  let cur = [];
  sorted.forEach((t) => {
    if (cur.length && (cur.length >= MAX_GROUP || (cur.length + 1) * t.length > GROUP_CHARS)) {
      out.push(cur);
      cur = [];
    }
    cur.push(t);
  });
  if (cur.length) out.push(cur);
  return out;
}

// A helper is one copy of the model in a worker of its own:
// `run(texts)` resolves to { data } or { error }. This worker cannot own
// those workers (ending it would leave them running), so it asks the page
// for one (lib/similarity.js) and talks to it over a MessagePort.
let nextHelperId = 1;
function startHelper() {
  const id = nextHelperId++;
  const { port1, port2 } = new MessageChannel();
  let waiting = null;
  port1.onmessage = ({ data }) => waiting?.(data);
  const helper = {
    id,
    busy: false,
    dead: false,
    run: (texts) =>
      new Promise((resolve) => {
        waiting = resolve;
        port1.postMessage({ model: MODEL_ID, texts });
      }),
    stop: () => {
      port1.close();
      self.postMessage({ helper: 'stop', helperId: id });
    },
    // The helper's script failed to load or it crashed: it will never answer.
    failed: (message) => {
      helper.dead = true;
      helper.stop();
      waiting?.({ error: message || 'The language model failed to start' });
    }
  };
  self.postMessage({ helper: 'start', helperId: id, port: port2 }, [port2]);
  helpers.push(helper);
  return helper;
}

// Starts as many copies as the waiting work justifies and sets them going.
function staff() {
  const wanted = modelLoaded ? Math.min(MAX_HELPERS, Math.max(1, Math.ceil(groups.length / 4))) : 1;
  while (helpers.length < wanted) startHelper();
  helpers.forEach((h) => work(h));
}

// Called by the similarity worker when the page reports a helper's error.
function helperFailed(id, message) {
  const at = helpers.findIndex((h) => h.id === id);
  if (at >= 0) helpers.splice(at, 1)[0].failed(message);
}

function fail(group, message) {
  group.texts.forEach((t) => {
    inflight.get(t)?.reject(new Error(message));
    inflight.delete(t);
  });
}

async function work(helper) {
  if (helper.busy) return;
  helper.busy = true;
  while (groups.length) {
    const group = groups.shift();
    const reply = await helper.run(group.texts);
    if (reply.error) {
      fail(group, reply.error);
      if (!helper.dead) continue;
      // With no copy left, nothing would take the waiting groups; a later
      // job starts a new copy.
      if (!helpers.length) groups.splice(0).forEach((g) => fail(g, reply.error));
      return;
    }
    const width = reply.data.length / group.texts.length;
    group.texts.forEach((t, k) => embeddingCache.set(t, reply.data.slice(k * width, (k + 1) * width)));
    await writeStored(group.texts);
    if (!modelLoaded) {
      modelLoaded = true;
      staff();
    }
    group.texts.forEach((t) => {
      inflight.get(t)?.resolve();
      inflight.delete(t);
    });
  }
  helper.busy = false;
  // Keep one copy of the model for the next question; let the others go.
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (groups.length || helpers.some((h) => h.busy)) return;
    helpers.splice(1).forEach((h) => h.stop());
  }, 30000);
}

// Queues `texts` for the model and resolves when all are in the cache.
// `urgent` groups go ahead of what is already waiting (a question the user
// is waiting on, ahead of background reading).
function readWithModel(texts, urgent, onDone) {
  const waits = [];
  const fresh = [];
  const hurry = new Set(); // groups already waiting that this job needs now
  texts.forEach((t) => {
    let entry = inflight.get(t);
    if (!entry) {
      entry = {};
      entry.promise = new Promise((resolve, reject) => Object.assign(entry, { resolve, reject }));
      inflight.set(t, entry);
      fresh.push(t);
    } else if (urgent && entry.group) hurry.add(entry.group);
    waits.push(entry.promise.then(onDone));
  });
  const added = groupByLength(fresh).map((g) => {
    const group = { texts: g };
    g.forEach((t) => (inflight.get(t).group = group));
    return group;
  });
  if (urgent) {
    const rest = groups.filter((g) => !hurry.has(g));
    const moved = groups.filter((g) => hurry.has(g));
    groups.length = 0;
    groups.push(...added, ...moved, ...rest);
  } else groups.push(...added);
  staff();
  return Promise.all(waits);
}

// Encodes phrases to embeddings (Float32Array per phrase, CLS-pooled +
// L2-normalized), in input order. Only phrases not already cached (this
// session or stored on this device) hit the model; `onProgress(done,
// total)` counts those. `background` reading gives way to other jobs.
async function embed(phrases, onProgress = () => {}, { background = false } = {}) {
  phrases = Array.from(phrases);
  maybeTrimCache();
  embedding += 1;
  try {
    return await embedNow(phrases, onProgress, background);
  } finally {
    embedding -= 1;
  }
}

async function embedNow(phrases, onProgress, background) {
  let missing = Array.from(new Set(phrases.filter((p) => !embeddingCache.has(p))));
  if (missing.length) {
    await readStored(missing);
    missing = missing.filter((p) => !embeddingCache.has(p));
  }
  if (missing.length) {
    const total = missing.length;
    let done = 0;
    onProgress(0, total);
    await readWithModel(missing, !background, () => {
      done += 1;
      if (done % 8 === 0 || done === total) onProgress(done, total);
    });
  }
  return phrases.map((p) => embeddingCache.get(p));
}

// Cosine similarity between two embeddings. embed() already L2-normalizes,
// so this is really just a dot product, but computed generally in case
// that ever changes.
function cosineSimilarity(a, b) {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

// The embedding of a question to match against embedded texts.
async function embedQuery(query) {
  return (await embed([QUERY_PREFIX + query]))[0];
}

// How alike two phrases are in meaning, 0..1, for phrase-to-phrase scoring.
function phraseCloseness(a, b) {
  return Math.max(0, Math.min(1, (cosineSimilarity(a, b) - PHRASE_FLOOR) / (1 - PHRASE_FLOOR)));
}

export { helperFailed, embed, embedQuery, cosineSimilarity, phraseCloseness };
