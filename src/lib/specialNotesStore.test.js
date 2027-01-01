import test from 'node:test';
import assert from 'node:assert/strict';

import { bookmarkedIds, mergeSpecialNotes, offlineMirrorNotes, parseSpecialNotesFile, serializeSpecialNotesFile, withBookmark, withOfflineDeviceNotes, withoutSpecialNote } from './specialNotesStore.js';

test('special notes file round-trips bookmarks and offline device mirrors', () => {
  let data = withBookmark(null, 'a', true, 10);
  data = withOfflineDeviceNotes(data, 'phone', [{ id: 'n', name: 'Note.md' }], 20);
  const parsed = parseSpecialNotesFile(serializeSpecialNotesFile(data));
  assert.deepEqual(bookmarkedIds(parsed), ['a']);
  assert.deepEqual(offlineMirrorNotes(parsed), [{ id: 'n', name: 'Note.md' }]);
});

test('bookmark merge uses the newest state per note', () => {
  const base = withBookmark(null, 'a', true, 1);
  const off = withBookmark(base, 'a', false, 30);
  const on = withBookmark(base, 'a', true, 20);
  assert.equal(mergeSpecialNotes(base, off, on).bookmarks.a.on, false);
  assert.equal(mergeSpecialNotes(base, on, off).bookmarks.a.on, false);
});

test('offline mirrors combine devices and drop empty sections', () => {
  let data = withOfflineDeviceNotes(null, 'one', [{ id: 'a', name: 'A.md' }], 1);
  data = withOfflineDeviceNotes(data, 'two', [{ id: 'b', name: 'B.md' }], 2);
  data = withOfflineDeviceNotes(data, 'one', [], 3);
  assert.deepEqual(offlineMirrorNotes(data), [{ id: 'b', name: 'B.md' }]);
});


test('withoutSpecialNote tombstones a bookmark instead of forgetting it', () => {
  const data = withBookmark(parseSpecialNotesFile(''), 'note-1', true, 10);
  const next = withoutSpecialNote(data, 'note-1');
  assert.equal(next.bookmarks['note-1'].on, false);
  assert.ok(next.bookmarks['note-1'].updatedAt >= 10);
});


test('merge keeps an intentionally removed offline device section removed', () => {
  const base = withOfflineDeviceNotes(parseSpecialNotesFile(''), 'phone', [{ id: 'n', name: 'N.md' }], 10);
  const mine = parseSpecialNotesFile(serializeSpecialNotesFile(base));
  delete mine.offlineDevices.phone;
  const theirs = withBookmark(base, 'other', true, 11);
  assert.equal(mergeSpecialNotes(base, mine, theirs).offlineDevices.phone, undefined);
});
