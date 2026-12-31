// ---------------------------------------------------------------------------
// Sparks — quick one-line captures (text, or one or more images, audio
// clips or videos with a caption: an image, audio or video spark), each
// filed under a nested category (same "a/b/c" convention as tags) and
// optionally linked to one or more vault notes/files.
//
// Storage: a single plain-text file, `.store/spark.txt`, inside the vault's
// Drive folder — NOT a regular vault note. It is deliberately excluded from
// the file tree, search, the wikilink graph, and the tag index (see
// `splitInternalVaultData` below, applied in `useVaultSync.js`) so it never
// shows up as something the user browses to directly, per the original
// request ("stuff the user isn't supposed to directly access").
//
// File format: one spark per line, tab-separated fields (a spark's own text
// is inherently one line — see `serializeSparkText` below for how a literal
// tab/newline typed into that text is handled). This is a real plain-text
// file on purpose (not JSON) — it stays trivially readable/appendable by
// something outside this app (e.g. a future minimal native writer) without
// needing a JSON parser.
//
//   id \t createdAt \t category \t linkedFileIds(comma) \t imageFileIds(comma) [\t ~meta] \t text
//
// `~meta` is an optional extra field, written only when a spark has triage
// data: `~u=1;n=<noteFileId>;t=<tag>,<tag>;a=<audioFileId>,<audioFileId>`
// (a: the clips of an audio spark, v: the videos of a video spark, both
// kept in spark-attachments like pictures;
// an old `k=<kind>` is read as a
// tag, see SPARK_KINDS, and not written back;
// u: waiting in the triage inbox; n: the note this spark was promoted to;
// t: the spark's tags, kept here and never in its text). Lines without it
// are exactly the old format.
//
// Screenshot bytes are never inlined here — they're uploaded as their own
// image file (via driveUploadBinary, same as any other vault image) into
// `.store/spark-attachments/`, and this file only stores that file's id, so
// spark.txt itself stays tiny and diffable.
// ---------------------------------------------------------------------------

import { duplicateKey, formattingDensity } from './phraseText.js';

const SPARK_FOLDER_NAME = '.store';
const SPARK_ATTACHMENTS_FOLDER_NAME = 'spark-attachments';
const SPARK_FILE_NAME = 'spark.txt';
// Each save from the Android companion's floating panel is its own
// `.store/spark-inbox-*.txt` file (same line format), written once by the
// server and never changed. useSparks.js folds them into spark.txt and
// trashes each file afterwards.
const SPARK_INBOX_PREFIX = 'spark-inbox-';
// Order of the categories in the Sparks list: a JSON array of full paths.
const SPARK_CATEGORY_ORDER_FILE_NAME = 'spark-categories.json';

// What a spark turned out to be, set while triaging: ordinary tags that the
// selection bar offers as one-click buttons. [old `k=` value, tag].
const SPARK_KINDS = [
  ['idea', 'idea'],
  ['reference', 'reference'],
  ['resource', 'resource'],
  ['rule', 'setting rule']
];
const SPARK_KIND_TAGS = Object.fromEntries(SPARK_KINDS);

// The largest picture, clip or video a spark takes, on the site and from
// the Sparks app (server/src/routes/sparks.js, SparkQueue.kt).
const SPARK_MAX_FILE_BYTES = 200 * 1024 * 1024;
// Attachment previews loaded in the capture and edit forms; the rest are only counted.
const SPARK_PREVIEW_LIMIT = 10;

const FIELD_SEP = '\t';
const LINE_SEP = '\n';

function makeSparkId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

// A spark's text is inherently one line (that's the whole point — newlines
// in the capture textarea split into separate sparks before this ever
// runs). Strip anything that would break the one-line-per-record format if
// it slipped through anyway (a pasted tab/newline).
function sanitizeSparkField(s) {
  return (s || '').replace(/[\t\n\r]+/g, ' ').trim();
}

