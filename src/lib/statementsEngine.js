// ---------------------------------------------------------------------------
// Phrase-similarity engine behind the Sparks page's Sort, Place and Similar
// actions (CLAUDE.md section 3.9). Runs inside lib/similarityWorker.js, never
// on the main thread; the page reaches it through lib/similarity.js. Ported from the removed server/python/
// statements_engine.py to run client-side — same scoring shape: semantic
// embedding cosine similarity + a custom word-alignment score + whole-phrase
// string-similarity ratio, weighted and summed — and the same tie-break
// chain (first letter -> length -> formatting style -> syllable count).
//
// Deliberate differences from the removed Python version (an exact
// algorithmic match wasn't required):
//   - Whole-phrase and word-level similarity ratios now come from the
//     `string-similarity-js` package (Dice coefficient over character
//     bigrams) instead of Python's difflib.SequenceMatcher
//     (Ratcliff/Obershelp gestalt matching). Both are "0 = nothing alike,
//     1 = identical" ratios but are NOT numerically identical, so
//     DEFAULT_WEIGHTS below were adjusted slightly for the new scale (see
//     this file's README note in server/README.md's replacement).
//   - Embeddings come from @huggingface/transformers running
//     snowflake-arctic-embed-s in-browser, with its cosines stretched to
//     0..1 (phraseCloseness) — see statementsEmbeddings.js.
//
// Caching: the caches below mirror the Python version's remaining
// module-level caches (word-similarity, alignment, syllables, pairwise
// score) — same unbounded-with-periodic-clear approach, same
// MAX_CACHE_ENTRIES threshold. Embedding caching lives in
// statementsEmbeddings.js instead, since it's tied to the model/tensor
// lifecycle rather than being pure-JS state.
// ---------------------------------------------------------------------------

import { stringSimilarity } from 'string-similarity-js';

import { embed, embedQuery, cosineSimilarity, phraseCloseness } from './statementsEmbeddings.js';
import { duplicateKey, normalizePhrase as normalize } from './phraseText.js';

const DEFAULT_WEIGHTS = { semantic: 0.5, alignment: 0.3, phraseMatcher: 0.2 };

const MAX_CACHE_ENTRIES = 20000;
const wordSimCache = new Map();
const alignmentCache = new Map();
const syllableCache = new Map();
const pairScoreCache = new Map();

const TOKEN_RE = /[^\w\s]/g;

function maybeTrimCache(cache) {
  if (cache.size > MAX_CACHE_ENTRIES) cache.clear();
}

function tokenize(phrase) {
  return phrase.replace(TOKEN_RE, '').toLowerCase().split(/\s+/).filter(Boolean);
}

// Mirrors Python's ''.join(c for c in phrase if not c.islower() and not
// c.isspace()) — "not lowercase" means uppercase letters, digits, and
// punctuation all count; only actual lowercase letters are excluded.
function computeMetadata(phrase) {
  let style = '';
  for (const c of phrase) {
    if (/\s/.test(c)) continue;
    const isLowerLetter = /[a-z]/.test(c) && c === c.toLowerCase() && c !== c.toUpperCase();
    if (!isLowerLetter) style += c;
  }
  return {
    firstChar: phrase ? phrase[0].toLowerCase() : '',
    length: phrase.length,
    formattingStyle: style
  };
}

// Groups phrases by normalized form, keeps the highest-formatting-density
// variant per group, preserves first-seen order — same rule as the removed
// Python version's dedupe().
function dedupe(phrases) {
  const kept = new Map();
  const order = [];
  for (const raw of phrases) {
    const p = (raw || '').trim();
    if (!p) continue;
    const norm = normalize(p);
    if (!kept.has(norm)) {
      kept.set(norm, p);
      order.push(norm);
    } else if (formattingDensity(p) > formattingDensity(kept.get(norm))) {
      kept.set(norm, p);
    }
  }
  return order.map((n) => kept.get(n));
}

