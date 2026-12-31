import { isAudioSpark, isImageSpark, isVideoSpark, sanitizeSparkField } from './sparkStore.js';

// Tree data for the Word importer's category preview. Import counts are
// spark counts (a section's uncaptioned pictures share one spark), while the
// existing-store counts use the same kind rules as the Sparks list.
const TYPES = ['text', 'image', 'audio', 'video'];
const emptyCounts = () => ({ text: 0, image: 0, audio: 0, video: 0, total: 0 });

const cleanPath = (path) => sanitizeSparkField(path).split('/').map((p) => p.trim()).filter(Boolean).join('/');
const joinCategory = (prefix, category) => [prefix, category].map(cleanPath).filter(Boolean).join('/');
const underCategory = (category, path) => category === path || category.startsWith(`${path}/`);

function addCounts(target, counts) {
  TYPES.forEach((type) => {
    target[type] += counts[type] || 0;
  });
  target.total = TYPES.reduce((n, type) => n + target[type], 0);
}

function addToAncestors(map, path, counts) {
  const parts = path.split('/').filter(Boolean);
  let at = '';
  parts.forEach((part) => {
    at = at ? `${at}/${part}` : part;
    if (!map.has(at)) map.set(at, emptyCounts());
    addCounts(map.get(at), counts);
  });
}

function importDirectCounts(sections, { prefix = '', skipKnown = true, known = new Set(), withImages = true } = {}) {
  const direct = new Map();
  const seen = new Set();
  sections.filter((s) => s.on !== false).forEach((s) => {
    const path = joinCategory(prefix, s.category);
    if (!path) return;
    const counts = emptyCounts();
    (s.lines || []).forEach((line) => {
      const text = sanitizeSparkField(line);
      const key = text.toLowerCase();
      if (!text || (skipKnown && (known.has(key) || seen.has(key)))) return;
      seen.add(key);
      counts.text += 1;
    });
    if (withImages) {
      const images = s.images || [];
      counts.image += images.filter((img) => sanitizeSparkField(img.caption || '')).length;
      if (images.some((img) => !sanitizeSparkField(img.caption || ''))) counts.image += 1;
    }
    if (!direct.has(path)) direct.set(path, emptyCounts());
    addCounts(direct.get(path), counts);
  });
  return direct;
}

function storeDirectCounts(sparks) {
  const direct = new Map();
  sparks.forEach((s) => {
    const path = cleanPath(s.category || '');
    if (!path) return;
    if (!direct.has(path)) direct.set(path, emptyCounts());
    const counts = direct.get(path);
    const type = isImageSpark(s) ? 'image' : isAudioSpark(s) ? 'audio' : isVideoSpark(s) ? 'video' : 'text';
    counts[type] += 1;
    counts.total += 1;
  });
  return direct;
}

function pathsByParent(paths) {
  const childrenOf = new Map();
  paths.forEach((path) => {
    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    if (!childrenOf.has(parent)) childrenOf.set(parent, []);
    childrenOf.get(parent).push(path);
  });
  childrenOf.forEach((children) => children.sort((a, b) => a.localeCompare(b)));
  return childrenOf;
}

// The store context worth showing next to an import: the import's ancestors,
// the categories beside each of them, and those categories' children.
function relevantStoreCategoryPaths(existingPaths, importPaths) {
  const existing = new Set(existingPaths);
  const childrenOf = pathsByParent(existingPaths);
  const keep = new Set();
  const addSubtree = (path) => {
    if (!existing.has(path) || keep.has(path)) return;
    keep.add(path);
    (childrenOf.get(path) || []).forEach(addSubtree);
  };
  importPaths.forEach((importPath) => {
    let at = '';
    importPath.split('/').filter(Boolean).forEach((part) => {
      const parent = at;
      at = at ? `${at}/${part}` : part;
      keep.add(at);
      (childrenOf.get(parent) || []).forEach((sibling) => addSubtree(sibling));
      addSubtree(at);
    });
  });
  return Array.from(keep).filter((path) => existing.has(path));
}

function buildSparkImportPreviewTree(sections, sparks, options = {}) {
  const effective = (s) => joinCategory(options.prefix || '', s.category);
  const importPaths = sections.map(effective).filter(Boolean);
  const storeDirect = storeDirectCounts(sparks);
  const existingPaths = relevantStoreCategoryPaths(Array.from(storeDirect.keys()), importPaths);
  const importAggregate = new Map();
  importDirectCounts(sections, options).forEach((counts, path) => addToAncestors(importAggregate, path, counts));
  const storeAggregate = new Map();
  existingPaths.forEach((path) => {
    if (storeDirect.has(path)) addToAncestors(storeAggregate, path, storeDirect.get(path));
  });

  const allPaths = new Set([...existingPaths]);
  importPaths.forEach((path) => {
    let at = '';
    path.split('/').filter(Boolean).forEach((part) => {
      at = at ? `${at}/${part}` : part;
      allPaths.add(at);
    });
  });
  // Aggregating an existing child can create ancestor entries outside the
  // relevant set; keep only paths deliberately included above.
  const childrenOf = pathsByParent(Array.from(allPaths));
  const rows = [];
  const walk = (parent, depth) => {
    (childrenOf.get(parent) || []).forEach((path) => {
      const here = sections.filter((s) => underCategory(effective(s), path));
      rows.push({
        path,
        name: path.slice(path.lastIndexOf('/') + 1),
        depth,
        importing: here.length > 0,
        enabled: here.some((s) => s.on !== false),
        existing: existingPaths.includes(path),
        importCounts: importAggregate.get(path) || emptyCounts(),
        storeCounts: storeAggregate.get(path) || emptyCounts(),
        hasChildren: !!(childrenOf.get(path) || []).length
      });
      walk(path, depth + 1);
    });
  };
  walk('', 0);
  return rows;
}

function renameImportCategory(sections, from, to) {
  const cleanFrom = cleanPath(from);
  const cleanTo = cleanPath(to);
  if (!cleanFrom || !cleanTo || cleanFrom === cleanTo || underCategory(cleanTo, cleanFrom)) return sections;
  return sections.map((s) => {
    const category = cleanPath(s.category);
    return underCategory(category, cleanFrom) ? { ...s, category: `${cleanTo}${category.slice(cleanFrom.length)}` } : s;
  });
}

function deleteImportCategory(sections, path) {
  const clean = cleanPath(path);
  return sections.filter((s) => !underCategory(cleanPath(s.category), clean));
}

export { emptyCounts, joinCategory, underCategory, importDirectCounts, buildSparkImportPreviewTree, relevantStoreCategoryPaths, renameImportCategory, deleteImportCategory, cleanPath };