// One tag: no leading #, and none of the characters the metadata field
// uses as separators.
const cleanSparkTag = (tag) => String(tag || '').replace(/[\t\n\r;,]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^#+\s*/, '');
// A list of tags (or a comma-separated string) -> clean, no repeats
// (ignoring capitals; the first spelling wins).
function cleanSparkTags(tags) {
  const seen = new Set();
  return (Array.isArray(tags) ? tags : String(tags || '').split(','))
    .map(cleanSparkTag)
    .filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()));
}
const hasSparkTag = (spark, tag) => (spark.tags || []).some((t) => t.toLowerCase() === tag.toLowerCase());
const addSparkTags = (spark, tags) => ({ ...spark, tags: cleanSparkTags([...(spark.tags || []), ...tags]) });
const removeSparkTag = (spark, tag) => ({ ...spark, tags: (spark.tags || []).filter((t) => t.toLowerCase() !== tag.toLowerCase()) });
// Every tag in use, most used first: [{ tag, count }].
function allSparkTags(sparks) {
  const counts = new Map();
  sparks.forEach((s) =>
    (s.tags || []).forEach((t) => {
      const key = t.toLowerCase();
      const row = counts.get(key);
      if (row) row.count += 1;
      else counts.set(key, { tag: t, count: 1 });
    })
  );
  return Array.from(counts.values()).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

// An image spark's main content is its images; its text is their caption.
// An audio spark's main content is its clips (`audioFileIds`); it is listed
// under Audio even if it also has pictures. A video spark's is its videos
// (`videoFileIds`), listed under Video whatever else it has.
const isVideoSpark = (s) => (s?.videoFileIds?.length || 0) > 0;
const isAudioSpark = (s) => !isVideoSpark(s) && (s?.audioFileIds?.length || 0) > 0;
const isImageSpark = (s) => !isVideoSpark(s) && !isAudioSpark(s) && (s?.imageFileIds?.length || 0) > 0;
const isTextSpark = (s) => !isVideoSpark(s) && !isAudioSpark(s) && !isImageSpark(s);
// 'video', 'audio', 'image', or '' for a text spark.
const sparkMediaKind = (s) => (isVideoSpark(s) ? 'video' : isAudioSpark(s) ? 'audio' : isImageSpark(s) ? 'image' : '');

function mediaKind(sparks) {
  const kind = sparkMediaKind(sparks[0]);
  return kind && sparks.every((s) => sparkMediaKind(s) === kind) ? kind : null;
}

const mediaIds = (kind, s) => (kind === 'video' ? s.videoFileIds : kind === 'audio' ? s.audioFileIds : s.imageFileIds);

function parseSparkFile(raw) {
  if (!raw) return [];
  return raw
    .split(LINE_SEP)
    // Only the line break is stripped: a spark with no text (images
    // without a caption) ends in an empty field, and trimming that tab
    // away would make its metadata field read as the text.
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => line.trim())
    .map((line) => {
      const [id, createdAt, category, linkedIds, imageIds, ...rest] = line.split(FIELD_SEP);
      const meta = {};
      if (rest.length > 1 && rest[0].startsWith('~')) {
        rest
          .shift()
          .slice(1)
          .split(';')
          .forEach((pair) => {
            const at = pair.indexOf('=');
            if (at > 0) meta[pair.slice(0, at)] = pair.slice(at + 1);
          });
      }
      return {
        untriaged: meta.u === '1',
        noteId: meta.n || '',
        sorted: meta.s === '1',
        tags: cleanSparkTags([...String(meta.t || '').split(','), SPARK_KIND_TAGS[meta.k] || '']),
        id: id || makeSparkId(),
        createdAt: Number(createdAt) || Date.now(),
        category: category || '',
        linkedFileIds: (linkedIds || '').split(',').map((s) => s.trim()).filter(Boolean),
        imageFileIds: (imageIds || '').split(',').map((s) => s.trim()).filter(Boolean),
        audioFileIds: String(meta.a || '').split(',').map((s) => s.trim()).filter(Boolean),
        videoFileIds: String(meta.v || '').split(',').map((s) => s.trim()).filter(Boolean),
        // The text itself may legitimately contain the field separator if a
        // very old/foreign line ever had one — rejoin defensively.
        text: rest.join(FIELD_SEP)
      };
    });
}

function sparkMetaField(s) {
  const parts = [];
  if (s.untriaged) parts.push('u=1');
  if (s.noteId) parts.push(`n=${s.noteId}`);
  if (s.sorted) parts.push('s=1');
  const tags = cleanSparkTags(s.tags);
  if (tags.length) parts.push(`t=${tags.join(',')}`);
  if (s.audioFileIds?.length) parts.push(`a=${s.audioFileIds.join(',')}`);
  if (s.videoFileIds?.length) parts.push(`v=${s.videoFileIds.join(',')}`);
  return parts.length ? [`~${parts.join(';')}`] : [];
}

