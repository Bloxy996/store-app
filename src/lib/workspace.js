// ---------------------------------------------------------------------------
// Workspace model: the General space, the Drafts space and game projects.
//
// Drafts is General's unfinished counterpart: write-ups too long for a
// spark that are not settled yet. Its files live in an app-managed
// `.drafts/` folder at the vault root, created the first time it is used;
// a draft is finished by moving it to General or a project.
//
// A project is its own object in the app (Home cards, the scope switcher),
// never a folder in the file tree. On Drive each project's files live in
// an app-managed folder, `.projects/<project name>/`, at the vault root;
// buildScope() below hides `.projects` from General and makes a project's
// folder the root of that project's tree.
//
// Project metadata (icon, description) and the Codex kinds live in
// `.store/workspace.json` (CLAUDE.md 3.8):
//   { version: 1,
//     projects: { [projectFolderId]: { icon, description } },
//     codex: { kinds: [kind], byProject: { [projectFolderId]: [kind] } },
//     timelines: { general: doc, [projectFolderId]: doc },
//     dictionary: [word] }   words added to the spelling dictionary
//   doc = a timeline document (features/timeline/timelineState.js): one
//   built-in timeline for General and one per project.
// The file is written whole, so useWorkspace re-reads it before each save
// and folds in what another tab or device changed (mergeWorkspaces).
//   kind = { id, name, plural, properties: [key], headings: [title] }
// ---------------------------------------------------------------------------
const PROJECTS_FOLDER_NAME = '.projects';
const WORKSPACE_FILE_NAME = 'workspace.json';
const DRAFTS_FOLDER_NAME = '.drafts';
const GENERAL_SCOPE = 'general';
const DRAFTS_SCOPE = 'drafts';
const CODEX_PROPERTY = 'codex'; // older frontmatter key for a note's type; still read
const TYPE_PROPERTY = 'type'; // frontmatter key that names a note's type
const CODEX_FOLDER_NAME = 'Codex';

const DEFAULT_CODEX_KINDS = [
  { id: 'character', name: 'Character', plural: 'Characters', properties: ['role', 'species', 'affiliation', 'status'], headings: ['Appearance', 'Personality', 'Background', 'Abilities', 'Relationships'] },
  { id: 'location', name: 'Location', plural: 'Locations', properties: ['region', 'kind', 'ruler'], headings: ['Description', 'History', 'Points of interest', 'Inhabitants'] },
  { id: 'faction', name: 'Faction', plural: 'Factions', properties: ['leader', 'base', 'alignment'], headings: ['Goals', 'History', 'Members', 'Relations'] },
  { id: 'creature', name: 'Creature', plural: 'Creatures', properties: ['habitat', 'threat', 'drops'], headings: ['Description', 'Behavior', 'Abilities'] },
  { id: 'item', name: 'Item', plural: 'Items', properties: ['kind', 'rarity', 'owner'], headings: ['Description', 'Effects', 'How to get it'] },
  { id: 'quest', name: 'Quest', plural: 'Quests', properties: ['giver', 'location', 'reward', 'status'], headings: ['Summary', 'Steps', 'Outcomes'] },
  { id: 'ability', name: 'Ability', plural: 'Abilities', properties: ['kind', 'cost', 'cooldown'], headings: ['Effect', 'Scaling', 'Notes'] },
  { id: 'lore', name: 'Lore', plural: 'Lore', properties: ['era', 'source'], headings: ['Summary', 'Details'] }
];

// The note types that used to be `type` values in the frontmatter settings.
// Added once to a store whose list predates them (parseWorkspace).
const FRONTMATTER_TYPES = [
  { id: 'info', name: 'Info', plural: 'Info', properties: [], headings: [] },
  { id: 'entity', name: 'Entity', plural: 'Entities', properties: ['aliases'], headings: [], inserts: { aliases: '[ALIAS]' } },
  { id: 'event', name: 'Event', plural: 'Events', properties: ['after'], headings: [], inserts: { after: '\n  - "[[]]"' } },
  { id: 'game', name: 'Game', plural: 'Games', properties: ['aliases'], headings: [], inserts: { aliases: '[ALIAS]' } },
  { id: 'concept', name: 'Concept', plural: 'Concepts', properties: ['category', 'scale'], headings: [] },
  { id: 'reference', name: 'Reference', plural: 'References', properties: ['kind', 'genre'], headings: [], inserts: { genre: '[]' } }
];
const NOTE_TYPES_VERSION = 2;
const withFrontmatterTypes = (kinds) => [...kinds, ...FRONTMATTER_TYPES.filter((t) => !kinds.some((k) => k.id === t.id))];

