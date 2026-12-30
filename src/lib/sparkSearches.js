// Spark "searches": named semantic searches of the sparks in some categories
// (subcategories included), kept in `.store/spark-searches.json`. Pure data
// rules; hooks/useSparkSearches.js runs the models and saves.
//
// A search is { id, name, query, categories: [path], kinds: [kind],
// results: { kind: items } }. Each kind is searched on its own. An item is
// [sparkId, signature of what was compared, score], best match first.
import { isAudioSpark, isImageSpark, isTextSpark, isVideoSpark, mediaIds } from './sparkStore.js';

const SPARK_SEARCHES_FILE_NAME = 'spark-searches.json';
const SEARCH_KINDS = ['text', 'image', 'audio', 'video'];
const IS_KIND = { text: (s) => isTextSpark(s) && !!s.text, image: isImageSpark, audio: isAudioSpark, video: isVideoSpark };

function parseSearches(raw) {
  const list = raw ? JSON.parse(raw) : [];
  if (!Array.isArray(list)) throw new Error(`${SPARK_SEARCHES_FILE_NAME} is not a list`);
  return list
    .filter((s) => s?.id && s.query && Array.isArray(s.categories) && Array.isArray(s.kinds))
    .map((s) => ({ ...s, name: String(s.name || 'Search'), query: String(s.query), results: s.results || {} }));
}

const inSearch = (search, spark) => search.categories.some((c) => spark.category === c || spark.category.startsWith(`${c}/`));
const searchMembers = (search, sparks, kind) => sparks.filter((s) => inSearch(search, s) && IS_KIND[kind](s)).sort((a, b) => a.createdAt - b.createdAt);

// Same signature rule as spark sorts: the compared thing is the text, or the files.
function signature(spark, kind) {
  const text = kind === 'text' ? spark.text : mediaIds(kind, spark).join();
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

// Null when the saved result list exactly covers the current members with
// current signatures. Otherwise returns the whole membership plus only the
// members needing a score: a score is a property of one spark and the saved
// phrase, so an unchanged spark needn't be embedded again when another is
// added or edited.
function planSearch(search, kind, sparks) {
  const members = searchMembers(search, sparks, kind);
  const saved = search.results[kind] || [];
  const byId = new Map(members.map((s) => [s.id, s]));
  const kept = new Map();
  saved.forEach(([id, sig, score]) => {
    if (byId.has(id) && signature(byId.get(id), kind) === sig) kept.set(id, score);
  });
  const fresh = members.filter((s) => !kept.has(s.id));
  const current = saved.length === members.length && !fresh.length;
  return current ? null : { members, fresh, kept };
}

const searchItems = (ordered, kind, scores) => ordered.map((s, i) => [s.id, signature(s, kind), Math.round((scores[i] || 0) * 1000) / 1000]);

// Combine unchanged scores with freshly ranked items into the saved result
// list, best match first. `plan` is planSearch's non-null return.
function mergeSearchItems(plan, kind, freshItems, omit = new Set()) {
  const scores = new Map(freshItems.map(([id, , score]) => [id, score]));
  const withScores = plan.members.filter((s) => !omit.has(s.id)).map((s) => [s, scores.has(s.id) ? scores.get(s.id) : plan.kept.get(s.id) || 0]);
  withScores.sort((a, b) => b[1] - a[1] || b[0].createdAt - a[0].createdAt);
  return withScores.map(([s, score]) => [s.id, signature(s, kind), Math.round(score * 1000) / 1000]);
}

// Spark id -> { at, score } for one kind of a search.
function searchPositions(search, kind) {
  return new Map((search.results[kind] || []).map(([id, , score], at) => [id, { at, score }]));
}

// A category renamed or moved takes its place in every search with it.
function renameSearchCategory(searches, from, to) {
  const move = (c) => (c === from || c.startsWith(`${from}/`) ? to + c.slice(from.length) : c);
  return searches.map((s) => ({ ...s, categories: [...new Set(s.categories.map(move))] }));
}

const sameDefinition = (a, b) => a.query === b.query && JSON.stringify(a.categories) === JSON.stringify(b.categories) && JSON.stringify(a.kinds) === JSON.stringify(b.kinds);

export { SPARK_SEARCHES_FILE_NAME, SEARCH_KINDS, parseSearches, searchMembers, planSearch, mergeSearchItems, searchItems, searchPositions, renameSearchCategory, inSearch, sameDefinition };