function serializeSparkFile(sparks) {
  return sparks
    .map((s) =>
      [
        s.id,
        s.createdAt,
        sanitizeSparkField(s.category),
        (s.linkedFileIds || []).join(','),
        (s.imageFileIds || []).join(','),
        ...sparkMetaField(s),
        sanitizeSparkField(s.text)
      ].join(FIELD_SEP)
    )
    .join(LINE_SEP);
}

// Builds one or more new spark records from a single capture-form
// submission. `textLines` is the raw (possibly multi-line) textarea value;
// each non-empty line becomes its own spark sharing `category`/
// `linkedFileIds`, EXCEPT when a screenshot is attached — a screenshot is
// one artifact, so it becomes exactly one spark, and the whole textarea
// value (not split) becomes that spark's caption instead.
// Checks freshly captured sparks against the stored ones (and each other)
// before they are added. Two texts are duplicates when they match once
// case, punctuation and spacing are ignored. A duplicate is not added: it
// is skipped, or, when it is the more carefully written of the two (more
// punctuation/capitals), its text replaces the stored spark's. Sparks with
// a screenshot are never treated as duplicates. Tags are kept on the
// surviving spark even when its text stays unchanged.
// -> { sparks: stored list after dedupe, updated: whether it changed, added: sparks to append,
//      report: [{ text, action: 'added' | 'skipped' | 'replaced', matched, category }] }
function dedupeCapture(existing, fresh) {
  const sparks = existing.slice();
  let updated = false;
  const byKey = new Map();
  sparks.forEach((s, i) => {
    const key = s.text && isTextSpark(s) ? duplicateKey(s.text) : '';
    if (key && !byKey.has(key)) byKey.set(key, i);
  });
  const added = [];
  const addedKeys = new Map();
  const report = [];
  fresh.forEach((s) => {
    const key = s.text && isTextSpark(s) ? duplicateKey(s.text) : '';
    if (key && byKey.has(key)) {
      const at = byKey.get(key);
      const old = sparks[at];
      const replaceText = formattingDensity(s.text) > formattingDensity(old.text);
      const tags = cleanSparkTags([...(old.tags || []), ...(s.tags || [])]);
      if (replaceText || tags.length > (old.tags || []).length) {
        sparks[at] = { ...old, text: replaceText ? s.text : old.text, tags };
        updated = true;
      }
      report.push({ text: s.text, action: replaceText ? 'replaced' : 'skipped', matched: old.text, category: old.category });
    } else if (key && addedKeys.has(key)) {
      const at = addedKeys.get(key);
      const first = added[at];
      added[at] = addSparkTags(first, s.tags || []);
      report.push({ text: s.text, action: 'skipped', matched: first.text, category: s.category });
    } else {
      if (key) addedKeys.set(key, added.length);
      added.push(s);
      report.push({ text: s.text, action: 'added' });
    }
  });
  return { sparks, updated, added, report };
}

// Three-way merge by spark id, for saving a list when spark.txt changed on
// Drive since this tab read it. `base` is what this tab last read or wrote,
// `mine` the list being saved, `theirs` what Drive holds now. This tab's
// edits and deletes win; everything it left alone follows Drive.
function reconcileSparks(base, mine, theirs) {
  const line = (s) => serializeSparkFile([s]);
  const baseById = new Map(base.map((s) => [s.id, line(s)]));
  const theirsById = new Map(theirs.map((s) => [s.id, s]));
  const mineIds = new Set(mine.map((s) => s.id));
  const out = [];
  mine.forEach((s) => {
    const untouched = baseById.get(s.id) === line(s);
    const theirSpark = theirsById.get(s.id);
    if (!theirSpark) {
      if (!untouched) out.push(s);
    } else out.push(untouched ? theirSpark : s);
  });
  theirs.forEach((s) => {
    if (!mineIds.has(s.id) && !baseById.has(s.id)) out.push(s);
  });
  return out;
}

// Removes duplicates among the sparks in `scopeIds` (same rule as
// dedupeCapture). The first of each group, in `scopeIds` order (the order
// on screen), stays where it is and takes the
// best-written text, the first kind and note found, and everyone's links.
// -> { sparks: next list, removed: how many were dropped }
function dedupeSparks(sparks, scopeIds) {
  const byId = new Map(sparks.map((s) => [s.id, s]));
  const groups = new Map();
  scopeIds.forEach((id) => {
    const s = byId.get(id);
    if (!s || !s.text || !isTextSpark(s)) return;
    const key = duplicateKey(s.text);
    if (!key) return;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  });
  return mergeSparkGroups(sparks, Array.from(groups.values()));
}

