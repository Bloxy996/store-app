import test from 'node:test';
import assert from 'node:assert/strict';
import { likenessLabel, planSort, renameSortCategory, sortItems, sortPositions } from './sparkSorts.js';

const spark = (id, category, text, createdAt = 1) => ({ id, category, text, createdAt, imageFileIds: [], tags: [] });
const a = spark('a', 'Ideas', 'alpha');
const b = spark('b', 'Ideas/Bosses', 'beta', 2);
const other = spark('c', 'Other', 'gamma');
const sort = { id: 's', name: 'S', categories: ['Ideas'], kinds: ['text'], order: {} };

test('a sort takes its categories and subcategories, and only plans when out of date', () => {
  const plan = planSort(sort, 'text', [b, a, other]);
  assert.deepEqual(plan.fresh.map((s) => s.id), ['a', 'b']);
  const done = { ...sort, order: { text: sortItems([a, b], 'text', [0.5]) } };
  assert.equal(planSort(done, 'text', [a, b, other]), null);
  assert.deepEqual(planSort(done, 'text', [a, { ...b, text: 'edited' }]).fresh.map((s) => s.id), ['b']);
  assert.deepEqual(planSort(done, 'text', [a]), { keep: [a], fresh: [] });
});

test('positions carry the likeness above and below', () => {
  const done = { ...sort, order: { text: sortItems([a, b], 'text', [0.5]) } };
  const at = sortPositions(done, 'text');
  assert.equal(likenessLabel(at.get('a')), '↓ 50%');
  assert.equal(likenessLabel(at.get('b')), '↑ 50%');
});

test('renaming a category follows into sorts', () => {
  assert.deepEqual(renameSortCategory([{ ...sort, categories: ['Ideas/Bosses'] }], 'Ideas', 'Notes')[0].categories, ['Notes/Bosses']);
});
