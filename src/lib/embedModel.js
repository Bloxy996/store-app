// The meaning model itself: loads it on first call and reads a group of
// texts. Used by lib/embedWorker.js (see statementsEmbeddings.js).
import { pipeline, env } from '@xenova/transformers';

// The library keeps its own browser cache of the downloaded weights.
env.allowLocalModels = false;
env.useBrowserCache = true;

const HUB = { remoteHost: env.remoteHost, remotePathTemplate: env.remotePathTemplate };
const SITE = new URL(import.meta.env.BASE_URL, self.location.href).href;

// The build publishes the model and the ONNX runtime with the site when it
// can (scripts/fetch-model.mjs), since some networks block huggingface.co.
// __HOSTED_MODEL__ (vite.config.js: { models, ort }) says what it published; what is missing
// comes from huggingface.co / jsDelivr, the library's defaults.
const HOSTED = __HOSTED_MODEL__;

// Points the library at the site's copy of `model`, or at huggingface.co.
function locate(fromSite) {
  if (HOSTED.ort) env.backends.onnx.wasm.wasmPaths = `${SITE}ort/`;
  env.remoteHost = fromSite ? `${SITE}models/` : HUB.remoteHost;
  env.remotePathTemplate = fromSite ? '{model}/' : HUB.remotePathTemplate;
}

// Runs `open()` (which loads the files of `model`) against the site's copy
// first; huggingface.co when there is none or it fails to load. One at a
// time per worker, since where to load from is a setting of the library.
let opening = Promise.resolve();
function openModel(model, open) {
  const run = async () => {
    if ((HOSTED.models || []).includes(model)) {
      try {
        locate(true);
        return await open();
      } catch {
        // fall through to huggingface.co
      }
    }
    locate(false);
    return open();
  };
  const result = opening.then(run, run);
  opening = result.catch(() => {});
  return result;
}

const loadModel = (model) => openModel(model, () => pipeline('feature-extraction', model));

let extractorPromise = null;

// -> { data: Float32Array (texts.length vectors, end to end) } or { error }
async function runModel(model, texts) {
  try {
    if (!extractorPromise) extractorPromise = loadModel(model);
    const extractor = await extractorPromise;
    const output = await extractor(texts, { pooling: 'cls', normalize: true });
    return { data: Float32Array.from(output.data) };
  } catch (err) {
    extractorPromise = null;
    return { error: err?.message || String(err) };
  }
}

export { runModel, openModel };
