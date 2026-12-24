// Runs before `vite build`: puts the models' 8-bit files and the ONNX
// runtime's files under public/ so the site serves them itself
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
// The meaning model (MODEL_ID in src/lib/statementsEmbeddings.js), then the
// picture and sound models of src/lib/mediaModel.js with the files it loads.
const MODELS = [
  { id: 'Snowflake/snowflake-arctic-embed-s', files: ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model_quantized.onnx'] },
  { id: 'Xenova/clip-vit-base-patch32', files: ['config.json', 'preprocessor_config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/vision_model_quantized.onnx', 'onnx/text_model_quantized.onnx'] },
  { id: 'Xenova/clap-htsat-unfused', files: ['config.json', 'preprocessor_config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/audio_model_quantized.onnx', 'onnx/text_model_quantized.onnx'] }
];
const cacheRoot = join(root, 'node_modules/.cache/store-models');
const outDir = join(root, 'public/models');
const ortSrc = join(root, 'node_modules/onnxruntime-web/dist');
const ortOut = join(root, 'public/ort');

const exists = (p) => stat(p).then((s) => s.size > 0, () => false);

async function download(id, file) {
  const dest = join(cacheRoot, id, file);
  if (await exists(dest)) return;
  const res = await fetch(`https://huggingface.co/${id}/resolve/main/${file}`, { signal: AbortSignal.timeout(300000) });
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

const manifest = { models: [], ort: false };
await rm(outDir, { recursive: true, force: true });
await rm(ortOut, { recursive: true, force: true });
for (const { id, files } of MODELS) {
  try {
    await Promise.all(files.map((f) => download(id, f)));
    await copyAll(files, join(cacheRoot, id), join(outDir, id));
    manifest.models.push(id);
  } catch (err) {
    await rm(join(outDir, id), { recursive: true, force: true });
    console.warn(`[fetch-model] ${id} not bundled, the app will load it from huggingface.co: ${err.message}`);
  }
}
try {
  // The builds the library asks for (lib/embedModel.js), each with its loader.
  const wasm = (await readdir(ortSrc)).filter((n) => /^ort-wasm-simd-threaded(\.asyncify)?\.(wasm|mjs)$/.test(n));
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
