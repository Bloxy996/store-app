import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteSegment, findSegmentsFile, isSegmentsFile, parseSegments, saveSegment, segmentChanges } from './segmentStore.js';
import { cosineSimilarity, segmentSound, sortSegments, sortSegmentsBySimilarTo, sortSegmentsBySound } from './segmentSound.js';
import { splitInternalVaultData } from './sparkStore.js';

const piano = { id: 'p', name: 'Amber keys', instrument: 'piano', bars: 1, notes: [{ step: 0, len: 4, pitch: 60, vel: 0.8 }] };

test('recognizes both Drive and Apps Script segment library names', () => {
  assert.equal(isSegmentsFile('segments.json'), true);
  assert.equal(isSegmentsFile('segments.json.md'), true);
  assert.equal(isSegmentsFile('other-segments.json.md'), false);
});

test('finds an existing library even when Sparks chooses a different .store folder', () => {
  const folders = [{ id: 'first', name: '.store' }, { id: 'sparks', name: '.store' }];
  const library = { id: 'lib', name: 'segments.json.md', parents: ['first'], modifiedTime: '2026-01-02' };
  const files = [library, { id: 'spark', name: 'spark.txt', parents: ['sparks'] },
    { id: 'old', name: 'segments.json', parents: ['sparks'], modifiedTime: '2026-01-01' },
    { id: 'public', name: 'segments.json', parents: ['vault'], modifiedTime: '2026-01-03' }];
  const split = splitInternalVaultData(folders, files);
  assert.equal(split.internalFolder.id, 'sparks');
  assert.equal(findSegmentsFile(split.internalFiles), library);
  assert.equal(findSegmentsFile([]), undefined);
});

test('saves, edits and deletes validated reusable segments with custom tags', () => {
  const created = saveSegment([], { ...piano, tags: [' Night ', 'night', 'Verse 2', '', 2] }, '2026-01-01');
  assert.deepEqual(created[0].tags, ['Night', 'Verse 2']);
  const updated = saveSegment(created, { id: 'p', name: 'New name', notes: [{ step: 20, pitch: 60, len: 99 }] }, '2026-01-02');
  assert.deepEqual(updated[0].notes, [{ step: 15, len: 1, pitch: 60, vel: 0.8 }]);
  assert.equal(updated[0].createdAt, '2026-01-01');
  assert.equal(updated[0].updatedAt, '2026-01-02');
  assert.deepEqual(parseSegments(JSON.stringify(updated)), updated);
  assert.deepEqual(deleteSegment(updated, 'p'), []);
  assert.deepEqual(parseSegments(''), []);
  assert.deepEqual(parseSegments('[null,{"instrument":"unknown"}]'), []);
  assert.throws(() => parseSegments('{}'), /Invalid segment library/);
  assert.throws(() => saveSegment([], { id: 'x', instrument: 'unknown' }), /Invalid segment/);
});

test('applying only edited fields preserves unrelated changes to the saved segment', () => {
  const [base] = saveSegment([], { ...piano, tags: ['old'] });
  const latest = saveSegment([base], { id: base.id, tags: ['new'] });
  const changes = segmentChanges(base, { ...base, name: 'Renamed' });
  assert.deepEqual(changes, { id: base.id, name: 'Renamed' });
  assert.deepEqual(segmentChanges(base, JSON.parse(JSON.stringify(base))), { id: base.id });
  const [saved] = saveSegment(latest, changes);
  assert.equal(saved.name, 'Renamed');
  assert.deepEqual(saved.tags, ['new']);
  assert.throws(() => saveSegment([], changes), /Invalid segment/);
});

test('sorts by musical similarity, brightness and density without changing input order', () => {
  const bright = { ...piano, id: 'q', name: 'Bright', notes: [{ ...piano.notes[0], pitch: 80 }] };
  const drums = { ...piano, id: 'd', name: 'Z drums', instrument: 'drums', notes: Array.from({ length: 16 }, (_, step) => ({ step, vel: 1, len: 1, pitch: 'kick' })) };
  const list = [drums, piano, bright];
  assert.equal(segmentSound(piano).brightness, 60 / 127);
  assert.equal(cosineSimilarity(segmentSound(piano).vector, segmentSound(piano).vector), 1);
  assert.deepEqual(sortSegmentsBySound(list).map((s) => s.id), ['p', 'q', 'd']);
  assert.deepEqual(sortSegmentsBySimilarTo(list, bright).map((s) => s.id), ['q', 'p', 'd']);
  assert.equal(sortSegments(list, 'brightness')[0].id, 'q');
  assert.equal(sortSegments(list, 'energy')[0].id, 'd');
  assert.equal(segmentSound({ ...piano, notes: [] }).energy, 0);
  assert.deepEqual(sortSegmentsBySound([]), []);
  assert.equal(list[0], drums);
});
