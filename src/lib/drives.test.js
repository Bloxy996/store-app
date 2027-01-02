import assert from 'node:assert/strict';
import test from 'node:test';

import { filesInPart } from './driveParts.js';

test('a part covers its subfolders except ones with their own drive', () => {
  const folders = [
    { id: 'a', parents: ['root'] },
    { id: 'b', parents: ['a'] },
    { id: 'c', parents: ['root'] }
  ];
  const files = ['root', 'a', 'b', 'c', 'elsewhere'].map((p) => ({ id: `in-${p}`, parents: [p] }));
  const ids = (assigned) => filesInPart('root', folders, files, assigned).map((f) => f.id);
  assert.deepEqual(ids({}), ['in-root', 'in-a', 'in-b', 'in-c']);
  assert.deepEqual(ids({ root: 'x@y', a: 'main' }), ['in-root', 'in-c']);
});
