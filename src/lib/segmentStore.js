import { parsePattern } from '../features/song/songState.js';

const SEGMENTS_FILE_NAME = 'segments.json';
const isSegmentsFile = (name) => name === SEGMENTS_FILE_NAME || name === `${SEGMENTS_FILE_NAME}.md`;

function findSegmentsFile(internalFiles) {
  return internalFiles.filter((file) => isSegmentsFile(file.name))
    .sort((a, b) => (b.modifiedTime || '').localeCompare(a.modifiedTime || '') || a.id.localeCompare(b.id))[0];
}

function parseSegment(raw) {
  const pattern = parsePattern(raw);
  if (!pattern?.id) return null;
  const tags = new Map();
  for (const value of Array.isArray(raw.tags) ? raw.tags : []) {
    if (typeof value !== 'string') continue;
    const tag = value.trim();
    if (tag && !tags.has(tag.toLowerCase())) tags.set(tag.toLowerCase(), tag);
  }
  return {
    ...pattern,
    name: pattern.name.trim() || 'Untitled segment',
    tags: [...tags.values()],
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : ''
  };
}

function parseSegments(text) {
  const raw = JSON.parse(text || '[]');
  if (!Array.isArray(raw)) throw new Error('Invalid segment library');
  const byId = new Map();
  for (const item of raw) {
    const segment = parseSegment(item);
    if (segment) byId.set(segment.id, segment);
  }
  return [...byId.values()];
}

function saveSegment(segments, changes, now = new Date().toISOString()) {
  const old = segments.find((segment) => segment.id === changes.id);
  const segment = parseSegment({ ...old, ...changes, createdAt: old?.createdAt || now, updatedAt: now });
  if (!segment) throw new Error('Invalid segment');
  return old ? segments.map((item) => item.id === segment.id ? segment : item) : [...segments, segment];
}

function segmentChanges(base, draft) {
  const changes = { id: base.id };
  for (const key of ['name', 'bars', 'notes', 'tags', 'synth', 'automation']) {
    if (JSON.stringify(base[key]) !== JSON.stringify(draft[key])) changes[key] = draft[key];
  }
  return changes;
}

const deleteSegment = (segments, id) => segments.filter((segment) => segment.id !== id);

export { SEGMENTS_FILE_NAME, findSegmentsFile, isSegmentsFile, parseSegment, parseSegments, saveSegment, segmentChanges, deleteSegment };