function cachedStringSimilarity(w1, w2) {
  const key = `${w1}\u0000${w2}`;
  if (!wordSimCache.has(key)) {
    maybeTrimCache(wordSimCache);
    wordSimCache.set(key, stringSimilarity(w1, w2));
  }
  return wordSimCache.get(key);
}

function computeCustomAlignment(words1, words2) {
  const key = `${words1.join('\u0001')}\u0000${words2.join('\u0001')}`;
  if (alignmentCache.has(key)) return alignmentCache.get(key);
  const len1 = words1.length;
  const len2 = words2.length;
  if (len1 === 0 || len2 === 0) return 0.0;
  let total = 0.0;
  for (let i = 0; i < len1; i++) {
    const w1 = words1[i];
    const relPos1 = len1 > 1 ? i / len1 : 0.0;
    let best = -1.0;
    for (let j = 0; j < len2; j++) {
      const w2 = words2[j];
      const relPos2 = len2 > 1 ? j / len2 : 0.0;
      const wordSim = cachedStringSimilarity(w1, w2);
      if (wordSim > 0.4) {
        const contribution = wordSim * (1.0 - 2.0 * Math.abs(relPos1 - relPos2));
        if (contribution > best) best = contribution;
      }
    }
    if (best !== -1.0) total += best;
  }
  const res = Math.max(-1.0, Math.min(1.0, total / len1));
  maybeTrimCache(alignmentCache);
  alignmentCache.set(key, res);
  return res;
}

function estimateSyllables(text) {
  if (syllableCache.has(text)) return syllableCache.get(text);
  let count = 0;
  const words = text.toLowerCase().match(/[a-z]+/g) || [];
  for (const word of words) {
    const vowelGroups = word.match(/[aeiouy]+/g) || [];
    let n = vowelGroups.length;
    if (word.endsWith('e') && n > 1) n -= 1;
    count += Math.max(1, n);
  }
  maybeTrimCache(syllableCache);
  syllableCache.set(text, count);
  return count;
}

function pairwiseScore(p1, p2, semanticScore, weights) {
  const key = `${p1}\u0000${p2}\u0000${weights.semantic}\u0000${weights.alignment}\u0000${weights.phraseMatcher}`;
  if (pairScoreCache.has(key)) return pairScoreCache.get(key);
  const alignment = computeCustomAlignment(tokenize(p1), tokenize(p2));
  const matcher = stringSimilarity(p1, p2);
  const score = Math.max(
    0.0,
    semanticScore * weights.semantic + alignment * weights.alignment + matcher * weights.phraseMatcher
  );
  maybeTrimCache(pairScoreCache);
  pairScoreCache.set(key, score);
  return score;
}

function breakTie(anchorPhrase, anchorMeta, idxsIn, phrases, metas) {
  let idxs = idxsIn;
  if (anchorMeta.firstChar) {
    const matches = idxs.filter((i) => metas[i].firstChar === anchorMeta.firstChar);
    if (matches.length) idxs = matches;
  }
  if (idxs.length > 1) {
    const target = anchorMeta.length;
    const minDiff = Math.min(...idxs.map((i) => Math.abs(metas[i].length - target)));
    idxs = idxs.filter((i) => Math.abs(metas[i].length - target) === minDiff);
  }
  if (idxs.length > 1) {
    let bestFmt = -1.0;
    let fmtIdxs = [];
    for (const i of idxs) {
      const s = cachedStringSimilarity(anchorMeta.formattingStyle, metas[i].formattingStyle);
      if (Math.abs(s - bestFmt) < 1e-9) {
        fmtIdxs.push(i);
      } else if (s > bestFmt) {
        bestFmt = s;
        fmtIdxs = [i];
      }
    }
    idxs = fmtIdxs;
  }
  if (idxs.length > 1) {
    const target = estimateSyllables(anchorPhrase);
    const minDiff = Math.min(...idxs.map((i) => Math.abs(estimateSyllables(phrases[i]) - target)));
    idxs = idxs.filter((i) => Math.abs(estimateSyllables(phrases[i]) - target) === minDiff);
  }
  return idxs;
}

