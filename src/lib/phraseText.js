// Text comparison helpers shared by the similarity engine (worker side) and
// the duplicate check on capture (main thread). Kept free of imports so the
// main bundle does not pull in the embedding model.

const PUNCT_RE = /[^\w\s]/g;

// Case, punctuation and spacing removed. Only ASCII letters and digits
// survive, so text in other scripts normalizes to ''.
function normalizePhrase(phrase) {
  return (phrase || '').replace(PUNCT_RE, '').toLowerCase().split(/\s+/).filter(Boolean).join(' ');
}

// Key under which two texts count as the same spark: normalizePhrase, or
// the trimmed lowercase text when that leaves nothing (non-Latin scripts).
// Two phrases are the same spark when they differ only in case, spacing and
// punctuation. Letters of any script count, and so does a separator inside a
// number ("1.5" is not "15").
function duplicateKey(phrase) {
  const text = (phrase || '').toLowerCase();
  const key = text
    .replace(/[^\p{L}\p{N}\s]/gu, (ch, i) =>
      /\p{N}/u.test(text[i - 1] || '') && /\p{N}/u.test(text[i + 1] || '') ? ch : ''
    )
    .split(/\s+/)
    .filter(Boolean)
    .join(' ');
  return key || text.trim();
}

// How much punctuation and capitalisation a phrase carries. Of two
// duplicates, the one with more is the more carefully written.
function formattingDensity(phrase) {
  const stripped = phrase.replace(/[\w\s]/g, '').length;
  let upper = 0;
  for (const c of phrase) if (c !== c.toLowerCase() && c === c.toUpperCase()) upper++;
  return stripped + upper;
}

// Splits text so that odd pieces are web addresses (kept out of spelling).
const URL_SPLIT_RE = /((?:https?:\/\/|www\.)\S+)/i;

export { URL_SPLIT_RE, normalizePhrase, duplicateKey, formattingDensity };
