import { parseFrontmatter } from './markdownParse.js';


// ---------------------------------------------------------------------------
// Search query parsing — a subset of Obsidian's search syntax:
//   path:foo        only files whose path contains "foo"
//   file:foo        only files whose name contains "foo"
//   tag:foo / #foo  only files tagged #foo (or a descendant "#foo/bar")
//   line:(a b)      terms must all appear on the same line
//   section:(a b)   terms must all appear under the same heading
//   [key] / [key:value]   frontmatter property match
//   "exact phrase"  literal phrase match
//   bare words      plain content terms (AND-ed together)
// ---------------------------------------------------------------------------
function parseSearchQuery(raw) {
  const clauses = { path: [], file: [], tag: [], line: [], section: [], property: [], phrase: [], term: [] };
  let s = raw;

  s = s.replace(/\[([^:\]]+):([^\]]+)\]/g, (_, k, v) => {
    clauses.property.push({ key: k.trim().toLowerCase(), value: v.trim().toLowerCase() });
    return ' ';
  });
  s = s.replace(/\[([^\]]+)\]/g, (_, k) => {
    clauses.property.push({ key: k.trim().toLowerCase(), value: null });
    return ' ';
  });
  s = s.replace(/"([^"]+)"/g, (_, v) => {
    clauses.phrase.push(v.toLowerCase());
    return ' ';
  });
  s = s.replace(/path:(\([^)]*\)|\S+)/gi, (_, v) => {
    clauses.path.push(v.replace(/^\(|\)$/g, '').toLowerCase());
    return ' ';
  });
  s = s.replace(/file:(\([^)]*\)|\S+)/gi, (_, v) => {
    clauses.file.push(v.replace(/^\(|\)$/g, '').toLowerCase());
    return ' ';
  });
  s = s.replace(/tag:(\([^)]*\)|\S+)/gi, (_, v) => {
    clauses.tag.push(v.replace(/^\(|\)$/g, '').replace(/^#/, '').toLowerCase());
    return ' ';
  });
  s = s.replace(/line:\(([^)]*)\)/gi, (_, v) => {
    clauses.line.push(v.trim().toLowerCase().split(/\s+/).filter(Boolean));
    return ' ';
  });
  s = s.replace(/section:\(([^)]*)\)/gi, (_, v) => {
    clauses.section.push(v.trim().toLowerCase().split(/\s+/).filter(Boolean));
    return ' ';
  });
  s = s.replace(/(^|\s)#([A-Za-z][A-Za-z0-9_\-/]*)/g, (_, pre, v) => {
    clauses.tag.push(v.toLowerCase());
    return ' ';
  });

  clauses.term = s.trim().split(/\s+/).filter(Boolean).map((t) => t.toLowerCase());
  return clauses;
}