// Folds each group of sparks into its first, which takes the best-written
// text, the first note found, and everyone's tags and links.
function mergeSparkGroups(sparks, groups) {
  const drop = new Set();
  const kept = new Map();
  groups.forEach((group) => {
    if (group.length < 2) return;
    const [first, ...others] = group;
    const best = group.reduce((a, b) => (formattingDensity(b.text) > formattingDensity(a.text) ? b : a));
    others.forEach((s) => drop.add(s.id));
    kept.set(first.id, {
      ...first,
      text: best.text,
      noteId: first.noteId || others.find((s) => s.noteId)?.noteId || '',
      // Out of the Inbox as soon as any copy of it was triaged.
      untriaged: group.every((s) => s.untriaged),
      tags: cleanSparkTags(group.flatMap((s) => s.tags || [])),
      linkedFileIds: Array.from(new Set(group.flatMap((s) => s.linkedFileIds || [])))
    });
  });
  return { sparks: sparks.filter((s) => !drop.has(s.id)).map((s) => kept.get(s.id) || s), removed: drop.size };
}

// Dedupe for media sparks, whose copies are found by what they
// show or sound like (hooks/useSparkSimilarity.js): `pairs` are
// [id of a copy, id of the spark it copies]. Same result shape as dedupeSparks.
function mergeSparkCopies(sparks, pairs) {
  const byId = new Map(sparks.map((s) => [s.id, s]));
  const groups = new Map();
  pairs.forEach(([copy, keep]) => {
    if (!byId.has(copy) || !byId.has(keep)) return;
    if (!groups.has(keep)) groups.set(keep, [byId.get(keep)]);
    groups.get(keep).push(byId.get(copy));
  });
  return mergeSparkGroups(sparks, Array.from(groups.values()));
}

function buildSparksFromCapture({ category, textLines, linkedFileIds, imageFileIds, audioFileIds, videoFileIds, tags, groupMedia = true }) {
  const cleanCategory = sanitizeSparkField(category);
  const cleanTags = cleanSparkTags(tags);
  const now = Date.now();
  const media = [
    ['imageFileIds', imageFileIds || []],
    ['audioFileIds', audioFileIds || []],
    ['videoFileIds', videoFileIds || []]
  ].filter(([, ids]) => ids.length);
  if (media.length) {
    const base = {
      createdAt: now,
      category: cleanCategory,
      linkedFileIds: linkedFileIds || [],
      untriaged: true,
      tags: cleanTags,
      text: sanitizeSparkField((textLines || '').replace(/\n/g, ' '))
    };
    if (!groupMedia) {
      // Bulk media can be kept apart from the start: one spark per file,
      // each with the same caption, category, links and tags.
      return media.flatMap(([field, ids]) => ids.map((id) => ({
        ...base,
        id: makeSparkId(),
        imageFileIds: field === 'imageFileIds' ? [id] : [],
        audioFileIds: field === 'audioFileIds' ? [id] : [],
        videoFileIds: field === 'videoFileIds' ? [id] : []
      })));
    }
    return [
      {
        ...base,
        id: makeSparkId(),
        imageFileIds: imageFileIds || [],
        audioFileIds: audioFileIds || [],
        videoFileIds: videoFileIds || []
      }
    ];
  }
  return (textLines || '')
    .split('\n')
    .map((line) => sanitizeSparkField(line))
    .filter(Boolean)
    .map((text) => ({
      id: makeSparkId(),
      createdAt: now,
      category: cleanCategory,
      linkedFileIds: linkedFileIds || [],
      imageFileIds: [],
      untriaged: true,
      tags: cleanTags,
      text
    }));
}

// One spark per file in a grouped image, audio or video spark. The first
// file keeps the original spark id (so references to it stay valid); every
// later file is a copy of it with a fresh id. Each result is unsorted:
// the grouped spark's similarity placement does not describe its files as
// separate rows. Text sparks and sparks with one file are returned unchanged.
function splitMediaSpark(spark) {
  const kind = sparkMediaKind(spark);
  const ids = kind ? mediaIds(kind, spark) || [] : [];
  if (!kind || ids.length < 2) return [spark];
  const empty = { imageFileIds: [], audioFileIds: [], videoFileIds: [] };
  return ids.map((id, index) => ({
    ...spark,
    ...empty,
    id: index === 0 ? spark.id : makeSparkId(),
    sorted: false,
    [`${kind}FileIds`]: [id]
  }));
}

