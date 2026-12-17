// The meaning model itself: loads it on first call and reads a group of
// texts. Used by lib/embedWorker.js (see statementsEmbeddings.js).
import { pipeline, env } from '@xenova/transformers';

// Fetch models from the default remote host rather than expecting local
// model files bundled into the app; let the library manage its own
// browser-cache of the downloaded weights.
env.allowLocalModels = false;
env.useBrowserCache = true;

let extractorPromise = null;

// -> { data: Float32Array (texts.length vectors, end to end) } or { error }
async function runModel(model, texts) {
  try {
    if (!extractorPromise) extractorPromise = pipeline('feature-extraction', model);
    const extractor = await extractorPromise;
    const output = await extractor(texts, { pooling: 'cls', normalize: true });
    return { data: Float32Array.from(output.data) };
  } catch (err) {
    extractorPromise = null;
    return { error: err?.message || String(err) };
  }
}

export { runModel };
