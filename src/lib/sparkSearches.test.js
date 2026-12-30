import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeSearchItems, parseSearches, planSearch, renameSearchCategory, sameDefinition, searchItems, searchPositions } from './sparkSearches.js';

const spark = (id, category, text, createdAt = 1) => ({ id, category, text, createdAt, imageFileIds: [], tags: [] });
const a = spark('a', 'Ideas', 'alpha');
const b = spark('b', 'Ideas/Bosses', 'beta', 2);
const other = spark('c', 'Other', 'gamma');
const search = { id: 's', name: 'S', query: 'monster ideas', categories: ['Ideas'], kinds: ['text'], results: {} };

test('a saved search covers its categories and reruns when membership or text changes', () => {
  assert.deepEqual(planSearch(search, 'text', [b, a, other]).fresh.map((s) => s.id), ['a', 'b']);
  const done = { ...search, results: { text: searchItems([a, b], 'text', [0.8, 0.3]) } };
  assert.equal(planSearch(done, 'text', [a, b, other]), null);
  assert.deepEqual(planSearch(done, 'text', [a, { ...b, text: 'edited' }]).fresh.map((s) => s.id), ['b']);
  assert.deepEqual(planSearch(done, 'text', [a]).fresh, []);
});

test('fresh scores merge with kept scores into result order', () => {
  const done = { ...search, results: { text: searchItems([a, b], 'text', [0.8, 0.3]) } };
  const edited = { ...b, text: 'edited' };
  const plan = planSearch(done, 'text', [a, edited]);
  assert.deepEqual(plan.fresh.map((s) => s.id), ['b']);
  const merged = mergeSearchItems(plan, 'text', searchItems([edited], 'text', [0.9]));
  assert.deepEqual(merged.map(([id, , score]) => [id, score]), [['b', 0.9], ['a', 0.8]]);
  assert.deepEqual(mergeSearchItems(plan, 'text', searchItems([edited], 'text', [0.9]), new Set(['b'])).map(([id]) => id), ['a']);
});

test('positions carry result order and score', () => {
  const done = { ...search, results: { text: searchItems([a, b], 'text', [0.8, 0.3]) } };
  const at = searchPositions(done, 'text');
  assert.deepEqual(at.get('a'), { at: 0, score: 0.8 });
  assert.deepEqual(at.get('b'), { at: 1, score: 0.3 });
});

test('renaming a category follows into saved searches', () => {
  assert.deepEqual(renameSearchCategory([{ ...search, categories: ['Ideas/Bosses'] }], 'Ideas', 'Notes')[0].categories, ['Notes/Bosses']);
});

test('definition changes reset saved results', () => {
  assert.equal(sameDefinition(search, { ...search }), true);
  assert.equal(sameDefinition(search, { ...search, query: 'other' }), false);
  assert.equal(sameDefinition(search, { ...search, categories: ['Other'] }), false);
});

test('the synced file keeps valid searches and drops malformed rows', () => {
  const rows = parseSearches(JSON.stringify([search, null, { id: 'bad' }]));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].query, search.query);
  assert.deepEqual(rows[0].results, {});
});