const slug = (text) => String(text || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const cleanList = (list) => Array.from(new Set((Array.isArray(list) ? list : []).map((v) => String(v).trim()).filter(Boolean)));

function cleanKinds(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : [])
    .map((k) => {
      const name = String(k?.name || '').trim();
      const id = slug(k?.id || name);
      if (!id || !name || seen.has(id)) return null;
      seen.add(id);
      // `type` now names the note's type, so a property called that (the
      // old Location list had one) becomes `kind`.
      const properties = cleanList(cleanList(k.properties).map((p) => (p.toLowerCase() === TYPE_PROPERTY ? 'kind' : p))).filter((p) => p.toLowerCase() !== CODEX_PROPERTY);
      const kind = { id, name, plural: String(k.plural || '').trim() || `${name}s`, properties, headings: cleanList(k.headings) };
      // Optional per property: `values` (suggested values) and `inserts`
      // (text put after "key: " in a new note).
      const values = {};
      const inserts = {};
      properties.forEach((p) => {
        const v = cleanList(k.values?.[p]);
        if (v.length) values[p] = v;
        if (typeof k.inserts?.[p] === 'string' && k.inserts[p]) inserts[p] = k.inserts[p];
      });
      if (Object.keys(values).length) kind.values = values;
      if (Object.keys(inserts).length) kind.inserts = inserts;
      return kind;
    })
    .filter(Boolean);
}

// The spelling dictionary: words the user added, lower case, sorted.
const cleanWords = (list) => Array.from(new Set((Array.isArray(list) ? list : []).map((w) => String(w).trim().toLowerCase()).filter(Boolean))).sort();

function parseWorkspace(text) {
  let raw = {};
  try {
    raw = JSON.parse(text || '{}') || {};
  } catch {
    raw = {};
  }
  const projects = {};
  Object.entries(raw.projects || {}).forEach(([id, p]) => {
    projects[id] = { icon: String(p?.icon || '').slice(0, 8), description: String(p?.description || '') };
  });
  const byProject = {};
  Object.entries(raw.codex?.byProject || {}).forEach(([id, kinds]) => {
    byProject[id] = cleanKinds(kinds);
  });
  let kinds = Array.isArray(raw.codex?.kinds) ? cleanKinds(raw.codex.kinds) : DEFAULT_CODEX_KINDS;
  // A list saved before note types and Codex kinds became one list gains
  // the former frontmatter types once; `v` records that it has them.
  if (raw.codex?.v !== NOTE_TYPES_VERSION) {
    kinds = withFrontmatterTypes(kinds);
    Object.keys(byProject).forEach((id) => (byProject[id] = withFrontmatterTypes(byProject[id])));
  }
  const timelines = {};
  Object.entries(raw.timelines || {}).forEach(([id, doc]) => {
    if (doc && typeof doc === 'object') timelines[id] = doc;
  });
  return { version: 1, projects, codex: { v: NOTE_TYPES_VERSION, kinds, byProject }, timelines, dictionary: cleanWords(raw.dictionary) };
}

// Two tabs or devices changed the file: `mine` is this tab's workspace,
// `base` what this tab last read or wrote, `theirs` what is saved now.
// Each part (a project's details, the note types, a project's own types,
// a scope's timeline) is taken from `mine` if this tab changed it, else
// from `theirs`. A part both changed keeps this tab's version.
function mergeWorkspaces(base, mine, theirs) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const pick = (b, m, t) => (same(b, m) ? t : m);
  const pickMap = (b = {}, m = {}, t = {}) => {
    const out = {};
    new Set([...Object.keys(m), ...Object.keys(t)]).forEach((id) => {
      const v = pick(b[id], m[id], t[id]);
      if (v !== undefined) out[id] = v;
    });
    return out;
  };
  return {
    version: 1,
    projects: pickMap(base.projects, mine.projects, theirs.projects),
    codex: { v: NOTE_TYPES_VERSION, kinds: pick(base.codex.kinds, mine.codex.kinds, theirs.codex.kinds), byProject: pickMap(base.codex.byProject, mine.codex.byProject, theirs.codex.byProject) },
    timelines: pickMap(base.timelines, mine.timelines, theirs.timelines),
    // Words either side added are kept; a word either side removed is gone.
    dictionary: cleanWords([...(mine.dictionary || []), ...(theirs.dictionary || [])]).filter((w) => !(base.dictionary || []).includes(w) || ((mine.dictionary || []).includes(w) && (theirs.dictionary || []).includes(w)))
  };
}

// The kinds in effect for a scope: a project's own list if it has one.
function codexKindsFor(workspace, scopeId) {
  return workspace.codex.byProject[scopeId] || workspace.codex.kinds;
}

