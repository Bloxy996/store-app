import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSparkCategoryTree, buildSparksFromCapture, filterSparkCategoryTree, mergeCategoryOrder, mergeSparks, orphanSparkAttachments, parseSparkFile, reconcileSparks, serializeSparkFile, splitMediaSparks } from './sparkStore.js';

test('partial spark category ordering keeps unrelated entries in place', () => {
  const saved = ['Ideas', 'Research', 'Notes', 'Archive'];
  assert.deepEqual(mergeCategoryOrder(saved, ['Notes', 'Ideas']), ['Notes', 'Research', 'Ideas', 'Archive']);
  assert.deepEqual(mergeCategoryOrder(saved, ['New', 'Ideas', ' /Notes/ ', 'Notes']), ['New', 'Research', 'Ideas', 'Archive', 'Notes']);
  assert.deepEqual(mergeCategoryOrder(saved, ['', '/']), saved);
});


test('bulk media capture can stay grouped or become one spark per file', () => {
  const input = { category: 'pics', textLines: 'caption', imageFileIds: ['img-one', 'img-two'], tags: ['look'] };
  const grouped = buildSparksFromCapture(input);
  assert.equal(grouped.length, 1);
  assert.deepEqual(grouped[0].imageFileIds, ['img-one', 'img-two']);

  const separate = buildSparksFromCapture({ ...input, groupMedia: false });
  assert.equal(separate.length, 2);
  assert.deepEqual(separate.map((s) => s.imageFileIds), [['img-one'], ['img-two']]);
  assert.ok(separate.every((s) => s.text === 'caption' && s.category === 'pics' && s.tags.includes('look')));
});

test('grouped media sparks split in bulk and media sparks combine into one', () => {
  const grouped = {
    id: 'spark-a', sorted: true, createdAt: 1, category: 'pics', linkedFileIds: [], imageFileIds: ['img-one', 'img-two'],
    audioFileIds: [], videoFileIds: [], untriaged: true, tags: [], text: 'caption'
  };
  const other = { ...grouped, id: 'spark-b', imageFileIds: ['img-three'], text: 'other' };
  const split = splitMediaSparks([grouped, other], ['spark-a', 'spark-b']);
  assert.equal(split.split, 1);
  assert.equal(split.sparks.length, 3);
  assert.equal(split.sparks[0].id, 'spark-a');
  assert.deepEqual(split.sparks.map((s) => !!s.sorted), [false, false, true]);
  assert.deepEqual(split.sparks.map((s) => s.imageFileIds), [['img-one'], ['img-two'], ['img-three']]);

  const combined = mergeSparks(split.sparks, split.sparks.map((s) => s.id));
  assert.equal(combined.length, 1);
  assert.deepEqual(combined[0].imageFileIds, ['img-one', 'img-two', 'img-three']);
});


test('split audio and video sparks keep their media through the spark file format', () => {
  const audio = { id: 'a', createdAt: 1, category: 'sound', linkedFileIds: [], imageFileIds: [], audioFileIds: ['clip-one', 'clip-two'], videoFileIds: [], tags: [], text: 'two clips' };
  const video = { ...audio, id: 'v', audioFileIds: [], videoFileIds: ['video-one', 'video-two'], text: 'two videos' };
  const split = splitMediaSparks([audio, video], ['a', 'v']).sparks;
  const roundTrip = parseSparkFile(serializeSparkFile(split));
  assert.deepEqual(roundTrip.map((s) => s.audioFileIds), [['clip-one'], ['clip-two'], [], []]);
  assert.deepEqual(roundTrip.map((s) => s.videoFileIds), [[], [], ['video-one'], ['video-two']]);
});


test('category search keeps matches with the ancestors that nest them', () => {
  const tree = buildSparkCategoryTree([
    { category: 'ideas/games/rules' },
    { category: 'ideas/apps' },
    { category: 'reference' }
  ]);
  assert.deepEqual(filterSparkCategoryTree(tree, 'rules').map((r) => r.path), ['ideas', 'ideas/games', 'ideas/games/rules']);
  assert.deepEqual(filterSparkCategoryTree(tree, 'IDEAS/AP').map((r) => r.path), ['ideas', 'ideas/apps']);
  assert.deepEqual(filterSparkCategoryTree(tree, ''), tree);
});

test('only old unreferenced spark attachments are storage-cleanup candidates', () => {
  const now = Date.parse('2026-01-10T00:00:00Z');
  const old = '2026-01-01T00:00:00Z';
  const recent = '2026-01-09T23:00:00Z';
  const files = [
    { id: 'orphan-old', modifiedTime: old },
    { id: 'used-old', modifiedTime: old },
    { id: 'orphan-new', modifiedTime: recent },
    { id: 'unknown-time', modifiedTime: '' }
  ];
  const sparks = [{ imageFileIds: ['used-old'], audioFileIds: [], videoFileIds: [] }];
  assert.deepEqual(orphanSparkAttachments(files, sparks, now, 5 * 24 * 60 * 60 * 1000).map((f) => f.id), ['orphan-old']);
});

test('a queued whole-list save preserves concurrent additions and its own deletion', () => {
  const a = { id: 'a', createdAt: 1, category: 'x', text: 'old', linkedFileIds: [], tags: [] };
  const b = { id: 'b', createdAt: 2, category: 'x', text: 'delete', linkedFileIds: [], tags: [] };
  const c = { id: 'c', createdAt: 3, category: 'x', text: 'new meanwhile', linkedFileIds: [], tags: [] };
  const edited = { ...a, text: 'edited' };
  const merged = reconcileSparks([a, b], [edited], [a, b, c]);
  assert.deepEqual(merged.map((s) => [s.id, s.text]), [['a', 'edited'], ['c', 'new meanwhile']]);
});