// Splits every grouped media spark named by `ids`. Returns the next list
// plus how many sparks were split and extra rows created.
function splitMediaSparks(sparks, ids) {
  const wanted = new Set(ids);
  let split = 0;
  let extra = 0;
  const next = [];
  sparks.forEach((spark) => {
    if (!wanted.has(spark.id)) {
      next.push(spark);
      return;
    }
    const parts = splitMediaSpark(spark);
    if (parts.length > 1) {
      split += 1;
      extra += parts.length - 1;
    }
    next.push(...parts);
  });
  return { sparks: next, split, extra };
}

// Merges sparks into the first one: its category and kind win, texts that
// differ are joined, links are pooled. Returns the next sparks array.
function mergeSparks(sparks, ids) {
  const picked = sparks.filter((s) => ids.includes(s.id));
  if (picked.length < 2) return sparks;
  const [first, ...others] = picked;
  const texts = [];
  picked.forEach((s) => {
    if (s.text && !texts.some((t) => t.toLowerCase() === s.text.toLowerCase())) texts.push(s.text);
  });
  const merged = {
    ...first,
    text: texts.join(' / '),
    noteId: first.noteId || others.find((s) => s.noteId)?.noteId || '',
    imageFileIds: Array.from(new Set(picked.flatMap((s) => s.imageFileIds || []))),
    audioFileIds: Array.from(new Set(picked.flatMap((s) => s.audioFileIds || []))),
    videoFileIds: Array.from(new Set(picked.flatMap((s) => s.videoFileIds || []))),
    tags: cleanSparkTags(picked.flatMap((s) => s.tags || [])),
    linkedFileIds: Array.from(new Set(picked.flatMap((s) => s.linkedFileIds || [])))
  };
  const drop = new Set(others.map((s) => s.id));
  return sparks.filter((s) => !drop.has(s.id)).map((s) => (s.id === first.id ? merged : s));
}

