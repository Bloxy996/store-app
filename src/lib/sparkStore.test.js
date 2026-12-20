import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeCategoryOrder } from './sparkStore.js';

test('partial spark category ordering keeps unrelated entries in place', () => {
  const saved = ['Ideas', 'Research', 'Notes', 'Archive'];
  assert.deepEqual(mergeCategoryOrder(saved, ['Notes', 'Ideas']), ['Notes', 'Research', 'Ideas', 'Archive']);
  assert.deepEqual(mergeCategoryOrder(saved, ['New', 'Ideas', ' /Notes/ ', 'Notes']), ['New', 'Research', 'Ideas', 'Archive', 'Notes']);
  assert.deepEqual(mergeCategoryOrder(saved, ['', '/']), saved);
});
