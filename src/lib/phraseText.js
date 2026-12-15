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
function duplicateKey(phrase) {
  return normalizePhrase(phrase) || (phrase || '').trim().toLowerCase();
}

// How much punctuation and capitalisation a phrase carries. Of two
// duplicates, the one with more is the more carefully written.
function formattingDensity(phrase) {
  const stripped = phrase.replace(/[\w\s]/g, '').length;
  let upper = 0;
  for (const c of phrase) if (c !== c.toLowerCase() && c === c.toUpperCase()) upper++;
  return stripped + upper;
}

export { normalizePhrase, duplicateKey, formattingDensity };