const URL_RE = /https?:\/\/[^\s<>"')\]]+/g;
const safeFileName = (text) => String(text || '').replace(/[\\/:*?"<>|#^[\]]+/g, ' ').replace(/\s+/g, ' ').trim();

// File name for the note a spark is promoted to: its text without links,
// cut at a word boundary.
function sparkNoteName(spark) {
  const base = safeFileName(String(spark.text || '').replace(URL_RE, '')) || safeFileName(spark.category.split('/').pop()) || 'Idea';
  if (base.length <= 60) return base;
  const cut = base.slice(0, 60);
  return cut.slice(0, cut.lastIndexOf(' ') > 30 ? cut.lastIndexOf(' ') : 60).trim();
}

// The idea note made from one or more sparks (the first names it).
function ideaNoteTemplate(name, sparks) {
  const topics = Array.from(new Set(sparks.map((s) => s.category).filter(Boolean)));
  const links = Array.from(new Set(sparks.flatMap((s) => String(s.text || '').match(URL_RE) || [])));
  const lines = sparks.map((s) => s.text).filter(Boolean);
  const body = lines.length > 1 ? lines.map((l) => `- ${l}`).join('\n') : lines[0] || '';
  return [
    '---',
    'kind: idea',
    'status: raw',
    `topics: [${topics.join(', ')}]`,
    '---',
    `# ${name}`,
    '',
    body,
    '',
    '## What it is',
    '',
    '## How it works',
    '',
    '## Use in games',
    '',
    '## Sources',
    ...links.map((l) => `- ${l}`),
    ''
  ].join('\n');
}

// Nested-category tree: every prefix of "vehicles/boat/small" becomes its
// own row with a rolled-up count, parents before their children. Siblings
// follow `order` (full paths, from spark-categories.json) and the ones it
// doesn't list come after, alphabetically.
function buildSparkCategoryTree(sparks, order = []) {
  const countByPath = new Map();
  sparks.forEach((s) => {
    if (!s.category) return;
    const parts = s.category.split('/').filter(Boolean);
    let path = '';
    parts.forEach((part) => {
      path = path ? `${path}/${part}` : part;
      countByPath.set(path, (countByPath.get(path) || 0) + 1);
    });
  });
  const rank = new Map(order.map((path, i) => [path, i]));
  const childrenOf = new Map();
  countByPath.forEach((_, path) => {
    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    if (!childrenOf.has(parent)) childrenOf.set(parent, []);
    childrenOf.get(parent).push(path);
  });
  const rows = [];
  const walk = (parent, depth) => {
    (childrenOf.get(parent) || [])
      .sort((a, b) => (rank.has(a) ? rank.get(a) : Infinity) - (rank.has(b) ? rank.get(b) : Infinity) || a.localeCompare(b))
      .forEach((path) => {
        rows.push({ path, name: path.slice(path.lastIndexOf('/') + 1), depth, count: countByPath.get(path) });
        walk(path, depth + 1);
      });
  };
  walk('', 0);
  return rows;
}

const cleanCategoryPath = (path) => sanitizeSparkField(path).split('/').map((p) => p.trim()).filter(Boolean).join('/');
const underCategory = (category, path) => category === path || category.startsWith(`${path}/`);
const swapPrefix = (category, from, to) => (underCategory(category, from) ? `${to}${category.slice(from.length)}` : category);

// Renames or moves a category and everything nested in it. Sparks keep
// their place in the list, so a similarity-sorted order survives.
function renameSparkCategory(sparks, from, to) {
  return sparks.map((s) => (underCategory(s.category, from) ? { ...s, category: swapPrefix(s.category, from, to) } : s));
}

// The saved category order after `from` became `to`: `tree` is the list as
// shown before the change, so siblings keep their places.
function renameInCategoryOrder(tree, from, to) {
  const order = new Set();
  tree.forEach((row) => {
    // A parent the new name brings into being takes the renamed one's place.
    const parts = swapPrefix(row.path, from, to).split('/');
    parts.forEach((_, i) => order.add(parts.slice(0, i + 1).join('/')));
  });
  return Array.from(order);
}

// The saved category order after moving `path` one place up (-1) or down
// (+1) among its siblings, or null when it is already at that end.
function shiftCategoryOrder(tree, path, step) {
  const parentOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
  const siblings = tree.filter((row) => parentOf(row.path) === parentOf(path)).map((row) => row.path);
  const at = siblings.indexOf(path);
  const other = siblings[at + step];
  if (at < 0 || !other) return null;
  return tree.map((row) => (row.path === path ? other : row.path === other ? path : row.path));
}

function mergeCategoryOrder(existing, requested) {
  const ordered = [...new Set(requested.map(cleanCategoryPath).filter(Boolean))];
  const listed = new Set(ordered);
  let at = 0;
  return [...existing.map((path) => listed.has(path) ? ordered[at++] : path), ...ordered.slice(at)];
}

// All distinct category paths, for the capture form's autocomplete —
// leaf-or-not doesn't matter there, any existing path (full or partial) is
// a valid suggestion to complete to.
function allSparkCategoryPaths(sparks) {
  const set = new Set();
  sparks.forEach((s) => {
    if (s.category) set.add(s.category);
  });
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

// fileId -> Spark[] for the "this note has N sparks" indicator, both on the
// note itself and (reverse lookup, same map) from the spark's own row.
function buildSparksByFileId(sparks) {
  const map = new Map();
  sparks.forEach((s) => {
    (s.linkedFileIds || []).forEach((fid) => {
      if (!map.has(fid)) map.set(fid, []);
      map.get(fid).push(s);
    });
  });
  return map;
}

// Categories whose own full path matches `query`, plus their ancestors so
// the filtered list keeps its nesting. Matching is case-insensitive.
function filterSparkCategoryTree(tree, query) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return tree;
  const keep = new Set();
  tree.forEach((row) => {
    if (!row.path.toLowerCase().includes(q)) return;
    let path = row.path;
    while (path) {
      keep.add(path);
      path = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    }
  });
  return tree.filter((row) => keep.has(row.path));
}

const SPARK_ATTACHMENT_ORPHAN_GRACE_MS = 30 * 24 * 60 * 60 * 1000;

// Attachment files no current spark references. A new upload is not yet
// named by any spark while the phone/web save around it finishes (and a
// phone retry can arrive much later), so only files unchanged for thirty
// days are candidates. `files` must already be just the attachment
// folder's direct children.
function orphanSparkAttachments(files, sparks, now = Date.now(), graceMs = SPARK_ATTACHMENT_ORPHAN_GRACE_MS) {
  const used = new Set(sparks.flatMap((s) => [...(s.imageFileIds || []), ...(s.audioFileIds || []), ...(s.videoFileIds || [])]));
  return files.filter((f) => {
    if (used.has(f.id)) return false;
    const modified = Date.parse(f.modifiedTime || '');
    return Number.isFinite(modified) && now - modified >= graceMs;
  });
}

// ---------------------------------------------------------------------------
// Keeps `.store/` (and everything inside it) out of the normal vault: the
// file tree, full-text search, the tag index, and the wikilink graph all
// consume `foldersMeta`/`filesMeta` as returned by useVaultSync — so
// stripping it there, once, is the single point that keeps it invisible
// everywhere (3.4). Strips every folder named SPARK_FOLDER_NAME, and
// whatever's nested under it.
// ---------------------------------------------------------------------------
function splitInternalVaultData(folders, files) {
  // Every `.store` folder counts, wherever it sits and however many there
  // are (a duplicate from a capture that raced the first sync, or one nested
  // in a subfolder) — any left visible would show in the file tree. The
  // "primary" one, where sparks load from and save to, is whichever holds
  // the most recently modified spark.txt (else the first).
  const roots = folders.filter((f) => f.name === SPARK_FOLDER_NAME);
  if (!roots.length) return { folders, files, internalFolder: null, internalFiles: [] };
  const rootIds = new Set(roots.map((f) => f.id));
  const newest = files
    .filter((f) => f.name === SPARK_FILE_NAME && rootIds.has(f.parents?.[0]))
    .sort((x, y) => (y.modifiedTime || '').localeCompare(x.modifiedTime || ''))[0];
  const internalFolder = (newest && roots.find((f) => f.id === newest.parents[0])) || roots[0];

  const internalFolderIds = new Set(rootIds);
  // One extra pass is enough — this only ever nests one level deep
  // (spark-attachments/), but walk to a fixed point anyway so a manually
  // reorganized Drive folder can't accidentally leak a nested folder in.
  let grew = true;
  while (grew) {
    grew = false;
    folders.forEach((f) => {
      const parentId = f.parents?.[0];
      if (parentId && internalFolderIds.has(parentId) && !internalFolderIds.has(f.id)) {
        internalFolderIds.add(f.id);
        grew = true;
      }
    });
  }

  const publicFolders = folders.filter((f) => !internalFolderIds.has(f.id));
  const internalFiles = files.filter((f) => internalFolderIds.has(f.parents?.[0]));
  const publicFiles = files.filter((f) => !internalFolderIds.has(f.parents?.[0]));

  return { folders: publicFolders, files: publicFiles, internalFolder, internalFolders: folders.filter((f) => internalFolderIds.has(f.id)), internalFiles };
}

export { SPARK_MAX_FILE_BYTES, SPARK_PREVIEW_LIMIT, isImageSpark, isAudioSpark, isVideoSpark, isTextSpark, sparkMediaKind, mediaKind, mediaIds, mergeSparkCopies, SPARK_INBOX_PREFIX, reconcileSparks, cleanSparkTags, hasSparkTag, addSparkTags, removeSparkTag, allSparkTags, cleanCategoryPath, renameSparkCategory, renameInCategoryOrder, shiftCategoryOrder, mergeCategoryOrder, SPARK_CATEGORY_ORDER_FILE_NAME,
  SPARK_FOLDER_NAME,
  SPARK_ATTACHMENTS_FOLDER_NAME,
  SPARK_FILE_NAME,
  SPARK_KINDS,
  SPARK_KIND_TAGS,
  makeSparkId,
  sanitizeSparkField,
  safeFileName,
  mergeSparks,
  splitMediaSpark,
  splitMediaSparks,
  dedupeCapture,
  dedupeSparks,
  sparkNoteName,
  ideaNoteTemplate,
  parseSparkFile,
  serializeSparkFile,
  buildSparksFromCapture,
  buildSparkCategoryTree,
  filterSparkCategoryTree,
  orphanSparkAttachments,
  SPARK_ATTACHMENT_ORPHAN_GRACE_MS,
  allSparkCategoryPaths,
  buildSparksByFileId,
  splitInternalVaultData
};
