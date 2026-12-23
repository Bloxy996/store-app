import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSparksFromCapture, mergeCategoryOrder, mergeSparks, parseSparkFile, serializeSparkFile, splitMediaSparks } from './sparkStore.js';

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
