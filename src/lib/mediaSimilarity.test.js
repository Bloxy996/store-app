import assert from 'node:assert/strict';
import test from 'node:test';

import { COPY_FLOOR, sampleVideoFrames, videoSampleTimes } from './mediaSimilarity.js';
import { mediaIds, mediaKind } from './sparkStore.js';

test('video sampling uses one, three or five positions depending on duration', () => {
  assert.deepEqual(videoSampleTimes(0.5), [0.25]);
  assert.deepEqual(videoSampleTimes(1), [0.2, 0.5, 0.8]);
  assert.deepEqual(videoSampleTimes(2.5), [0.5, 1.25, 2]);
  assert.deepEqual(videoSampleTimes(3), [0.1, 0.3, 0.5, 0.7, 0.9].map((p) => p * 3));
  assert.deepEqual(videoSampleTimes(10), [1, 3, 5, 7, 9]);
});

test('missing or invalid duration falls back to the first frame', () => {
  for (const duration of [undefined, NaN, Infinity, -Infinity, -1, 0]) {
    assert.deepEqual(videoSampleTimes(duration), [0]);
  }
});

test('video uses the picture-model copy floor', () => {
  assert.equal(COPY_FLOOR.video, 0.87);
  assert.equal(COPY_FLOOR.video, COPY_FLOOR.image);
});

test('media similarity routes homogeneous selections to their own file IDs', () => {
  const image = { imageFileIds: ['photo'] };
  const audio = { audioFileIds: ['clip'] };
  const video = { videoFileIds: ['movie', 'another-movie'] };
  assert.equal(mediaKind([video, { videoFileIds: ['third-movie'] }]), 'video');
  assert.deepEqual(mediaIds('video', video), ['movie', 'another-movie']);
  assert.equal(mediaKind([image]), 'image');
  assert.deepEqual(mediaIds('image', image), ['photo']);
  assert.equal(mediaKind([audio]), 'audio');
  assert.deepEqual(mediaIds('audio', audio), ['clip']);
  assert.equal(mediaKind([]), null);
  assert.equal(mediaKind([{ text: 'note', videoFileIds: [] }]), null);
  assert.equal(mediaKind([video, image]), null);
  assert.equal(mediaKind([video, { text: 'note' }]), null);
});

function videoFixture(t, { duration = 10, unreadable = false, blank = false } = {}) {
  const frame = new Blob(['jpeg'], { type: 'image/jpeg' });
  const seeks = [];
  const draws = [];
  const canvas = {
    getContext: () => ({ drawImage: (...args) => draws.push(args) }),
    toBlob: (done, type, quality) => {
      assert.equal(type, 'image/jpeg');
      assert.equal(quality, 0.85);
      done(blank ? null : frame);
    }
  };
  const video = new EventTarget();
  video.duration = duration;
  video.videoWidth = 768;
  video.videoHeight = 432;
  video.readyState = 2;
  let time = 0;
  Object.defineProperties(video, {
    src: { set: () => queueMicrotask(() => video.dispatchEvent(new Event(unreadable ? 'error' : 'loadeddata'))) },
    currentTime: {
      get: () => time,
      set: (value) => {
        time = value;
        seeks.push(value);
        queueMicrotask(() => video.dispatchEvent(new Event('seeked')));
      }
    }
  });
  video.removeAttribute = t.mock.fn();
  video.load = t.mock.fn();
  t.mock.method(URL, 'createObjectURL', () => 'blob:video-test');
  const revoke = t.mock.method(URL, 'revokeObjectURL', () => {});
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: (tag) => (tag === 'video' ? video : canvas) }
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'document', original);
    else delete globalThis.document;
  });
  return { frame, video, seeks, draws, revoke };
}

test('video frames are sampled at the requested times and scaled before encoding', async (t) => {
  const { frame, video, seeks, draws, revoke } = videoFixture(t);
  assert.deepEqual(await sampleVideoFrames(new Blob()), Array(5).fill(frame));
  assert.deepEqual(seeks, [1, 3, 5, 7, 9]);
  assert.deepEqual(draws, Array(5).fill([video, 0, 0, 384, 216]));
  assert.deepEqual(revoke.mock.calls[0].arguments, ['blob:video-test']);
});

test('no usable JPEG yields null and a ready first frame is not reseeked', async (t) => {
  const { seeks, revoke } = videoFixture(t, { duration: Infinity, blank: true });
  assert.equal(await sampleVideoFrames(new Blob()), null);
  assert.deepEqual(seeks, []);
  assert.equal(revoke.mock.callCount(), 1);
});

test('unreadable media is skipped and its object URL released', async (t) => {
  const { video, draws, revoke } = videoFixture(t, { unreadable: true });
  assert.equal(await sampleVideoFrames(new Blob()), null);
  assert.deepEqual(draws, []);
  assert.deepEqual(video.removeAttribute.mock.calls[0].arguments, ['src']);
  assert.equal(video.load.mock.callCount(), 1);
  assert.equal(revoke.mock.callCount(), 1);
});
