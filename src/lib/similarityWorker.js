// Web Worker that runs the similarity engine (statementsEngine.js: model
// download, embeddings, sorting) off the main thread, so the page stays
// responsive while thousands of sparks are processed. One job per message:
//   in:  { id, op: 'sort' | 'place' | 'search' | 'rank' | 'lookup' | 'spell' | 'warm', ...args }
//   out: { id, progress: { label, done, total } }*, then { id, result } or { id, error }
// It also asks the page to start and stop the workers that run the model
// ({ helper: 'start' | 'stop', helperId, port }) and hears of their failures
// ({ helperError: helperId, message }); see statementsEmbeddings.js.
import { lookupMatches, placeOrder, semanticScores, similarityScores, sortOrder } from './statementsEngine.js';
import { spellcheckPhrases } from './spellcheck.js';
import { embed, helperFailed } from './statementsEmbeddings.js';

self.onmessage = async ({ data }) => {
  if (data.helperError) return helperFailed(data.helperError, data.message);
  const { id, op } = data;
  const onProgress = (label, done, total) => self.postMessage({ id, progress: { label, done, total } });
  try {
    let result;
    if (op === 'sort') result = await sortOrder(data.texts, null, onProgress);
    else if (op === 'place') result = await placeOrder(data.texts, data.freshCount, null, onProgress);
    else if (op === 'search') result = await similarityScores(data.query, data.texts, null, onProgress);
    else if (op === 'rank') result = await semanticScores(data.query, data.texts, onProgress);
    else if (op === 'lookup') result = await lookupMatches(data.queries, data.texts, data.n, null, onProgress);
    else if (op === 'spell') result = await spellcheckPhrases(data.phrases, onProgress);
    // Reads texts ahead of need, giving way to any other job.
    else if (op === 'warm') result = (await embed(data.texts, (done, total) => onProgress('Reading the store', done, total), { background: true })).length;
    else throw new Error(`Unknown job: ${op}`);
    self.postMessage({ id, result });
  } catch (err) {
    self.postMessage({ id, error: err?.message || String(err) });
  }
};
