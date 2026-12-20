// ---------------------------------------------------------------------------
// What the chat may read, logic only: the scope tree (folders and notes,
// sparks by category), which of it is ticked, and the @[[…]] references in
// a question.
//
// Ticks are stored as { [key]: boolean } holding only what the user set.
// An item follows its nearest ancestor that has an entry, and is ticked
// when none has, so new notes and categories are included by default.
// Keys: 'notes', 'f:<folder id>', 'n:<note id>', 'sparks', 's:<category
// path>', and 's:' for sparks with no category.
// ---------------------------------------------------------------------------
import { READABLE_KINDS } from '../../lib/fileText.js';
import { chatMediaKind } from './chatMediaKinds.js';

const NOTES_KEY = 'notes';
const SPARKS_KEY = 'sparks';
const NO_CATEGORY = 'No category';
const noteName = (name) => name.replace(/\.md$/i, '');

const scopeStorageKey = (storeId, scopeId) => `store-chat-scope:${storeId}:${scopeId}`;

function loadChatScope(storeId, scopeId) {
  try {
    const v = JSON.parse(localStorage.getItem(scopeStorageKey(storeId, scopeId)) || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

// -> [notesRoot, sparksRoot]; node: { key, kind, label, path, count, children }
// `count` is the notes or sparks under the node. Folders with no notes are left out.
// `categoryRows` is sparkStore.js's buildSparkCategoryTree output.
function buildScopeTree(tree, sparks, categoryRows = []) {
  const walk = (nodes, prefix) =>
    (nodes || []).flatMap((n) => {
      const path = prefix ? `${prefix}/${n.name}` : n.name;
      if (n.type === 'folder') {
        const children = walk(n.children, path);
        const count = children.reduce((sum, c) => sum + c.count, 0);
        return count ? [{ key: `f:${n.id}`, kind: 'folder', label: n.name, path, count, children }] : [];
      }
      // Databases, boards, flowcharts and timelines sit beside the notes: same keys, `doc` says which kind.
      const media = chatMediaKind(n);
      if (n.kind !== 'note' && !READABLE_KINDS[n.kind] && !media) return [];
      return [{ key: `n:${n.id}`, kind: 'note', doc: READABLE_KINDS[n.kind] ? n.kind : '', media, id: n.id, modifiedTime: n.modifiedTime, label: noteName(n.name), path: noteName(path), count: 1, children: [] }];
    });
  const noteNodes = walk(tree, '');

  const catNodes = [];
  const stack = []; // open ancestors of the row being placed
  categoryRows.forEach((row) => {
    const node = { key: `s:${row.path}`, kind: 'category', label: row.name, path: row.path, count: row.count, children: [] };
    stack.length = row.depth;
    (row.depth ? stack[row.depth - 1].children : catNodes).push(node);
    stack[row.depth] = node;
  });
  const loose = sparks.filter((s) => !s.category).length;
  if (loose) catNodes.push({ key: 's:', kind: 'category', label: NO_CATEGORY, path: '', count: loose, children: [] });

  return [
    { key: NOTES_KEY, kind: 'root', label: 'Files', path: '', count: noteNodes.reduce((n, c) => n + c.count, 0), children: noteNodes },
    { key: SPARKS_KEY, kind: 'root', label: 'Sparks', path: '', count: sparks.length, children: catNodes }
  ];
}

// For every node key: { on, mixed, picked } — whether it is ticked, whether
// something under it differs, and how many of its notes/sparks are in scope.
function resolveScope(roots, ticks) {
  const out = new Map();
  const walk = (node, inherited) => {
    const on = node.key in ticks ? !!ticks[node.key] : inherited;
    let picked = 0;
    let below = 0;
    let mixed = false;
    node.children.forEach((c) => {
      const r = walk(c, on);
      picked += r.picked;
      below += c.count;
      if (r.mixed || r.on !== on) mixed = true;
    });
    // What sits directly on the node (a note itself, sparks filed exactly in a parent category).
    picked += on ? node.count - below : 0;
    const r = { on, mixed, picked };
    out.set(node.key, r);
    return r;
  };
  roots.forEach((r) => walk(r, true));
  return out;
}

// Ticks after setting `node` (and so everything under it) to `value`.
function setTick(ticks, node, value) {
  const next = { ...ticks };
  const clear = (n) => n.children.forEach((c) => { delete next[c.key]; clear(c); });
  clear(node);
  next[node.key] = value;
  return next;
}

// (noteId) => bool and (spark) => bool for the current ticks.
function scopeFilters(roots, ticks) {
  const state = resolveScope(roots, ticks);
  const sparkOn = (category) => {
    if (!category) return state.get('s:')?.on ?? state.get(SPARKS_KEY)?.on ?? true;
    // The category may be new since the tree was built: fall back to its parents.
    for (let path = category; ; path = path.slice(0, path.lastIndexOf('/'))) {
      const r = state.get(`s:${path}`);
      if (r) return r.on;
      if (!path.includes('/')) return state.get(SPARKS_KEY)?.on ?? true;
    }
  };
  return {
    note: (id) => state.get(`n:${id}`)?.on ?? state.get(NOTES_KEY)?.on ?? true,
    spark: (s) => sparkOn(s.category || '')
  };
}

// ---- @ references ----------------------------------------------------------
// In a question: @[[Folder/Note]] a note, @[[Folder/]] a folder,
// @[[sparks:Category/Sub]] a spark category, @[[sparks:*]] every spark.
// A bare name is always a note, so a note called "Sparks" stays a note.
// A name may itself hold brackets ("Boss [WIP]"): the reference ends at the last ]] of a run.
// @[[chat:Title]] a saved conversation.
// An unfinished @[[ never swallows the reference after it.
const MENTION_RE = /@\[\[((?:(?!@\[\[).)+?)\]\](?!\])/g;
const mentionText = (target) => `@[[${target}]]`;

// Everything that can be referenced: [{ kind, target, label, hint }]
function mentionTargets(roots, chats = []) {
  const out = [];
  const walk = (node) => {
    if (node.kind === 'note') out.push({ kind: 'note', target: node.path, label: node.label, hint: node.path.includes('/') ? node.path.slice(0, node.path.lastIndexOf('/')) : '' });
    else if (node.kind === 'folder') out.push({ kind: 'folder', target: `${node.path}/`, label: `${node.label}/`, hint: `${node.count} file${node.count === 1 ? '' : 's'}` });
    else if (node.kind === 'category' && node.path) out.push({ kind: 'category', target: `sparks:${node.path}`, label: node.path, hint: `${node.count} spark${node.count === 1 ? '' : 's'}` });
    node.children.forEach(walk);
  };
  roots.forEach(walk);
  if (roots[1]?.count) out.push({ kind: 'category', target: 'sparks:*', label: 'All sparks', hint: `${roots[1].count} sparks` });
  chats.forEach((c) => out.push({ kind: 'chat', target: `chat:${c.title}`, label: c.title, hint: 'saved chat' }));
  return out;
}

// The targets matching what was typed after "@", best first.
function searchMentions(targets, query, limit = 8) {
  const q = query.toLowerCase();
  const scored = [];
  targets.forEach((t) => {
    const label = t.label.toLowerCase();
    const full = t.target.toLowerCase();
    const score = !q ? 1 : label.startsWith(q) ? 4 : label.includes(q) ? 3 : full.includes(q) ? 2 : 0;
    if (score) scored.push({ t, score });
  });
  return scored.sort((a, b) => b.score - a.score || a.t.label.length - b.t.label.length).slice(0, limit).map((x) => x.t);
}

// The "@word" being typed just before the caret, or null.
function mentionAtCaret(text, caret) {
  const m = /(?:^|\s)@([^\s@[\]]*)$/.exec(text.slice(0, caret));
  return m ? { query: m[1], start: caret - m[1].length - 1 } : null;
}

// What a question's references point at: { note(id), spark(spark), chats: [saved chat], unknown: [target] }
function resolveMentions(question, roots, chats = []) {
  const namedChats = new Map();
  const noteIds = new Set();
  const categories = [];
  let allSparks = false;
  const unknown = [];
  const notes = [];
  const folders = [];
  const walk = (node) => {
    if (node.kind === 'note') notes.push(node);
    if (node.kind === 'folder') folders.push(node);
    node.children.forEach(walk);
  };
  walk(roots[0]);
  const categoryPaths = new Set();
  const walkCats = (node) => {
    if (node.kind === 'category' && node.path) categoryPaths.add(node.path.toLowerCase());
    node.children.forEach(walkCats);
  };
  walkCats(roots[1]);
  const addAll = (node) => (node.kind === 'note' ? noteIds.add(node.id) : node.children.forEach(addAll));
  for (const m of question.matchAll(MENTION_RE)) {
    const target = m[1].trim();
    const low = target.toLowerCase();
    if (low === 'sparks:*') allSparks = true;
    else if (low.startsWith('chat:')) {
      const hit = chats.filter((c) => c.title.toLowerCase() === low.slice(5).trim());
      if (hit.length) hit.forEach((c) => namedChats.set(c.id, c));
      else unknown.push(target);
    }
    else if (low.startsWith('sparks:')) {
      const path = low.slice(7).replace(/\/+$/, '');
      if (categoryPaths.has(path)) categories.push(path);
      else unknown.push(target);
    }
    else if (low.endsWith('/')) {
      const hit = folders.filter((f) => f.path.toLowerCase() === low.slice(0, -1));
      if (hit.length) hit.forEach(addAll);
      else unknown.push(target);
    } else {
      const want = low.replace(/\.md$/, '');
      // The full path, or failing that a bare note name.
      let hit = notes.filter((n) => n.path.toLowerCase() === want);
      if (!hit.length) hit = notes.filter((n) => n.label.toLowerCase() === want);
      if (hit.length) hit.forEach((n) => noteIds.add(n.id));
      else unknown.push(target);
    }
  }
  return {
    any: allSparks || noteIds.size > 0 || categories.length > 0 || namedChats.size > 0,
    chats: [...namedChats.values()],
    note: (id) => noteIds.has(id),
    spark: (s) => {
      if (allSparks) return true;
      const c = (s.category || '').toLowerCase();
      return categories.some((p) => c === p || c.startsWith(`${p}/`));
    },
    unknown
  };
}

export { NOTES_KEY, SPARKS_KEY, MENTION_RE, scopeStorageKey, loadChatScope, buildScopeTree, resolveScope, setTick, scopeFilters, mentionTargets, searchMentions, mentionAtCaret, mentionText, resolveMentions };
