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
// Caching: a Map for this session, backed by an IndexedDB store keyed by
// the exact text, so a store of thousands is only run through the model
// once per device. The database is named after the model; the one left by
// the previous model is deleted.
// ---------------------------------------------------------------------------

import { pipeline, env } from '@xenova/transformers';

// Fetch models from the default remote host rather than expecting local
// model files bundled into the app; let the library manage its own
// browser-cache of the downloaded weights.
env.allowLocalModels = false;
env.useBrowserCache = true;

const MODEL_ID = 'Snowflake/snowflake-arctic-embed-s';
const QUERY_PREFIX = 'Represent this sentence for searching relevant passages: ';
// Cosine below which two phrases count as unrelated (see the header).
const PHRASE_FLOOR = 0.75;
const MAX_CACHE_ENTRIES = 20000;

let extractorPromise = null;
const embeddingCache = new Map();

function loadExtractor() {
  if (!extractorPromise) {
    extractorPromise = pipeline('feature-extraction', MODEL_ID);
  }
  return extractorPromise;
}

function maybeTrimCache() {
  if (embeddingCache.size > MAX_CACHE_ENTRIES) embeddingCache.clear();
}

const DB_NAME = 'store-embeddings-arctic-s';
const OLD_DB_NAME = 'store-spark-embeddings';
const DB_STORE = 'vectors';
const BATCH = 16;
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

// Encodes phrases to embeddings (Float32Array per phrase, CLS-pooled +
// L2-normalized), in input order. Only phrases not already cached (this
// session or stored on this device) hit the model, a batch at a time;
// `onProgress(done, total)` counts those.
async function embed(phrases, onProgress = () => {}) {
  phrases = Array.from(phrases);
  let missing = Array.from(new Set(phrases.filter((p) => !embeddingCache.has(p))));
  if (missing.length) {
    await readStored(missing);
    missing = missing.filter((p) => !embeddingCache.has(p));
  }
  if (missing.length) {
    maybeTrimCache();
    onProgress(0, missing.length);
    const extractor = await loadExtractor();
    for (let i = 0; i < missing.length; i += BATCH) {
      const batch = missing.slice(i, i + BATCH);
      const output = await extractor(batch, { pooling: 'cls', normalize: true });
      const width = output.data.length / batch.length;
      batch.forEach((p, k) => embeddingCache.set(p, Float32Array.from(output.data.subarray(k * width, (k + 1) * width))));
      await writeStored(batch);
      onProgress(Math.min(i + BATCH, missing.length), missing.length);
    }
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

export { embed, embedQuery, cosineSimilarity, phraseCloseness };
