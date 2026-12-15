// ---------------------------------------------------------------------------
// In-browser replacement for the removed server/python/statements_engine.py
// embed() (formerly sentence-transformers/all-MiniLM-L6-v2 running under
// PyTorch, in a long-running Python process kept warm specifically so the
// model didn't need reloading per request). Runs the exact
// same model, converted to ONNX (Xenova/all-MiniLM-L6-v2), via
// @xenova/transformers' in-browser WASM/WebGPU runtime — no server
// round-trip, no separate host to keep warm.
//
// Model weights are fetched from Hugging Face's CDN on first use and cached
// by @xenova/transformers itself via the browser's Cache Storage API (a
// separate mechanism from the service worker's workbox cache in
// vite.config.js) — so this needs network access to huggingface.co (or a
// configured mirror, see env.remoteHost below) the first time, but not on
// later sessions. That's a new runtime network dependency the old
// Vercel/Render deploy never had; worth confirming huggingface.co is
// reachable from wherever this ships.
//
// Caching: a Map for this session, backed by an IndexedDB store keyed by
// the exact phrase text, so a list of thousands is only run through the
// model once per device, not once per session.
// ---------------------------------------------------------------------------

import { pipeline, env } from '@xenova/transformers';

// Fetch models from the default remote host rather than expecting local
// model files bundled into the app; let the library manage its own
// browser-cache of the downloaded weights.
env.allowLocalModels = false;
env.useBrowserCache = true;

const MODEL_ID = 'Xenova/all-MiniLM-L6-v2';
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

const DB_NAME = 'store-spark-embeddings';
const DB_STORE = 'vectors';
const BATCH = 16;
let dbPromise = null;

// Resolves to null when IndexedDB is unavailable; embeddings are then just
// recomputed each session.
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

// Encodes phrases to embeddings (Float32Array per phrase, mean-pooled +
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
      const output = await extractor(batch, { pooling: 'mean', normalize: true });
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

export { embed, cosineSimilarity };