// Runs a parsed query against the in-memory vault index, returning results
// grouped by file: [{ file, matches: [{ line, lineNumber, ranges }] }],
// sorted by file name to match the reference search UI. `docTexts` holds the
// plain text (lib/fileText.js) of databases, boards and timelines by file id;
// those are searched like a note's body.
function runVaultSearch(query, filesMeta, linkIndex, getBody, tagsByFileId, docTexts = new Map()) {
  const clauses = parseSearchQuery(query);
  const hasStructural = clauses.path.length || clauses.file.length || clauses.tag.length || clauses.property.length;
  const hasContent = clauses.term.length || clauses.phrase.length || clauses.line.length || clauses.section.length;
  if (!hasStructural && !hasContent) return [];

  const results = [];
  filesMeta.forEach((f) => {
    if (f.kind !== 'note' && !docTexts.has(f.id)) return;
    const rec = linkIndex.records.find((r) => r.id === f.id);
    const path = (rec ? rec.relativePath : f.name).toLowerCase();
    const name = f.name.toLowerCase();

    if (clauses.path.some((v) => !path.includes(v))) return;
    if (clauses.file.some((v) => !name.includes(v))) return;

    const body = f.kind === 'note' ? getBody(f.id) : docTexts.get(f.id);
    const { properties, body: bodyNoFrontmatter } = parseFrontmatter(body);
    const propMap = new Map(properties.map((p) => [p.key.toLowerCase(), p.value.toLowerCase()]));
    if (
      clauses.property.some(({ key, value }) => {
        if (!propMap.has(key)) return true;
        if (value === null) return false;
        return !propMap.get(key).includes(value);
      })
    )
      return;

    const fileTags = (tagsByFileId.get(f.id) || []).map((t) => t.toLowerCase());
    if (
      clauses.tag.some((v) => !fileTags.some((t) => t === v || t.startsWith(v + '/')))
    )
      return;

    if (!hasContent) {
      results.push({ file: f, path: rec ? rec.relativePath : f.name, matches: [] });
      return;
    }
    if (!body) return; // not indexed yet — will appear once indexing finishes

    const lines = bodyNoFrontmatter.split('\n');
    const lower = bodyNoFrontmatter.toLowerCase();
    const allTermsPresent =
      clauses.term.every((t) => lower.includes(t)) && clauses.phrase.every((p) => lower.includes(p));
    if (!allTermsPresent) return;

    // Build heading sections for section: matching.
    let currentHeading = '';
    const headingByLine = lines.map((l) => {
      const h = /^#{1,6}\s+(.*)$/.exec(l);
      if (h) currentHeading = h[1];
      return currentHeading;
    });

    const wanted = [...clauses.term, ...clauses.phrase];
    const matches = [];
    lines.forEach((line, idx) => {
      const lowerLine = line.toLowerCase();
      const lineHasAll = wanted.length ? wanted.every((t) => lowerLine.includes(t)) : false;
      const lineOk = clauses.line.every((group) => group.every((t) => lowerLine.includes(t)));
      const sectionOk = clauses.section.every((group) =>
        group.every((t) => headingByLine[idx].toLowerCase().includes(t) || lowerLine.includes(t))
      );
      const contributesLine = wanted.length ? lineHasAll : true;
      if (contributesLine && lineOk && sectionOk && (wanted.length || clauses.line.length || clauses.section.length)) {
        matches.push({ line, lineNumber: idx + 1, terms: wanted });
      }
    });

    // line:/section: without plain terms still need at least one satisfying
    // line to count as a file match.
    if ((clauses.line.length || clauses.section.length) && !matches.length) return;

    if (wanted.length && !matches.length) {
      // Terms appear in the file (allTermsPresent) but never together on one
      // line — still a file-level match; show the first line containing any term.
      const idx = lines.findIndex((l) => wanted.some((t) => l.toLowerCase().includes(t)));
      if (idx !== -1) matches.push({ line: lines[idx], lineNumber: idx + 1, terms: wanted });
    }

    results.push({ file: f, path: rec ? rec.relativePath : f.name, matches: matches.slice(0, 6), matchCount: matches.length });
  });

  results.sort((a, b) => a.path.localeCompare(b.path));
  return results;
}


// The same query against sparks: every plain word and "phrase" must be in
// the spark's text, category or tags, and tag: clauses match its tags. A
// query with path:, file:, line:, section: or [property] has no sparks.
function searchSparks(query, sparks) {
  const c = parseSearchQuery(query);
  if (c.path.length || c.file.length || c.property.length || c.line.length || c.section.length) return { sparks: [], terms: [], tags: [] };
  const wanted = [...c.term, ...c.phrase];
  if (!wanted.length && !c.tag.length) return { sparks: [], terms: [], tags: [] };
  return {
    terms: wanted,
    tags: c.tag,
    sparks: sparks.filter((s) => {
      const tags = (s.tags || []).map((t) => t.toLowerCase());
      if (c.tag.some((v) => !tags.some((t) => t === v || t.startsWith(v + '/')))) return false;
      const hay = `${s.text || ''}\n${s.category || ''}\n${tags.join('\n')}`.toLowerCase();
      return wanted.every((t) => hay.includes(t));
    })
  };
}


// Extracts a short, highlighted context snippet around the first
// occurrence of `needle` in `haystack` — used by both the search results
// panel and the inline "Linked/Unlinked mentions" sections at the bottom
// of a note, so both features share one look.
function snippetAround(haystack, needle, radius = 60) {
  const lower = haystack.toLowerCase();
  const idx = needle ? lower.indexOf(needle.toLowerCase()) : -1;
  if (idx === -1) {
    return { before: haystack.slice(0, radius * 2), match: '', after: '' };
  }
  const start = Math.max(0, idx - radius);
  const end = Math.min(haystack.length, idx + needle.length + radius);
  return {
    before: (start > 0 ? '…' : '') + haystack.slice(start, idx),
    match: haystack.slice(idx, idx + needle.length),
    after: haystack.slice(idx + needle.length, end) + (end < haystack.length ? '…' : '')
  };
}

