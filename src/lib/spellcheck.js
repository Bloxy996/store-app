// ---------------------------------------------------------------------------
// Spell check for spark text, run inside lib/similarityWorker.js. Uses nspell
// (a Hunspell port) with the `dictionary-en` word list. nspell takes the raw
// .aff/.dic contents, so the two files are Vite static assets (`?url`)
// fetched on first use: the ~550KB word list is only downloaded if spell
// check is actually used.
// ---------------------------------------------------------------------------

import nspell from 'nspell';
import affUrl from 'dictionary-en/index.aff?url';
import dicUrl from 'dictionary-en/index.dic?url';

import { URL_SPLIT_RE } from './phraseText.js';
import { proseWords } from './spellText.js';

const WORD_RE = /[A-Za-z']+/g;

let spellerPromise = null;

function loadSpeller() {
  if (!spellerPromise) {
    spellerPromise = Promise.all([fetch(affUrl).then((r) => r.text()), fetch(dicUrl).then((r) => r.text())]).then(
      ([aff, dic]) => nspell(aff, dic)
    );
  }
  return spellerPromise;
}

// -> [{ phrase, issues: [{ word, suggestion, candidates }] }], one entry per
// non-empty phrase. `onProgress(label, done, total)`. `known`: the user's
// dictionary, lower case.
async function spellcheckPhrases(phrases, onProgress = () => {}, known = []) {
  const extra = new Set(known);
  onProgress('Loading the dictionary', 0, 0);
  const speller = await loadSpeller();
  let done = 0;
  const results = [];
  // The same misspelling in many phrases is looked up once.
  const guesses = new Map();
  for (const raw of phrases) {
    const phrase = (raw || '').trim();
    if (!phrase) continue;
    const issues = [];
    const prose = phrase.split(URL_SPLIT_RE).filter((part, i) => i % 2 === 0).join(' ');
    const words = prose.match(WORD_RE) || [];
    for (const word of words) {
      const lower = word.toLowerCase();
      if (lower.length < 2 || extra.has(lower) || speller.correct(lower)) continue;
      // nspell lists its best guesses first.
      if (!guesses.has(lower)) guesses.set(lower, (speller.suggest(lower) || []).slice(0, 5));
      const candidates = guesses.get(lower);
      issues.push({ word, suggestion: candidates[0] || null, candidates });
    }
    results.push({ phrase, issues });
    done += 1;
    // Report (and let a cancel through) every so often, not per phrase.
    if (done % 50 === 0 || done === phrases.length) {
      onProgress('Checking spelling', done, phrases.length);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  return results;
}

// Spell check for whole files. `docs`: [{ id, text, markdown }]; `known`:
// extra words that are right (the user's dictionary, note names), lower case.
// -> [{ id, issues: [{ word, count, index, candidates }] }] for the docs
// with issues; one issue per distinct word as written, `index` its first place.
async function spellcheckDocs(docs, known = [], onProgress = () => {}) {
  onProgress('Loading the dictionary', 0, 0);
  const speller = await loadSpeller();
  const extra = new Set(known);
  const verdicts = new Map(); // word as written -> candidates, or null when it is right
  const results = [];
  for (let d = 0; d < docs.length; d += 1) {
    const byWord = new Map();
    for (const { word, index } of proseWords(docs[d].text || '', docs[d].markdown !== false)) {
      if (!verdicts.has(word)) {
        const lower = word.toLowerCase();
        const bare = lower.replace(/'s$/, '');
        const right = extra.has(lower) || extra.has(bare) || speller.correct(word) || speller.correct(lower);
        verdicts.set(word, right ? null : (speller.suggest(word) || []).slice(0, 4));
      }
      const candidates = verdicts.get(word);
      if (!candidates) continue;
      const seen = byWord.get(word);
      if (seen) seen.count += 1;
      else byWord.set(word, { word, count: 1, index, candidates });
    }
    if (byWord.size) results.push({ id: docs[d].id, issues: Array.from(byWord.values()) });
    if ((d + 1) % 20 === 0 || d + 1 === docs.length) {
      onProgress('Checking spelling', d + 1, docs.length);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  return results;
}

export { spellcheckPhrases, spellcheckDocs };
