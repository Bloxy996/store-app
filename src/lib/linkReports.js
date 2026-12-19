import { bestLinkTextFor, resolveLinkTarget } from './linkGraph.js';

// ---------------------------------------------------------------------------
// Link reports for the Details sidebar: unmade links (links to notes that
// do not exist, near-duplicate names grouped) and unlinked mentions (a
// note's name written as plain text). Pure functions over note text; the
// rewrites return the new text and the caller saves it.
// ---------------------------------------------------------------------------
const WIKILINK_RE = /(!?\[\[)([^[\]|#]+)((?:#[^[\]|]*)?(?:\|[^[\]]+)?\]\])/g;

const linkKey = (target) => String(target || '').trim().replace(/\.md$/i, '').toLowerCase();

// "Polyships" and "poly-ship" both fold to "polyship".
function foldName(name) {
  const base = name.split('/').pop().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  return base.length > 3 ? base.replace(/(?:es|s)$/, '') || base : base;
}

// True when a and b differ by at most `max` single-character edits.
function withinEdits(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < best) best = cur[j];
    }
    if (best > max) return false;
    prev = cur;
  }
  return prev[b.length] <= max;
}

function nearNames(a, b) {
  if (a === b) return true;
  const len = Math.min(a.length, b.length);
  return len >= 5 && withinEdits(a, b, len >= 10 ? 2 : 1);
}

// Every link in `files` that resolves to nothing, grouped so near-duplicate
// names sit together. A group:
//   { names: [{ target, key, isAsset, total, sources: [{ file, count }] }],
//     existing: [record] }   -- notes that already exist under a near name
function unmadeLinkGroups(files, linksByFileId, linkIndex) {
  const byKey = new Map();
  files.forEach((file) => {
    (linksByFileId.get(file.id) || []).forEach((link) => {
      const res = resolveLinkTarget(link.target, linkIndex);
      if (res.status !== 'missing') return;
      const key = linkKey(link.target);
      if (!key) return;
      let name = byKey.get(key);
      if (!name) {
        name = { target: link.target.trim().replace(/\.md$/i, ''), key, isAsset: !!res.isAsset, total: 0, bySource: new Map(), fold: foldName(key) };
        byKey.set(key, name);
      }
      name.total += 1;
      const cur = name.bySource.get(file.id);
      if (cur) cur.count += 1;
      else name.bySource.set(file.id, { file, count: 1 });
    });
  });
  const names = Array.from(byKey.values());
  const parent = names.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      if (names[i].isAsset === names[j].isAsset && names[i].fold && nearNames(names[i].fold, names[j].fold)) parent[find(j)] = find(i);
    }
  }
  const groups = new Map();
  names.forEach((name, i) => {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, { names: [], existing: [] });
    groups.get(root).names.push(name);
  });
  const notes = linkIndex.records.filter((r) => !r.isAsset).map((r) => ({ record: r, fold: foldName(r.baseName) }));
  const out = Array.from(groups.values());
  out.forEach((group) => {
    const folds = group.names.filter((n) => !n.isAsset).map((n) => n.fold).filter(Boolean);
    if (folds.length) group.existing = notes.filter((n) => n.fold && folds.some((f) => nearNames(f, n.fold))).map((n) => n.record).slice(0, 6);
    group.names.forEach((name) => {
      name.sources = Array.from(name.bySource.values()).sort((a, b) => a.file.name.localeCompare(b.file.name));
      delete name.bySource;
      delete name.fold;
    });
    group.names.sort((a, b) => b.total - a.total || a.target.localeCompare(b.target));
    group.total = group.names.reduce((n, name) => n + name.total, 0);
  });
  return out.sort((a, b) => b.names.length + b.existing.length - (a.names.length + a.existing.length) || b.total - a.total || a.names[0].target.localeCompare(b.names[0].target));
}

// Points every [[link]] whose target is one of `fromKeys` (linkKey form) at
// `to`, keeping its #heading and |alias.
function repointLinks(text, fromKeys, to) {
  return text.replace(WIKILINK_RE, (whole, open, target, rest) => (fromKeys.has(linkKey(target)) ? `${open}${to}${rest}` : whole));
}

// Blanks out the parts of a note where a name is not a plain-text mention
// (frontmatter, code, links, addresses), keeping every index and line break.
function maskNonProse(text) {
  const blank = (s) => s.replace(/[^\n]/g, '\u0000');
  return text
    .replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?=\r?\n|$)/, blank)
    // `(?![\s\S])` is the end of the text: with the m flag `$` is any line's end.
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?(?:\n\1[^\n]*(?=\n|(?![\s\S]))|(?![\s\S]))/gm, blank)
    .replace(/`[^`\n]*`/g, blank)
    .replace(/!?\[\[[^[\]]*\]\]/g, blank)
    .replace(/!?\[[^[\]\n]*\]\([^()\n]*\)/g, blank)
    .replace(/<[^<>\n]+>/g, blank)
    .replace(/\b(?:https?:\/\/|www\.)[^\s<>()]+/gi, blank);
}

const MIN_MENTION_LENGTH = 3;

// One matcher for a set of note names: the longest name wins where two
// overlap. Names that two notes share are left out (the link would be
// ambiguous), as are very short ones.
function buildMentionMatcher(records) {
  const byName = new Map();
  records.forEach((r) => {
    if (r.isAsset || r.isPhantom) return;
    const name = r.baseName.trim().toLowerCase();
    if (name.length < MIN_MENTION_LENGTH) return;
    byName.set(name, byName.has(name) ? null : r);
  });
  for (const [name, r] of byName) if (!r) byName.delete(name);
  if (!byName.size) return null;
  const escaped = Array.from(byName.keys())
    .sort((a, b) => b.length - a.length)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[ \\t]+'));
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${escaped.join('|')})(?![\\p{L}\\p{N}_])`, 'giu');
  return { re, byName };
}

// Plain-text mentions of other notes in `text`: [{ n, index, text, target,
// lineNumber, line, col }]. `selfId` is the note being read (its own name
// is not a mention).
function findMentions(text, matcher, selfId = null) {
  if (!matcher || !text) return [];
  const masked = maskNonProse(text);
  const out = [];
  let lineStart = 0;
  let lineNumber = 1;
  for (const m of masked.matchAll(matcher.re)) {
    const target = matcher.byName.get(m[0].toLowerCase().replace(/\s+/g, ' '));
    if (!target || target.id === selfId) continue;
    for (let nl = text.indexOf('\n', lineStart); nl !== -1 && nl < m.index; nl = text.indexOf('\n', lineStart)) {
      lineStart = nl + 1;
      lineNumber += 1;
    }
    const end = text.indexOf('\n', m.index);
    out.push({ n: out.length, index: m.index, text: m[0], target, lineNumber, line: text.slice(lineStart, end === -1 ? text.length : end), col: m.index - lineStart });
  }
  return out;
}

// Turns mentions into [[links]]. `pick(mention)` chooses which; a mention
// written differently from the note's name keeps its wording as the alias.
function linkMentions(text, matcher, selfId, linkIndex, pick = () => true) {
  const chosen = findMentions(text, matcher, selfId).filter(pick);
  let out = text;
  for (let i = chosen.length - 1; i >= 0; i--) {
    const m = chosen[i];
    const name = bestLinkTextFor(m.target, linkIndex);
    const link = m.text === name ? `[[${name}]]` : `[[${name}|${m.text}]]`;
    out = out.slice(0, m.index) + link + out.slice(m.index + m.text.length);
  }
  return out;
}

export { linkKey, unmadeLinkGroups, repointLinks, buildMentionMatcher, findMentions, linkMentions };
