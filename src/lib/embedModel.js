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
// models/manifest.json says what is there; without it both come from
// huggingface.co / jsDelivr, the library's defaults.
let hostedPromise = null;
function hosted() {
  if (!hostedPromise) {
    hostedPromise = fetch(`${SITE}models/manifest.json`, { cache: 'no-cache' })
      .then((res) => (res.ok ? res.json() : {}))
      .catch(() => ({}));
  }
  return hostedPromise;
}

async function load(model, fromSite) {
  const { ort } = await hosted();
  if (ort) env.backends.onnx.wasm.wasmPaths = `${SITE}ort/`;
  env.remoteHost = fromSite ? `${SITE}models/` : HUB.remoteHost;
  env.remotePathTemplate = fromSite ? '{model}/' : HUB.remotePathTemplate;
  return pipeline('feature-extraction', model);
}

// The site's copy first; huggingface.co when there is none or it fails to load.
async function loadModel(model) {
  if ((await hosted()).model !== model) return load(model, false);
  try {
    return await load(model, true);
  } catch {
    return load(model, false);
  }
}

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

export { runModel };
