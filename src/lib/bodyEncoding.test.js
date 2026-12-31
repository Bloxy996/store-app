import test from 'node:test';
import assert from 'node:assert/strict';

import { encodeBody, decodeBody, needsBodyReencode } from './bodyEncoding.js';

test('large note bodies round-trip through compressed cache rows', async () => {
  const text = 'A long note with repeated markdown text. '.repeat(100);
  const encoded = await encodeBody(text);
  assert.equal(encoded.encoding, 'gzip');
  assert(encoded.content.byteLength < text.length / 2);
  assert.equal(await decodeBody({ content: encoded.content, encoding: encoded.encoding }), text);
  assert.equal(needsBodyReencode({ content: text, encoding: '' }, encoded), true);
});

test('small and plain cache rows stay readable', async () => {
  const encoded = await encodeBody('short');
  assert.equal(encoded.encoding, '');
  assert.equal(encoded.content, 'short');
  assert.equal(await decodeBody({ content: 'plain old row' }), 'plain old row');
});
