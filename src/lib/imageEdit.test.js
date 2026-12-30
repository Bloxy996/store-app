import test from 'node:test';
import assert from 'node:assert/strict';
import { clampRect, cleanupChannel, cleanupPixels, editedImageName, eraseStrokePoints } from './imageEdit.js';

test('a crop is normalized, clamped and rejects slivers', () => {
  assert.deepEqual(clampRect({ x: 30, y: 40 }, { x: 10, y: 20 }, 100, 100), { x: 10, y: 20, width: 20, height: 20 });
  assert.deepEqual(clampRect({ x: -5, y: 10 }, { x: 120, y: 90 }, 100, 100), { x: 0, y: 10, width: 100, height: 80 });
  assert.equal(clampRect({ x: 10, y: 10 }, { x: 11, y: 11 }, 100, 100), null);
});

test('paper cleanup lifts white and darkens ink without leaving byte range', () => {
  assert.equal(cleanupChannel(255), 255);
  assert.ok(cleanupChannel(80) < 80);
  assert.equal(cleanupChannel(-100), 0);
  assert.equal(cleanupChannel(500), 255);
});

test('paper cleanup edits rgb pixels and leaves alpha alone', () => {
  const pixels = new Uint8ClampedArray([80, 90, 100, 128, 255, 255, 255, 255]);
  cleanupPixels(pixels);
  assert.ok(pixels[0] < 80 && pixels[1] < 90 && pixels[2] < 100);
  assert.equal(pixels[3], 128);
  assert.deepEqual([...pixels.slice(4)], [255, 255, 255, 255]);
});

test('the eraser removes only nearby stroke points and drops empty strokes', () => {
  const strokes = [
    { color: 'red', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 100, y: 0 }] },
    { color: 'blue', points: [{ x: 200, y: 0 }, { x: 210, y: 0 }] },
    { color: 'green', points: [{ x: 1, y: 1 }, { x: 2, y: 2 }] }
  ];
  const out = eraseStrokePoints(strokes, { x: 0, y: 0 }, 12);
  assert.deepEqual(out[0].points, [{ x: 200, y: 0 }, { x: 210, y: 0 }]);
  assert.equal(out.length, 1);
});

test('the eraser splits a stroke rather than joining across the gap', () => {
  const line = { color: 'red', points: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }, { x: 15, y: 0 }, { x: 20, y: 0 }, { x: 25, y: 0 }] };
  const out = eraseStrokePoints([line], { x: 12, y: 0 }, 3);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0].points, [{ x: 0, y: 0 }, { x: 5, y: 0 }]);
  assert.deepEqual(out[1].points, [{ x: 20, y: 0 }, { x: 25, y: 0 }]);
});

test('edited exports get a safe png name', () => {
  assert.equal(editedImageName('scan one.jpg'), 'scan one-edited.png');
  assert.equal(editedImageName('bad/name?.png'), 'bad name-edited.png');
});

test('eraser removes only dots inside its radius', () => {
  const dot = { color: 'red', size: 4, dot: true, points: [{ x: 50, y: 50 }] };
  assert.deepEqual(eraseStrokePoints([dot], { x: 10, y: 10 }, 5), [dot]);
  assert.deepEqual(eraseStrokePoints([dot], { x: 50, y: 50 }, 5), []);
});
