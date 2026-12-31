import test from 'node:test';
import assert from 'node:assert/strict';

import { buildSparkImportPreviewTree, importDirectCounts, relevantStoreCategoryPaths, renameImportCategory, deleteImportCategory } from './sparkImportTree.js';

test('import preview counts text and grouped or captioned image sparks through ancestors', () => {
  const sections = [
    { category: 'ideas/games', on: true, lines: ['one', 'two'], images: [{ caption: 'cover' }, { caption: '' }, { caption: '' }] },
    { category: 'ideas/games/rules', on: true, lines: ['rule'], images: [] },
    { category: 'off', on: false, lines: ['hidden'], images: [] }
  ];
  const rows = buildSparkImportPreviewTree(sections, [], { withImages: true });
  const games = rows.find((r) => r.path === 'ideas/games');
  assert.equal(games.importCounts.text, 3);
  assert.equal(games.importCounts.image, 2); // one captioned plus one group of uncaptioned
  assert.equal(games.importCounts.total, 5);
  assert.equal(rows.find((r) => r.path === 'ideas').importCounts.total, 5);
  assert.equal(rows.find((r) => r.path === 'off').enabled, false);
});

test('import preview shows relevant store siblings and their children with type counts', () => {
  const existing = [
    { category: 'ideas/apps', text: 'app' },
    { category: 'ideas/apps/mobile', text: '', imageFileIds: ['img'] },
    { category: 'elsewhere', text: 'far' }
  ];
  const rows = buildSparkImportPreviewTree([{ category: 'ideas/games', on: true, lines: ['new'], images: [] }], existing);
  assert(rows.some((r) => r.path === 'ideas/apps' && r.existing && r.storeCounts.text === 1 && r.storeCounts.image === 1));
  assert(rows.some((r) => r.path === 'ideas/apps/mobile' && r.existing));
  assert(rows.some((r) => r.path === 'elsewhere' && r.existing));
});

test('known lines are skipped once across the whole import', () => {
  const sections = [
    { category: 'a', on: true, lines: ['same', 'new'], images: [] },
    { category: 'b', on: true, lines: ['same'], images: [] }
  ];
  const counts = importDirectCounts(sections, { known: new Set(['already']), skipKnown: true });
  assert.equal(counts.get('a').text, 2);
  assert.equal(counts.get('b').text, 0);
});

test('import categories rename, move and delete with their children', () => {
  const sections = [
    { category: 'ideas/games', lines: [] },
    { category: 'ideas/games/rules', lines: [] },
    { category: 'other', lines: [] }
  ];
  assert.deepEqual(renameImportCategory(sections, 'ideas/games', 'fun/games').map((s) => s.category), ['fun/games', 'fun/games/rules', 'other']);
  assert.deepEqual(deleteImportCategory(sections, 'ideas').map((s) => s.category), ['other']);
});

test('store context keeps ancestors, siblings and sibling children only', () => {
  assert.deepEqual(
    relevantStoreCategoryPaths(['a/x', 'a/x/child', 'a/y', 'z'], ['a/new']).sort(),
    ['a/x', 'a/x/child', 'a/y', 'z']
  );
});
