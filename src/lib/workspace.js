// ---------------------------------------------------------------------------
// Workspace model: the General space plus game projects.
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
//     codex: { kinds: [kind], byProject: { [projectFolderId]: [kind] } } }
//   kind = { id, name, plural, properties: [key], headings: [title] }
// ---------------------------------------------------------------------------
const PROJECTS_FOLDER_NAME = '.projects';
const WORKSPACE_FILE_NAME = 'workspace.json';
const GENERAL_SCOPE = 'general';
const CODEX_PROPERTY = 'codex'; // frontmatter key that marks a note as a Codex entry
const CODEX_FOLDER_NAME = 'Codex';

const DEFAULT_CODEX_KINDS = [
  { id: 'character', name: 'Character', plural: 'Characters', properties: ['role', 'species', 'affiliation', 'status'], headings: ['Appearance', 'Personality', 'Background', 'Abilities', 'Relationships'] },
  { id: 'location', name: 'Location', plural: 'Locations', properties: ['region', 'type', 'ruler'], headings: ['Description', 'History', 'Points of interest', 'Inhabitants'] },
  { id: 'faction', name: 'Faction', plural: 'Factions', properties: ['leader', 'base', 'alignment'], headings: ['Goals', 'History', 'Members', 'Relations'] },
  { id: 'creature', name: 'Creature', plural: 'Creatures', properties: ['habitat', 'threat', 'drops'], headings: ['Description', 'Behavior', 'Abilities'] },
  { id: 'item', name: 'Item', plural: 'Items', properties: ['type', 'rarity', 'owner'], headings: ['Description', 'Effects', 'How to get it'] },
  { id: 'quest', name: 'Quest', plural: 'Quests', properties: ['giver', 'location', 'reward', 'status'], headings: ['Summary', 'Steps', 'Outcomes'] },
  { id: 'ability', name: 'Ability', plural: 'Abilities', properties: ['type', 'cost', 'cooldown'], headings: ['Effect', 'Scaling', 'Notes'] },
  { id: 'lore', name: 'Lore', plural: 'Lore', properties: ['era', 'source'], headings: ['Summary', 'Details'] }
];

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
      return { id, name, plural: String(k.plural || '').trim() || `${name}s`, properties: cleanList(k.properties).filter((p) => p.toLowerCase() !== CODEX_PROPERTY), headings: cleanList(k.headings) };
    })
    .filter(Boolean);
}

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
  return { version: 1, projects, codex: { kinds: Array.isArray(raw.codex?.kinds) ? cleanKinds(raw.codex.kinds) : DEFAULT_CODEX_KINDS, byProject } };
}

// The kinds in effect for a scope: a project's own list if it has one.
function codexKindsFor(workspace, scopeId) {
  return workspace.codex.byProject[scopeId] || workspace.codex.kinds;
}

// Splits the vault's folders/files into what the given scope shows.
// Returns { id, name, rootId, folders, files, fileIds, projects, projectsRootId }.
function buildScope(scopeId, vaultRoot, folders, files) {
  const rootId = vaultRoot?.id;
  const parentOf = (f) => (f.parents && f.parents[0]) || rootId;
  const projectsRoot = folders.find((f) => f.name === PROJECTS_FOLDER_NAME && parentOf(f) === rootId) || null;
  const projects = projectsRoot ? folders.filter((f) => parentOf(f) === projectsRoot.id).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const projectIds = new Set(projects.map((p) => p.id));
  const folderById = new Map(folders.map((f) => [f.id, f]));

  // Owner of a folder id: a project id, 'hidden' for `.projects` itself
  // (and loose things in it), or null for the General space.
  const ownerCache = new Map();
  const ownerOf = (folderId) => {
    if (!folderId || folderId === rootId) return null;
    if (ownerCache.has(folderId)) return ownerCache.get(folderId);
    ownerCache.set(folderId, null); // guards against a parent cycle
    let owner = null;
    if (projectIds.has(folderId)) owner = folderId;
    else if (projectsRoot && folderId === projectsRoot.id) owner = 'hidden';
    else {
      const f = folderById.get(folderId);
      owner = f ? ownerOf(parentOf(f)) : null;
    }
    ownerCache.set(folderId, owner);
    return owner;
  };

  const project = projectIds.has(scopeId) ? folderById.get(scopeId) : null;
  const want = project ? project.id : null;
  const scopedFolders = folders.filter((f) => ownerOf(f.id) === want && f.id !== want);
  const scopedFiles = files.filter((f) => ownerOf(parentOf(f)) === want);
  return {
    id: project ? project.id : GENERAL_SCOPE,
    name: project ? project.name : 'General',
    rootId: project ? project.id : rootId,
    folders: scopedFolders,
    files: scopedFiles,
    fileIds: new Set(scopedFiles.map((f) => f.id)),
    projects,
    projectsRootId: projectsRoot?.id || null,
    // How many files each project (and General) holds, for the Home cards.
    countFiles: (id) => files.filter((f) => ownerOf(parentOf(f)) === (id === GENERAL_SCOPE ? null : id)).length
  };
}

// Frontmatter + headings for a new Codex entry of the given kind.
function codexEntryTemplate(kind, name) {
  const props = kind.properties.map((p) => `${p}: `).join('\n');
  const headings = kind.headings.map((h) => `## ${h}\n\n`).join('');
  return `---\n${CODEX_PROPERTY}: ${kind.id}\n${props ? `${props}\n` : ''}---\n# ${name}\n\n${headings}`;
}

export { PROJECTS_FOLDER_NAME, WORKSPACE_FILE_NAME, GENERAL_SCOPE, CODEX_PROPERTY, CODEX_FOLDER_NAME, DEFAULT_CODEX_KINDS, slug, cleanKinds, parseWorkspace, codexKindsFor, buildScope, codexEntryTemplate };
