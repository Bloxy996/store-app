import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDragRect, containedImageRect, viewportToSourceRect } from './screenshotSelection.js';

test('normalizeDragRect handles drags in either direction', () => {
  assert.deepEqual(normalizeDragRect({ x: 10, y: 20 }, { x: 40, y: 60 }), { x: 10, y: 20, width: 30, height: 40 });
  assert.deepEqual(normalizeDragRect({ x: 40, y: 60 }, { x: 10, y: 20 }), { x: 10, y: 20, width: 30, height: 40 });
});

test('containedImageRect letterboxes the captured frame', () => {
  assert.deepEqual(containedImageRect(1000, 500, 1000, 1000), { x: 250, y: 0, width: 500, height: 500 });
  assert.deepEqual(containedImageRect(500, 1000, 1000, 1000), { x: 0, y: 250, width: 500, height: 500 });
});

test('viewportToSourceRect maps a selection into capture pixels', () => {
  assert.deepEqual(
    viewportToSourceRect({ x: 250, y: 0, width: 500, height: 500 }, 1000, 500, 1000, 1000),
    { x: 0, y: 0, width: 1000, height: 1000 },
  );
  assert.deepEqual(
    viewportToSourceRect({ x: 500, y: 100, width: 100, height: 100 }, 1000, 500, 1000, 1000),
    { x: 500, y: 200, width: 200, height: 200 },
  );
});

test('viewportToSourceRect clips drags to the picture and rejects misses', () => {
  assert.deepEqual(
    viewportToSourceRect({ x: 0, y: 0, width: 300, height: 100 }, 1000, 500, 1000, 1000),
    { x: 0, y: 0, width: 100, height: 200 },
  );
  assert.equal(viewportToSourceRect({ x: 0, y: 0, width: 200, height: 100 }, 1000, 500, 1000, 1000), null);
});
