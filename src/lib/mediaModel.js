// The picture and sound models behind similarity for image, video and audio
// sparks. Each has two halves that put their input in the same space: one
// reads the picture or clip, the other reads typed words, so a phrase can be
// compared with a picture (CLIP) or a sound (CLAP: sound, not speech).
// Loaded on first use, in lib/mediaWorker.js only; the words half only when
// a phrase is searched. Files come from the site when the build published
// them (scripts/fetch-model.mjs lists the same ids), else huggingface.co.
import { AutoProcessor, AutoTokenizer, CLIPTextModelWithProjection, CLIPVisionModelWithProjection, ClapAudioModelWithProjection, ClapTextModelWithProjection, RawImage } from '@huggingface/transformers';

import { isPhone } from './device.js';
import { numbers, openModel, runOn, usingGpu } from './embedModel.js';

const MODELS = {
  image: { id: 'Xenova/clip-vit-base-patch32', Reader: CLIPVisionModelWithProjection, Words: CLIPTextModelWithProjection, out: 'image_embeds' },
  audio: { id: 'Xenova/clap-htsat-unfused', Reader: ClapAudioModelWithProjection, Words: ClapTextModelWithProjection, out: 'audio_embeds' }
};
// The rate the sound model expects; the page decodes clips to it.
const AUDIO_RATE = 48000;

const loaded = new Map();
const modelKind = (kind) => (kind === 'video' ? 'image' : kind);
// One load per half; a failed load is forgotten so the next call retries.
function once(key, load) {
  if (!loaded.has(key)) loaded.set(key, load().catch((err) => (loaded.delete(key), Promise.reject(err))));
  return loaded.get(key);
}

const readerKey = (kind) => `${kind}:reader`;
const reader = (kind) =>
  once(readerKey(kind), () => {
    const { id, Reader } = MODELS[kind];
    return openModel(id, async (options) => ({ processor: await AutoProcessor.from_pretrained(id), model: await Reader.from_pretrained(id, options) }));
  });

const wordsKey = (kind) => `${kind}:words`;
// A phrase is one quick run, so this half stays on the processor.
const words = (kind) =>
  once(wordsKey(kind), () => {
    const { id, Words } = MODELS[kind];
    return openModel(id, async (options) => ({ tokenizer: await AutoTokenizer.from_pretrained(id), model: await Words.from_pretrained(id, options) }), true);
  });

// A phone cannot hold both halves: the reader goes before the words load.
async function freeReaders() {
  for (const [key, load] of loaded) {
    if (!key.endsWith(':reader')) continue;
    loaded.delete(key);
    await load.then(({ loaded: half }) => half.model.dispose()).catch(() => {});
  }
}

function unit(data) {
  const v = Float32Array.from(data);
  let norm = 0;
  for (let i = 0; i < v.length; i++) norm += v[i] * v[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= norm;
  return v;
}

// One vector for a picture (`input`: Blob) or a stretch of sound (`input`:
// Float32Array, mono at AUDIO_RATE, at most 10 seconds).
async function readMedia(kind, input) {
  const key = modelKind(kind);
  const { value } = await runOn(() => reader(key), () => loaded.delete(readerKey(key)), async ({ processor, model }) => {
    const inputs = await processor(key === 'image' ? await RawImage.fromBlob(input) : input);
    return numbers((await model(inputs))[MODELS[key].out]);
  });
  return unit(value);
}

// The vector of a typed phrase, comparable with readMedia's of that kind.
async function readWords(kind, text) {
  const key = modelKind(kind);
  if (isPhone) await freeReaders();
  const { loaded: half } = await words(key);
  const { tokenizer, model } = half;
  return unit(numbers((await model(tokenizer([text], { padding: true, truncation: true }))).text_embeds));
}

const modelId = (kind) => MODELS[modelKind(kind)].id;

export { AUDIO_RATE, modelId, readMedia, readWords, usingGpu };
