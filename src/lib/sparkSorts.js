// Spark "sorts": named similarity orderings of the sparks in some categories
// (subcategories included), kept in `.store/spark-sorts.json`. Pure data
// rules; hooks/useSparkSorts.js runs the models and saves.
//
// A sort is { id, name, categories: [path], kinds: [kind], order: { kind: items } }.
// Each kind is ordered on its own (their models' vectors don't compare).
// An item is [sparkId, signature of what was compared, likeness to the next
// item (0..1, or -1 for the last)].
import { isAudioSpark, isImageSpark, isTextSpark, isVideoSpark, mediaIds } from './sparkStore.js';

const SPARK_SORTS_FILE_NAME = 'spark-sorts.json';
const SORT_KINDS = ['text', 'image', 'audio', 'video'];
const NEAR_TITLE = 'Likeness to the sparks above and below in this sort';
const IS_KIND = { text: (s) => isTextSpark(s) && !!s.text, image: isImageSpark, audio: isAudioSpark, video: isVideoSpark };

function parseSorts(raw) {
  const list = raw ? JSON.parse(raw) : [];
  if (!Array.isArray(list)) throw new Error(`${SPARK_SORTS_FILE_NAME} is not a list`);
  return list.filter((s) => s?.id && Array.isArray(s.categories) && Array.isArray(s.kinds)).map((s) => ({ ...s, name: String(s.name || 'Sort'), order: s.order || {} }));
}

const inSort = (sort, spark) => sort.categories.some((c) => spark.category === c || spark.category.startsWith(`${c}/`));

const sortMembers = (sort, sparks, kind) => sparks.filter((s) => inSort(sort, s) && IS_KIND[kind](s));

// Changes when the thing compared changes: the text, or the files.
function signature(spark, kind) {
  const text = kind === 'text' ? spark.text : mediaIds(kind, spark).join();
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

// What one kind of a sort needs: null when its saved order is current, else
// `keep` (in their saved order) and `fresh` (new or changed, oldest first).
function planSort(sort, kind, sparks) {
  const members = new Map(sortMembers(sort, sparks, kind).map((s) => [s.id, s]));
  const saved = sort.order[kind] || [];
  const keep = saved.filter(([id, sig]) => members.has(id) && signature(members.get(id), kind) === sig).map(([id]) => members.get(id));
  if (keep.length === saved.length && keep.length === members.size) return null;
  const kept = new Set(keep.map((s) => s.id));
  const fresh = [...members.values()].filter((s) => !kept.has(s.id)).sort((a, b) => a.createdAt - b.createdAt);
  return { keep, fresh };
}

const sortItems = (ordered, kind, scores) => ordered.map((s, i) => [s.id, signature(s, kind), i < ordered.length - 1 ? Math.round(scores[i] * 100) / 100 : -1]);

// Spark id -> { at, before, after } for one kind of a sort. A likeness is
// left out (undefined) when unknown.
function sortPositions(sort, kind) {
  const items = sort.order[kind] || [];
  const known = (v) => (v >= 0 ? v : undefined);
  return new Map(items.map(([id, , next], at) => [id, { at, before: known(items[at - 1]?.[2]), after: known(next) }]));
}

const likenessLabel = ({ before, after } = {}) => [before !== undefined && `↑ ${Math.round(before * 100)}%`, after !== undefined && `↓ ${Math.round(after * 100)}%`].filter(Boolean).join('  ');

// A category renamed or moved takes its place in every sort with it.
function renameSortCategory(sorts, from, to) {
  const move = (c) => (c === from || c.startsWith(`${from}/`) ? to + c.slice(from.length) : c);
  return sorts.map((s) => ({ ...s, categories: [...new Set(s.categories.map(move))] }));
}

export { NEAR_TITLE, SPARK_SORTS_FILE_NAME, SORT_KINDS, parseSorts, sortMembers, planSort, sortItems, sortPositions, likenessLabel, renameSortCategory, inSort };