// Highest-scoring candidate against the anchor, ties resolved by breakTie.
// `cands` are indices into `phrases`/`embs`. Candidates are scored in
// descending semantic order and the loop stops once the best possible total
// for the rest (semantic part + full marks on the other two) cannot reach
// the best seen — the same answer as scoring every candidate, far fewer
// word-alignment passes on a list of thousands. Returns [index, score].
function bestCandidate(anchorPhrase, anchorEmb, cands, phrases, embs, weights) {
  const sims = new Float32Array(cands.length);
  for (let k = 0; k < cands.length; k++) sims[k] = phraseCloseness(anchorEmb, embs[cands[k]]);
  const bySim = Array.from(sims.keys()).sort((a, b) => sims[b] - sims[a]);
  const headroom = Math.max(0, weights.alignment) + Math.max(0, weights.phraseMatcher);
  let best = -Infinity;
  let bestIdxs = [];
  for (const k of bySim) {
    if (sims[k] * weights.semantic + headroom < best - 1e-9) break;
    const score = pairwiseScore(anchorPhrase, phrases[cands[k]], sims[k], weights);
    if (score > best + 1e-9) {
      best = score;
      bestIdxs = [cands[k]];
    } else if (Math.abs(score - best) < 1e-9) bestIdxs.push(cands[k]);
  }
  if (bestIdxs.length > 1) {
    bestIdxs.sort((a, b) => a - b);
    const metas = [];
    bestIdxs.forEach((i) => (metas[i] = computeMetadata(phrases[i])));
    bestIdxs = breakTie(anchorPhrase, computeMetadata(anchorPhrase), bestIdxs, phrases, metas);
  }
  return [bestIdxs[0], best];
}

// Everything below works on positions in the `texts` array it is given and
// returns positions, never texts, so callers can map results back to their
// own records (sparks) even when two records hold the same text.
// `onProgress(label, done, total)` is called as the work advances.

// Orders `texts` so each one is followed by the remaining one most similar
// to it (a greedy nearest-neighbour chain starting from the first). Texts
// that are the same once case and punctuation are ignored stay together.
// Returns the new order as positions in `texts`.
async function sortOrder(texts, weights, onProgress = () => {}) {
  const w = weights || DEFAULT_WEIGHTS;
  const groups = new Map();
  texts.forEach((t, i) => {
    const norm = duplicateKey(t);
    if (!groups.has(norm)) groups.set(norm, []);
    groups.get(norm).push(i);
  });
  const reps = Array.from(groups.values());
  const phrases = reps.map((g) => texts[g[0]] || '');
  if (phrases.length <= 1) return reps.flat();
  const embs = await embed(phrases, (done, total) => onProgress('Reading sparks', done, total));
  const order = [0];
  let remaining = phrases.map((_, i) => i).slice(1);
  while (remaining.length) {
    const anchor = order[order.length - 1];
    const [next] = bestCandidate(phrases[anchor], embs[anchor], remaining, phrases, embs, w);
    order.push(next);
    remaining = remaining.filter((i) => i !== next);
    if (order.length % 20 === 0 || !remaining.length) {
      onProgress('Sorting', order.length, phrases.length);
      await tick();
    }
  }
  return order.flatMap((i) => reps[i]);
}