// Splits the vault's folders/files into what the given scope shows.
// Returns { id, name, rootId, folders, files, fileIds, projects, projectsRootId, draftsRootId }.
function buildScope(scopeId, vaultRoot, folders, files) {
  const rootId = vaultRoot?.id;
  const parentOf = (f) => (f.parents && f.parents[0]) || rootId;
  const projectsRoot = folders.find((f) => f.name === PROJECTS_FOLDER_NAME && parentOf(f) === rootId) || null;
  const projects = projectsRoot ? folders.filter((f) => parentOf(f) === projectsRoot.id).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const projectIds = new Set(projects.map((p) => p.id));
  const draftsRoot = folders.find((f) => f.name === DRAFTS_FOLDER_NAME && parentOf(f) === rootId) || null;
  const folderById = new Map(folders.map((f) => [f.id, f]));

  // Owner of a folder id: a project id, DRAFTS_SCOPE for `.drafts`, 'hidden'
  // for `.projects` itself (and loose things in it), or null for General.
  const ownerCache = new Map();
  const ownerOf = (folderId) => {
    if (!folderId || folderId === rootId) return null;
    if (ownerCache.has(folderId)) return ownerCache.get(folderId);
    ownerCache.set(folderId, null); // guards against a parent cycle
    let owner = null;
    if (projectIds.has(folderId)) owner = folderId;
    else if (draftsRoot && folderId === draftsRoot.id) owner = DRAFTS_SCOPE;
    else if (projectsRoot && folderId === projectsRoot.id) owner = 'hidden';
    else {
      const f = folderById.get(folderId);
      owner = f ? ownerOf(parentOf(f)) : null;
    }
    ownerCache.set(folderId, owner);
    return owner;
  };

  const project = projectIds.has(scopeId) ? folderById.get(scopeId) : null;
  // Drafts before its folder exists falls back to General, like a project
  // that is gone.
  const drafts = !project && scopeId === DRAFTS_SCOPE && !!draftsRoot;
  const id = project ? project.id : drafts ? DRAFTS_SCOPE : GENERAL_SCOPE;
  const want = id === GENERAL_SCOPE ? null : id;
  const scopeRootId = project ? project.id : drafts ? draftsRoot.id : rootId;
  const scopedFolders = folders.filter((f) => ownerOf(f.id) === want && f.id !== scopeRootId);
  const scopedFiles = files.filter((f) => ownerOf(parentOf(f)) === want);
  return {
    id,
    name: project ? project.name : drafts ? 'Drafts' : 'General',
    rootId: scopeRootId,
    folders: scopedFolders,
    files: scopedFiles,
    fileIds: new Set(scopedFiles.map((f) => f.id)),
    projects,
    projectsRootId: projectsRoot?.id || null,
    draftsRootId: draftsRoot?.id || null,
    // How many files each project (and General) holds, for the Home cards.
    countFiles: (id) => files.filter((f) => ownerOf(parentOf(f)) === (id === GENERAL_SCOPE ? null : id)).length,
    // The other spaces a selection can be moved to: [{ id, name, icon }].
    otherSpaces: (meta) =>
      [{ id: GENERAL_SCOPE, name: 'General', icon: 'general' }, { id: DRAFTS_SCOPE, name: 'Drafts', icon: 'drafts' }, ...projects.map((p) => ({ id: p.id, name: p.name, icon: meta(p.id).icon }))].filter((s) => s.id !== id)
  };
}

// The id of a page's note type ('' when it has none): its `type:`
// property, or the older `codex:` one. `page` is a pagesIndex row.
function noteTypeId(page) {
  const text = (v) => (v == null ? '' : Array.isArray(v) ? text(v[0]) : typeof v === 'object' ? v.display || v.raw || v.target || '' : String(v));
  return slug(text(page[CODEX_PROPERTY]) || text(page[TYPE_PROPERTY]));
}

// Frontmatter + headings for a new note of the given type.
function codexEntryTemplate(kind, name) {
  const props = kind.properties.map((p) => `${p}: ${kind.inserts?.[p] || ''}`).join('\n');
  const headings = kind.headings.map((h) => `## ${h}\n\n`).join('');
  return `---\n${TYPE_PROPERTY}: ${kind.id}\n${props ? `${props}\n` : ''}---\n# ${name}\n\n${headings}`;
}

export { cleanWords, mergeWorkspaces, PROJECTS_FOLDER_NAME, DRAFTS_FOLDER_NAME, DRAFTS_SCOPE, WORKSPACE_FILE_NAME, GENERAL_SCOPE, CODEX_PROPERTY, TYPE_PROPERTY, CODEX_FOLDER_NAME, noteTypeId, DEFAULT_CODEX_KINDS, slug, cleanKinds, parseWorkspace, codexKindsFor, buildScope, codexEntryTemplate };
