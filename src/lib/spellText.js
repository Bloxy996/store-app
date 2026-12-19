import { maskNonProse } from './markdownParse.js';

// ---------------------------------------------------------------------------
// The text side of spell check for files (lib/spellcheck.js holds the
// dictionary and runs in the worker): which words of a text are checked,
// and replacing one. No dictionary here, so the page can import it.
// ---------------------------------------------------------------------------
const WORD_RE = /[A-Za-z][A-Za-z']*/g;

// The words of `text` worth checking: [{ word, index }]. With `markdown`,
// frontmatter, code, links and addresses are passed over. Left out: one
// letter, ALL CAPS and camelCase (acronyms, names in code), words joined
// to a digit or underscore, #tags.
function proseWords(text, markdown = true) {
  // A whole #tag is passed over, nested and hyphenated parts included.
  const source = markdown ? maskNonProse(text).replace(/(?<![\p{L}\p{N}_])#[\p{L}\p{N}_/-]+/gu, (m) => '\u0000'.repeat(m.length)) : text.replace(/\b(?:https?:\/\/|www\.)\S+/gi, (m) => ' '.repeat(m.length));
  const out = [];
  for (const m of source.matchAll(WORD_RE)) {
    const word = m[0].replace(/'+$/, '');
    if (word.length < 2) continue;
    const before = source[m.index - 1] || '';
    const after = source[m.index + m[0].length] || '';
    if (/[\p{L}\p{N}_#@]/u.test(before) || /[\p{L}\p{N}_]/u.test(after)) continue;
    if (/[A-Z]/.test(word.slice(1))) continue;
    out.push({ word, index: m.index });
  }
  return out;
}

// `text` with every checked occurrence of `word` (as written) replaced.
function replaceWord(text, word, replacement, markdown = true) {
  const hits = proseWords(text, markdown).filter((w) => w.word === word);
  let out = text;
  for (let i = hits.length - 1; i >= 0; i--) out = out.slice(0, hits[i].index) + replacement + out.slice(hits[i].index + word.length);
  return out;
}

// 0-based line of a character index.
function lineOf(text, index) {
  let line = 0;
  for (let at = text.indexOf('\n'); at !== -1 && at < index; at = text.indexOf('\n', at + 1)) line += 1;
  return line;
}

export { proseWords, replaceWord, lineOf };
