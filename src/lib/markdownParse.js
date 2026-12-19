
// ---------------------------------------------------------------------------
// RegExp wikilink parsing
// ---------------------------------------------------------------------------
// Matches [[Target]], [[Target#heading]], [[Target|Alias]], and their
// embed form ![[Target]] (the leading "!" is accepted but not required —
// see the smart-linking section below for why image links don't need it).
function parseWikilinks(content) {
  const re = /!?\[\[([^[\]|#]+)(?:#[^[\]|]*)?(?:\|([^[\]]+))?\]\]/g;
  const links = [];
  let m;
  while ((m = re.exec(content)) !== null) {
    links.push({ target: m[1].trim(), alias: m[2] ? m[2].trim() : null });
  }
  return links;
}


// ---------------------------------------------------------------------------
// Frontmatter / Properties — a leading "---\n...\n---" YAML-ish block.
// Parsed loosely (key: value per line, values may be inline lists like
// "[a, b]" or comma-separated) — enough to power the Properties panel and
// the tag index without pulling in a real YAML parser.
// ---------------------------------------------------------------------------
function parseFrontmatter(content) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/.exec(content || '');
  if (!m) return { properties: [], body: content || '', raw: '' };
  const raw = m[1];
  const body = content.slice(m[0].length);
  const properties = [];
  const lines = raw.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const kv = /^([^:#\s][^:]*):\s*(.*)$/.exec(line);
    if (!kv) continue;
    let key = kv[1].trim();
    let value = kv[2].trim();
    // Gather an indented "- item" list that follows a bare "key:" line.
    if (!value) {
      const items = [];
      let j = i + 1;
      while (j < lines.length && /^\s*-\s+/.test(lines[j])) {
        items.push(lines[j].replace(/^\s*-\s+/, '').trim());
        j++;
      }
      if (items.length) {
        value = items.join(', ');
        i = j - 1;
      }
    }
    properties.push({ key, value });
  }
  return { properties, body, raw };
}


// `content` with frontmatter property `key` set to the one-line `value`
// (added at the end of the block, or a block is created, when missing).
// An indented list under the old value is replaced with it. An empty value
// keeps the key with nothing after it.
function setFrontmatterProperty(content, key, value) {
  const text = content || '';
  const line = `${key}: ${String(value ?? '').replace(/\r?\n/g, ' ').trim()}`.trimEnd();
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/.exec(text);
  if (!m) return `---\n${line}\n---\n${text}`;
  const lines = m[1].split('\n');
  const at = lines.findIndex((l) => {
    const kv = /^([^:#\s][^:]*):/.exec(l);
    return kv && kv[1].trim().toLowerCase() === key.toLowerCase();
  });
  if (at === -1) lines.push(line);
  else {
    let end = at + 1;
    while (end < lines.length && /^\s+\S/.test(lines[end])) end++;
    lines.splice(at, end - at, line);
  }
  return `---\n${lines.join('\n')}\n---${m[2]}${text.slice(m[0].length)}`;
}

// `content` without frontmatter property `key` (and the list under it); an
// emptied block goes too.
function removeFrontmatterProperty(content, key) {
  const text = content || '';
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/.exec(text);
  if (!m) return text;
  const lines = m[1].split('\n');
  const at = lines.findIndex((l) => {
    const kv = /^([^:#\s][^:]*):/.exec(l);
    return kv && kv[1].trim().toLowerCase() === key.toLowerCase();
  });
  if (at === -1) return text;
  let end = at + 1;
  while (end < lines.length && /^\s+\S/.test(lines[end])) end++;
  lines.splice(at, end - at);
  const rest = text.slice(m[0].length);
  return lines.some((l) => l.trim()) ? `---\n${lines.join('\n')}\n---${m[2]}${rest}` : rest;
}

function splitListValue(value) {
  const trimmed = value.trim().replace(/^\[/, '').replace(/\]$/, '');
  return trimmed
    .split(',')
    .map((s) => s.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean);
}


// Tags come from two places, both real Obsidian conventions: a `tags:` (or
// `tag:`) frontmatter property, and inline `#hashtag` tokens anywhere in the
// body. Nested tags ("#parent/child") are kept as their full path. Inline
// tags inside fenced/inline code are skipped so code samples don't pollute
// the tag index.
function extractTags(content) {
  if (!content) return [];
  const { properties, body } = parseFrontmatter(content);
  const tags = new Set();

  properties.forEach((p) => {
    if (/^tags?$/i.test(p.key)) {
      splitListValue(p.value).forEach((t) => {
        const clean = t.replace(/^#/, '').trim();
        if (clean) tags.add(clean);
      });
    }
  });

  const withoutCode = body.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' ');
  const re = /(^|[\s(])#([A-Za-z][A-Za-z0-9_\-/]*)/g;
  let m;
  while ((m = re.exec(withoutCode)) !== null) {
    tags.add(m[2]);
  }
  return Array.from(tags);
}


// ===========================================================================
// Frontmatter query engine — a small Dataview-style layer over the vault.
//
// Every note becomes a "page" object: its YAML frontmatter properties, plus
// any `key:: value` inline fields found in the body (the other real Dataview
// convention — this is what actually makes frontmatter *queryable* the way
// the person asked for, since most notes put ad hoc facts inline rather
// than in the frontmatter block), plus a reserved `file.*` namespace
// (name/path/folder/link/tags/ctime/mtime). A ```query fenced code block
// (```query or ```dataview, either works) is parsed as a small query
// language — TABLE / LIST / TASK, with FROM / WHERE / SORT / LIMIT — and
// rendered live wherever it appears, in both reading view and the
// CodeMirror live-preview block widgets.
// ===========================================================================

// Dataview's other core convention: a bare `key:: value` line anywhere in
// a note's body (optionally as a list item, `- key:: value`) is a field on
// that page, same as a frontmatter property. Skips fenced code so a code
// sample containing "foo:: bar" doesn't leak into the index.
function extractInlineFields(body) {
  if (!body) return [];
  const withoutFences = body.replace(/```[\s\S]*?```/g, (m) => m.replace(/[^\n]/g, ' '));
  const out = [];
  const re = /^\s*(?:[-*]\s+)?\[?([A-Za-z_][\w \-]*?)\]?::\s*(.+)$/gm;
  let m2;
  while ((m2 = re.exec(withoutFences))) {
    out.push({ key: m2[1].trim(), value: m2[2].trim() });
  }
  return out;
}


// Turns a raw frontmatter/inline-field string into a typed JS value so
// queries can compare numbers as numbers, dates as dates, etc., rather
// than doing string comparison on everything. `[[Link]]` values become a
// small `{ type: 'link', target, display }` record that both the renderer
// and the query comparators know how to unwrap.
function coercePropertyValue(raw) {
  const value = typeof raw === 'string' ? raw.trim() : raw;
  if (value === '' || value == null) return null;
  if (typeof value !== 'string') return value;
  const wikilink = value.match(/^\[\[([^\]|]+)(\|([^\]]+))?\]\]$/);
  if (wikilink) return { type: 'link', target: wikilink[1].trim(), display: (wikilink[3] || wikilink[1]).trim() };
  if (/^\[.*\]$/.test(value)) {
    const items = splitListValue(value);
    if (items.length) return items.map((i) => coercePropertyValue(i));
  }
  if (/^(true|false)$/i.test(value)) return /^true$/i.test(value);
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  if (/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/.test(value)) {
    const d = new Date(value);
    if (!isNaN(d.getTime())) return { type: 'date', value: d, raw: value };
  }
  if (/^["'].*["']$/.test(value)) return value.slice(1, -1);
  return value;
}

// A note's headings, in order, for the Details sidebar's Outline.
function extractHeadings(content) {
  const { body } = parseFrontmatter(content || '');
  const lines = body.split('\n');
  const headings = [];
  lines.forEach((line, lineIndex) => {
    const m = line.match(/^(#{1,6})\s+(.*)$/);
    if (!m) return;
    const level = Math.min(m[1].length, 6);
    const text = m[2].trim();
    const id = text.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    headings.push({ level, text, id, lineIndex });
  });
  return headings;
}

// Blanks out the parts of a note that are not prose (frontmatter,
// code, links, addresses), keeping every index and line break.
function maskNonProse(text) {
  const blank = (s) => s.replace(/[^\n]/g, '\u0000');
  // Fenced code line by line, as the renderer reads it: a fence may be indented, and one left open runs to the end.
  let fence = null;
  const fenced = (s) =>
    s
      .split('\n')
      .map((line) => {
        const mark = /^\s*(```|~~~)/.exec(line)?.[1];
        if (!fence && !mark) return line;
        if (!fence) fence = mark;
        else if (mark === fence) fence = null;
        return blank(line);
      })
      .join('\n');
  return fenced(text.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?=\r?\n|$)/, blank))
    .replace(/`[^`\n]*`/g, blank)
    .replace(/!?\[\[[^[\]]*\]\]/g, blank)
    .replace(/!?\[[^[\]\n]*\]\([^()\n]*\)/g, blank)
    .replace(/<[^<>\n]+>/g, blank)
    .replace(/\b(?:https?:\/\/|www\.)[^\s<>()]+/gi, blank);
}


export { maskNonProse, parseWikilinks, parseFrontmatter, setFrontmatterProperty, removeFrontmatterProperty, splitListValue, extractTags, extractInlineFields, coercePropertyValue, extractHeadings };