// Lightweight note finder for the Sparks capture form's "link to a
// note/file" picker — matches title, frontmatter (raw block text, so both
// keys and values count), and body content, in that priority order. Kept
// separate from runVaultSearch/parseSearchQuery: that pipeline is built
// around Obsidian-style structural query syntax (path:/tag:/[key:value]/…)
// for the Search panel, where a bare term only matches content — this is a
// deliberately dumber single-box substring match, which is what "search
// through title, frontmatter, and contents" (asked for verbatim) means for
// a quick picker, not a query language.
function searchNotesForLink(query, filesMeta, getBody, limit = 20) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const results = [];
  for (const f of filesMeta) {
    // Other files (images, PDFs, boards…) match by name only.
    const body = f.kind === 'note' ? getBody(f.id) || '' : '';
    const { frontmatterText, rest } = splitFrontmatterText(body);
    const titleHit = f.name.toLowerCase().includes(q);
    const frontmatterHit = frontmatterText.toLowerCase().includes(q);
    const contentHit = rest.toLowerCase().includes(q);
    if (!titleHit && !frontmatterHit && !contentHit) continue;
    // Title match ranks best, then frontmatter, then plain content —
    // matches the priority order the feature was asked for.
    const rank = titleHit ? 0 : frontmatterHit ? 1 : 2;
    results.push({ file: f, rank });
  }
  results.sort((a, b) => a.rank - b.rank || a.file.name.localeCompare(b.file.name));
  return results.slice(0, limit).map((r) => r.file);
}

// The leading `---\n...\n---` block as raw text (for substring matching
// above) plus everything after it. Doesn't need parseFrontmatter's
// key/value structure — a plain substring test over the raw block covers
// both keys and values in one pass.
function splitFrontmatterText(body) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(body);
  if (!m) return { frontmatterText: '', rest: body };
  return { frontmatterText: m[1], rest: body.slice(m[0].length) };
}

// --- Replace across notes (the Search panel's Replace mode) ---------------
// The find text is taken literally unless `regex` is set. Returns null for
// an empty find or a pattern that cannot match text, { error } for a bad one.
function buildFindRegex(find, { caseSensitive = false, wholeWord = false, regex = false } = {}) {
  if (!find) return null;
  let source = regex ? find : find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (wholeWord) source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
  try {
    const re = new RegExp(source, `gu${caseSensitive ? '' : 'i'}${regex ? 'm' : ''}`);
    return re.test('') ? null : re;
  } catch (err) {
    return { error: err.message };
  }
}

// Every match of `re` in `text`: [{ n, index, text, lineNumber, line, col }],
// `n` being the match's position among the note's matches.
function findMatches(text, re) {
  const out = [];
  let lineStart = 0;
  let lineNumber = 1;
  for (const m of text.matchAll(re)) {
    for (let nl = text.indexOf('\n', lineStart); nl !== -1 && nl < m.index; nl = text.indexOf('\n', lineStart)) {
      lineStart = nl + 1;
      lineNumber += 1;
    }
    const end = text.indexOf('\n', m.index);
    out.push({ n: out.length, index: m.index, text: m[0], lineNumber, line: text.slice(lineStart, end === -1 ? text.length : end), col: m.index - lineStart });
  }
  return out;
}

// `text` with its matches replaced. `only` (a Set of match positions) limits
// it to those. In regex mode the replacement may use $1, $& and so on.
function replaceMatches(text, re, replacement, { regex = false, only = null } = {}) {
  let n = -1;
  return text.replace(re, (...args) => {
    n += 1;
    if (only && !only.has(n)) return args[0];
    if (!regex) return replacement;
    const groups = typeof args[args.length - 1] === 'object' ? args.pop() : undefined;
    const caps = args.slice(1, -2);
    return replacement.replace(/\$(\$|&|\d{1,2}|<[^>]*>)/g, (whole, k) => {
      if (k === '$') return '$';
      if (k === '&') return args[0];
      if (k[0] === '<') return groups?.[k.slice(1, -1)] ?? '';
      return Number(k) >= 1 && Number(k) <= caps.length ? caps[Number(k) - 1] ?? '' : whole;
    });
  });
}

// Notes with at least one match, by file name: [{ file, matches }].
function findInNotes(re, filesMeta, getBody) {
  const out = [];
  filesMeta.forEach((file) => {
    if (file.kind !== 'note') return;
    const matches = findMatches(getBody(file.id) || '', re);
    if (matches.length) out.push({ file, matches });
  });
  return out.sort((a, b) => a.file.name.localeCompare(b.file.name));
}

export { buildFindRegex, findMatches, replaceMatches, findInNotes, parseSearchQuery, runVaultSearch, searchSparks, snippetAround, searchNotesForLink };
