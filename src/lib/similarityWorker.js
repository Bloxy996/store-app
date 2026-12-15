// Web Worker that runs the similarity engine (statementsEngine.js: model
// download, embeddings, sorting) off the main thread, so the page stays
// responsive while thousands of sparks are processed. One job per message:
//   in:  { id, op: 'sort' | 'place' | 'search', ...args }
//   out: { id, progress: { label, done, total } }*, then { id, result } or { id, error }
import { placeOrder, similarityScores, sortOrder } from './statementsEngine.js';

self.onmessage = async ({ data }) => {
  const { id, op } = data;
  const onProgress = (label, done, total) => self.postMessage({ id, progress: { label, done, total } });
  try {
    let result;
    if (op === 'sort') result = await sortOrder(data.texts, null, onProgress);
    else if (op === 'place') result = await placeOrder(data.texts, data.freshCount, null, onProgress);
    else if (op === 'search') result = await similarityScores(data.query, data.texts, null, onProgress);
    else throw new Error(`Unknown job: ${op}`);
    self.postMessage({ id, result });
  } catch (err) {
    self.postMessage({ id, error: err?.message || String(err) });
  }
};
