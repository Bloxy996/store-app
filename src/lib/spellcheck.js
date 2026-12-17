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
// non-empty phrase. `onProgress(label, done, total)`.
async function spellcheckPhrases(phrases, onProgress = () => {}) {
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
      if (lower.length < 2 || speller.correct(lower)) continue;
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

export { spellcheckPhrases };