// Places each of the last `freshCount` texts into the already-ordered texts
// before them: next to whichever one scores highest against it, on the side
// of that anchor whose neighbour scores higher (a missing neighbour never
// wins). Returns the new order as positions in `texts`.
async function placeOrder(texts, freshCount, weights, onProgress = () => {}) {
  const w = weights || DEFAULT_WEIGHTS;
  const phrases = texts.map((t) => t || '');
  const embs = await embed(phrases, (done, total) => onProgress('Reading sparks', done, total));
  const firstFresh = phrases.length - freshCount;
  const working = phrases.map((_, i) => i).slice(0, firstFresh);
  for (let i = firstFresh; i < phrases.length; i++) {
    if (!working.length) {
      working.push(i);
    } else {
      const [anchor] = bestCandidate(phrases[i], embs[i], working, phrases, embs, w);
      const at = working.indexOf(anchor);
      const score = (j) => (j === undefined ? -Infinity : pairwiseScore(phrases[i], phrases[j], phraseCloseness(embs[i], embs[j]), w));
      working.splice(score(working[at - 1]) > score(working[at + 1]) ? at : at + 1, 0, i);
    }
    onProgress('Placing', i - firstFresh + 1, freshCount);
    await tick();
  }
  return working;
}

// How similar each text is to `query` (0 = nothing alike), in input order.
async function similarityScores(query, texts, weights, onProgress = () => {}) {
  const w = weights || DEFAULT_WEIGHTS;
  const phrases = texts.map((t) => t || '');
  const embs = await embed(phrases, (done, total) => onProgress('Reading sparks', done, total));
  const [qEmb] = await embed([query]);
  const scores = new Float32Array(phrases.length);
  for (let i = 0; i < phrases.length; i++) {
    scores[i] = pairwiseScore(query, phrases[i], phraseCloseness(qEmb, embs[i]), w);
    if (i % 500 === 499) {
      onProgress('Comparing', i + 1, phrases.length);
      await tick();
    }
  }
  return scores;
}

// Meaning-only closeness of each text to the question `query` (cosine of
// the embeddings), in input order. For passages longer than a phrase,
// where the word-level scoring above doesn't apply.
async function semanticScores(query, texts, onProgress = () => {}) {
  const phrases = texts.map((t) => t || '');
  const embs = await embed(phrases, (done, total) => onProgress('Scoring passages by meaning', done, total));
  const qEmb = await embedQuery(query);
  const scores = new Float32Array(phrases.length);
  for (let i = 0; i < phrases.length; i++) scores[i] = cosineSimilarity(qEmb, embs[i]);
  return scores;
}

// How alike each text is to the one after it (one fewer than `texts`).
async function chainScores(texts, weights, onProgress = () => {}) {
  const w = weights || DEFAULT_WEIGHTS;
  const embs = await embed(texts, (done, total) => onProgress('Reading sparks', done, total));
  const scores = new Float32Array(Math.max(0, texts.length - 1));
  for (let i = 0; i < scores.length; i++) {
    scores[i] = Math.min(1, pairwiseScore(texts[i], texts[i + 1], phraseCloseness(embs[i], embs[i + 1]), w));
    if (i % 500 === 499) await tick();
  }
  return scores;
}

// For each query phrase, the `n` most similar texts. Returns
// [{ query, matches: [{ index, score }] }], `index` a position in `texts`.
async function lookupMatches(queries, texts, n, weights, onProgress = () => {}) {
  const w = weights || DEFAULT_WEIGHTS;
  const count = Math.max(1, Number(n) || 5);
  const phrases = texts.map((t) => t || '');
  const embs = await embed(phrases, (done, total) => onProgress('Reading sparks', done, total));
  const qEmbs = await embed(queries);
  const results = [];
  for (let q = 0; q < queries.length; q++) {
    const scored = [];
    for (let i = 0; i < phrases.length; i++) {
      scored.push({ index: i, score: pairwiseScore(queries[q], phrases[i], phraseCloseness(qEmbs[q], embs[i]), w) });
      if (i % 500 === 499) await tick();
    }
    scored.sort((a, b) => b.score - a.score);
    results.push({ query: queries[q], matches: scored.slice(0, count) });
    onProgress('Looking up', q + 1, queries.length);
    await tick();
  }
  return results;
}

// Lets queued messages (a cancel) and progress posts through between steps.
function tick() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export { DEFAULT_WEIGHTS, sortOrder, placeOrder, chainScores, similarityScores, semanticScores, lookupMatches };
