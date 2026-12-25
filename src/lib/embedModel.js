// The meaning model itself: loads it on first call and reads a group of
// texts. Used by lib/embedWorker.js (see statementsEmbeddings.js).
import { pipeline, env } from '@huggingface/transformers';

import { isPhone } from './device.js';

// The library keeps its own browser cache of the downloaded weights.
env.allowLocalModels = false;
env.useBrowserCache = true;
// A dropped connection is only "Failed to fetch"; say what was being fetched.
const plainFetch = env.fetch;
env.fetch = (url, options) =>
  plainFetch(url, options).catch((err) => Promise.reject(new Error(`${err.message}: ${url}`)));

const HUB = { remoteHost: env.remoteHost, remotePathTemplate: env.remotePathTemplate };
const SITE = new URL(import.meta.env.BASE_URL, self.location.href).href;

// The build publishes the model and the ONNX runtime with the site when it
// can (scripts/fetch-model.mjs), since some networks block huggingface.co.
// __HOSTED_MODEL__ (vite.config.js: { models, ort }) says what it published; what is missing
// comes from huggingface.co / jsDelivr, the library's defaults.
const HOSTED = __HOSTED_MODEL__;

// The runtime files the library would fetch from jsDelivr, by the same names.
const CDN_WASM = env.backends.onnx.wasm.wasmPaths;
const SITE_WASM = CDN_WASM && Object.fromEntries(Object.entries(CDN_WASM).map(([key, url]) => [key, `${SITE}ort/${String(url).split('/').pop()}`]));

// Points the library at the site's copy of `model`, or at huggingface.co.
function locate(fromSite) {
  if (HOSTED.ort) env.backends.onnx.wasm.wasmPaths = SITE_WASM || `${SITE}ort/`;
  env.remoteHost = fromSite ? `${SITE}models/` : HUB.remoteHost;
  env.remotePathTemplate = fromSite ? '{model}/' : HUB.remotePathTemplate;
}

// The graphics chip is used, except on phones, when it can run 16-bit models. `dropGpu` gives
// it up for this worker after a failure there.
let gpu = null;
function usingGpu() {
  gpu ??= (async () => {
    try {
      // Without Float16Array the results could not be read back.
      if (isPhone || typeof Float16Array === 'undefined') return false;
      return !!(await self.navigator.gpu?.requestAdapter())?.features.has('shader-f16');
    } catch {
      return false;
    }
  })();
  return gpu;
}
const dropGpu = () => {
  gpu = Promise.resolve(false);
};

// Loads `model` with `open(options)` (the options for from_pretrained).
// The graphics chip gets the 16-bit files from huggingface.co (the build
// does not publish them, for size); otherwise, or if that fails, the 8-bit
// files run on the processor, from the site's copy first and huggingface.co
// when there is none or it fails to load. One at a time per worker, since
// where to load from is a setting of the library. Resolves to
// { loaded, onGpu }. `cpuOnly` keeps it off the graphics chip.
let opening = Promise.resolve();
function openModel(model, open, cpuOnly = false) {
  const run = async () => {
    if (!cpuOnly && (await usingGpu())) {
      try {
        locate(false);
        return { loaded: await open({ device: 'webgpu', dtype: 'fp16' }), onGpu: true };
      } catch {
        dropGpu();
      }
    }
    const options = { device: 'wasm', dtype: 'q8' };
    let siteError = '';
    if ((HOSTED.models || []).includes(model)) {
      try {
        locate(true);
        return { loaded: await open(options), onGpu: false };
      } catch (err) {
        siteError = err?.message || String(err); // then try huggingface.co
      }
    }
    locate(false);
    try {
      return { loaded: await open(options), onGpu: false };
    } catch (err) {
      if (!siteError) throw err;
      throw new Error(`Could not load the model. From this site: ${siteError}. From huggingface.co: ${err?.message || err}`);
    }
  };
  const result = opening.then(run, run);
  opening = result.catch(() => {});
  return result;
}

// Runs `use(loaded)` on the model `get()` resolves to. If that fails on the
// graphics chip (lost on sleep, an unsupported step, out of memory), the
// model is loaded again for the processor, after `reset()`.
async function runOn(get, reset, use) {
  const { loaded, onGpu } = await get();
  try {
    return { value: await use(loaded), onGpu };
  } catch (err) {
    if (!onGpu) throw err;
    dropGpu();
    reset();
    return runOn(get, reset, use);
  }
}

// The values of a model's output; a graphics chip can overflow to nonsense.
function numbers(tensor) {
  const data = Float32Array.from(tensor.data);
  if (!data.every(Number.isFinite)) throw new Error('The model returned no usable numbers');
  return data;
}

let extractor = null;
const reset = () => {
  extractor = null;
};
const getExtractor = () => {
  extractor ??= openModel(current, (options) => pipeline('feature-extraction', current, options)).catch((err) => {
    reset();
    throw err;
  });
  return extractor;
};
let current = '';

// -> { data: Float32Array (texts.length vectors, end to end), onGpu } or { error }
async function runModel(model, texts) {
  try {
    current = model;
    const { value, onGpu } = await runOn(getExtractor, reset, async (read) => numbers(await read(texts, { pooling: 'cls', normalize: true })));
    return { data: value, onGpu };
  } catch (err) {
    return { error: err?.message || String(err) };
  }
}

export { runModel, openModel, runOn, numbers, usingGpu };
