// Web Worker that runs the similarity engine (statementsEngine.js: model
// download, embeddings, sorting) off the main thread, so the page stays
// responsive while thousands of sparks are processed. One job per message:
//   in:  { id, op: 'sort' | 'place' | 'chain' | 'search' | 'rank' | 'lookup' | 'spell' | 'spellDocs' | 'warm' | 'unread' | 'pack', ...args }
//   out: { id, progress: { label, done, total } }*, then { id, result } or { id, error }
// It also asks the page to start and stop the workers that run the model
// ({ helper: 'start' | 'stop', helperId, port }) and hears of their failures
// ({ helperError: helperId, message }); see statementsEmbeddings.js.
import { chainScores, lookupMatches, placeOrder, semanticScores, similarityScores, sortOrder } from './statementsEngine.js';
import { spellcheckDocs, spellcheckPhrases } from './spellcheck.js';
import { embed, helperFailed, notSaved, packShared, unpackShared } from './statementsEmbeddings.js';

const WARM_BATCH = 200;

self.onmessage = async ({ data }) => {
  if (data.helperError) return helperFailed(data.helperError, data.message);
  const { id, op } = data;
  const onProgress = (label, done, total) => self.postMessage({ id, progress: { label, done, total } });
  try {
    let result;
    let transfer = [];
    if (op === 'sort') result = await sortOrder(data.texts, null, onProgress);
    else if (op === 'place') result = await placeOrder(data.texts, data.freshCount, null, onProgress);
    else if (op === 'chain') result = await chainScores(data.texts, null, onProgress);
    else if (op === 'search') result = await similarityScores(data.query, data.texts, null, onProgress);
    else if (op === 'rank') result = await semanticScores(data.query, data.texts, onProgress);
    else if (op === 'lookup') result = await lookupMatches(data.queries, data.texts, data.n, null, onProgress);
    else if (op === 'spell') result = await spellcheckPhrases(data.phrases, onProgress, data.known);
    else if (op === 'spellDocs') result = await spellcheckDocs(data.docs, data.known, onProgress);
    // Reads texts ahead of need, giving way to any other job. `shared` are
    // files of vectors saved by another device; the result's `fresh` are
    // such files for the texts the model had to read here.
    // Each batch's `part` (what the model read) is posted as it is done, so
    // it is shared even if the run is cut short.
    else if (op === 'warm') {
      const shared = unpackShared(data.shared);
      for (let at = 0; at < data.texts.length; at += WARM_BATCH) {
        const fresh = [];
        await embed(data.texts.slice(at, at + WARM_BATCH), (done, total) => onProgress('Reading the store', done, total), { background: true, shared, fresh });
        if (fresh.length) self.postMessage({ id, progress: { part: await packShared(fresh), count: fresh.length } });
      }
      result = true;
    } else if (op === 'unread') result = (await notSaved(data.texts)).length;
    else if (op === 'pack') {
      result = await packShared(data.texts);
      transfer = result;
    }
    else throw new Error(`Unknown job: ${op}`);
    self.postMessage({ id, result }, transfer);
  } catch (err) {
    self.postMessage({ id, error: err?.message || String(err) });
  }
};
