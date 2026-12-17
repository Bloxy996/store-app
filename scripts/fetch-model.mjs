// Runs before `vite build`: puts the meaning model's files and the ONNX
// runtime's .wasm files under public/ so the site serves them itself
// (some networks block huggingface.co). public/models/manifest.json records
// what is there; vite.config.js hands it to lib/embedModel.js, which otherwise loads from
// huggingface.co / jsDelivr as before, so this never fails a build.
//
// Downloads are kept in node_modules/.cache/store-models, which Vercel's
// build cache and deploy.yml's cache step carry between deploys.
import { mkdir, copyFile, writeFile, rename, stat, readdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// Same id as MODEL_ID in src/lib/statementsEmbeddings.js.
const MODEL_ID = 'Snowflake/snowflake-arctic-embed-s';
const FILES = ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model_quantized.onnx'];
const cacheDir = join(root, 'node_modules/.cache/store-models', MODEL_ID);
const outDir = join(root, 'public/models');
const ortSrc = join(root, 'node_modules/@xenova/transformers/dist');
const ortOut = join(root, 'public/ort');

const exists = (p) => stat(p).then((s) => s.size > 0, () => false);

async function download(file) {
  const dest = join(cacheDir, file);
  if (await exists(dest)) return;
  const res = await fetch(`https://huggingface.co/${MODEL_ID}/resolve/main/${file}`, { signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  await mkdir(dirname(dest), { recursive: true });
  // Written under another name first, so an interrupted download is not taken for the file.
  await writeFile(`${dest}.part`, Buffer.from(await res.arrayBuffer()));
  await rename(`${dest}.part`, dest);
}

async function copyAll(names, from, to) {
  for (const name of names) {
    await mkdir(dirname(join(to, name)), { recursive: true });
    await copyFile(join(from, name), join(to, name));
  }
}

const manifest = { model: null, ort: false };
await rm(outDir, { recursive: true, force: true });
await rm(ortOut, { recursive: true, force: true });
try {
  await Promise.all(FILES.map(download));
  await copyAll(FILES, cacheDir, join(outDir, MODEL_ID));
  manifest.model = MODEL_ID;
} catch (err) {
  await rm(join(outDir, MODEL_ID), { recursive: true, force: true });
  console.warn(`[fetch-model] model not bundled, the app will load it from huggingface.co: ${err.message}`);
}
try {
  const wasm = (await readdir(ortSrc)).filter((n) => n.endsWith('.wasm'));
  if (!wasm.length) throw new Error('no .wasm files found');
  await copyAll(wasm, ortSrc, ortOut);
  manifest.ort = true;
} catch (err) {
  await rm(ortOut, { recursive: true, force: true });
  console.warn(`[fetch-model] ONNX runtime not bundled, the app will load it from jsDelivr: ${err.message}`);
}
await mkdir(outDir, { recursive: true });
await writeFile(join(outDir, 'manifest.json'), JSON.stringify(manifest));
console.log(`[fetch-model] ${JSON.stringify(manifest)}`);
