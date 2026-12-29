// Main-thread side of lib/mediaWorker.js: similarity between image, audio or
// video sparks. The worker (and its models) starts on first use. The page
// fetches each unread file and decodes sound or samples frames as needed.
import { isPhone } from './device.js';
import { cancelSimilarityJobs } from './similarity.js';

const AUDIO_RATE = 48000; // mediaModel.js's AUDIO_RATE
const STRETCH = AUDIO_RATE * 10; // the sound model hears 10 seconds at a time
const CANCELLED = 'Cancelled';
// How alike two sparks must be for Dedupe to call one a copy. Measured on
// samples: a picture at half size and lower quality scores 0.88 against the
// original, different pictures 0.65 or less. Sound is kept to the same clip
// added twice: a quieter copy (0.97) scores below two different tones (0.99).
// Video uses the same picture model, with a vector averaged across frames.
const COPY_FLOOR = { image: 0.87, audio: 0.995, video: 0.87 };

// Lane 0 does every job. The others are extra copies of the model that only
// read files, started while several wait and ended afterwards.
const LANES = (() => {
  const nav = typeof navigator === 'undefined' ? {} : navigator;
  return isPhone ? 1 : Math.max(1, Math.min(3, (nav.hardwareConcurrency || 2) - 1));
})();
const workers = [];
let nextId = 1;
const pending = new Map();
let stops = 0; // counts Cancel presses, so work between worker jobs notices one

function stopAll(message) {
  stops += 1;
  workers.splice(0).forEach((w) => w?.terminate());
  pending.forEach((job) => job.reject(new Error(message)));
  pending.clear();
}

function runMediaJob(op, args, onProgress = () => {}, transfer = [], lane = 0) {
  // A phone cannot hold the text model and load the model for typed words too:
  // the text workers go (background reading starts again later).
  if (isPhone && op === 'search') cancelSimilarityJobs();
  if (!workers[lane]) {
    const worker = new Worker(new URL('./mediaWorker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      const job = pending.get(data.id);
      if (!job) return;
      if (data.progress) return job.onProgress(data.progress);
      pending.delete(data.id);
      if (data.error) job.reject(new Error(data.error));
      else job.resolve(data.result);
    };
    worker.onerror = (e) => stopAll(e.message || 'The similarity worker failed to start');
    workers[lane] = worker;
  }
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject, onProgress });
    workers[lane].postMessage({ id, op, ...args }, transfer);
  });
}

const cancelMediaJobs = () => stopAll(CANCELLED);

// A clip as mono sound at AUDIO_RATE, cut to at most three 10-second
// stretches (start, middle, end) so a long clip is heard throughout.
async function decodeClip(blob) {
  const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const decoded = await new Ctx(1, 1, AUDIO_RATE).decodeAudioData(await blob.arrayBuffer());
  const mono = new Float32Array(decoded.length);
  for (let c = 0; c < decoded.numberOfChannels; c++) {
    const data = decoded.getChannelData(c);
    for (let i = 0; i < mono.length; i++) mono[i] += data[i] / decoded.numberOfChannels;
  }
  if (mono.length <= STRETCH) return [mono];
  const last = mono.length - STRETCH;
  const starts = mono.length <= STRETCH * 2 ? [0, last] : [0, Math.floor(last / 2), last];
  return starts.map((at) => mono.slice(at, at + STRETCH));
}

function videoSampleTimes(duration) {
  if (!Number.isFinite(duration) || duration <= 0) return [0];
  const positions = duration < 1 ? [0.5] : duration < 3 ? [0.2, 0.5, 0.8] : [0.1, 0.3, 0.5, 0.7, 0.9];
  return positions.map((p) => duration * p);
}

function waitForVideo(video, event, start) {
  return new Promise((resolve, reject) => {
    const finish = (error) => {
      clearTimeout(timer);
      video.removeEventListener(event, ready);
      video.removeEventListener('error', failed);
      if (error) reject(error);
      else resolve();
    };
    const ready = () => finish();
    const failed = () => finish(new Error('Could not decode video'));
    const timer = setTimeout(() => finish(new Error('Video frame timed out')), 10000);
    video.addEventListener(event, ready);
    video.addEventListener('error', failed);
    try {
      start();
    } catch (err) {
      finish(err);
    }
  });
}

async function sampleVideoFrames(blob) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  const url = URL.createObjectURL(blob);
  const frames = [];
  try {
    await waitForVideo(video, 'loadeddata', () => { video.src = url; });
    // Seeking to the end lets the browser resolve a recording's missing duration.
    if (!Number.isFinite(video.duration) && video.seekable?.length) {
      try {
        await waitForVideo(video, 'seeked', () => { video.currentTime = 1e7; });
      } catch {}
    }
    if (!video.videoWidth || !video.videoHeight) return null;
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 384 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) return null;
    for (const time of videoSampleTimes(video.duration)) {
      if (video.currentTime !== time || video.readyState < 2) {
        await waitForVideo(video, 'seeked', () => { video.currentTime = time; });
      }
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const frame = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
      if (frame) frames.push(frame);
    }
  } catch {
    // A failed seek can still leave usable frames from earlier in the video.
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
  return frames.length ? frames : null;
}

// Moves vectors to and from other devices: { pull(), push(kind, fileIds) },
// set by sharedVectors.js. Neither throws.
let sharing = null;
const setMediaSharing = (next) => {
  sharing = next;
};

// Files being read now, so two jobs wanting one file share the reading.
const reading = new Map();
let readers = 0; // readFiles calls in progress

async function readOne(kind, fileId, fetchBlob, lane) {
  const input = await fetchBlob(fileId)
    .then((blob) => (kind === 'audio' ? decodeClip(blob) : kind === 'video' ? sampleVideoFrames(blob) : blob))
    .catch(() => null);
  if (!input) return false;
  const vector = await runMediaJob('read', { kind, fileId, input }, undefined, kind === 'audio' ? input.map((a) => a.buffer) : [], lane);
  // Lane 0 also keeps it, for where it cannot be saved on the device.
  if (lane) await runMediaJob('keep', { kind, fileId, vector });
  return true;
}

// Makes sure every file has a saved vector, reading the ones that have none.
// A file that cannot be fetched or decoded is skipped; resolves to the ids of
// those. `onProgress({ label, done, total })`. With `onPartial` (a search) and
// some files already having vectors, a phone does not load the reading model
// (it may not fit), and elsewhere a model that cannot load is not fatal:
// `onPartial` is told how many are left out and the job goes on with the rest.
async function readFiles(kind, fileIds, fetchBlob, onProgress = () => {}, onPartial) {
  const began = stops;
  const ids = Array.from(new Set(fileIds));
  await sharing?.pull();
  const missing = await runMediaJob('missing', { kind, fileIds: ids });
  const label = kind === 'audio' ? 'Listening to clips' : kind === 'video' ? 'Watching videos' : 'Looking at pictures';
  const some = missing.length < ids.length;
  if (isPhone && onPartial && some && missing.length) {
    onPartial(missing.length);
    return new Set(missing);
  }
  const unread = new Set();
  let done = 0;
  let read = 0;
  let next = 0;
  let broken = null;
  onProgress({ label: missing.length ? `Loading the ${kind === 'audio' ? 'sound' : 'picture'} model` : label, done: 0, total: 0 });
  const lanes = [];
  let spread = false;
  const take = async (lane) => {
    while (next < missing.length && !broken) {
      // Cancel pressed while a file was being fetched: no job was there to reject.
      if (stops !== began) throw new Error(CANCELLED);
      const fileId = missing[next++];
      const key = `${kind}:${fileId}`;
      try {
        if (!reading.has(key)) reading.set(key, readOne(kind, fileId, fetchBlob, lane).finally(() => reading.delete(key)));
        if (await reading.get(key)) read += 1;
        else unread.add(fileId);
      } catch (err) {
        // One bad file is skipped; three failures with nothing read yet is the model not loading.
        unread.add(fileId);
        if (err.message === CANCELLED || (!read && (unread.size >= 3 || next === missing.length))) broken = err;
      }
      done += 1;
      onProgress({ label, done, total: missing.length });
      // The other lanes wait for one read, so the model is downloaded once.
      // On the graphics chip one copy is enough: they would only share it.
      if (read && !lane && !spread && next < missing.length) {
        spread = true;
        const count = (await runMediaJob('gpu', { kind })) ? 1 : Math.min(LANES, missing.length - next);
        for (let l = 1; l < count; l++) lanes.push(take(l));
      }
    }
  };
  readers += 1;
  try {
    await take(0);
    await Promise.all(lanes);
  } finally {
    readers -= 1;
    if (!readers) workers.splice(1).forEach((w) => w?.terminate());
  }
  if (broken) {
    if (!onPartial || broken.message === CANCELLED || !some) throw broken;
    // Fresh workers, so the failed load's memory is free for what follows.
    if (!readers) workers.splice(0).forEach((w) => w?.terminate());
    onPartial(missing.length - read, broken);
    return new Set(missing);
  }
  await sharing?.push(kind, ids);
  if (stops !== began) throw new Error(CANCELLED);
  return unread;
}

// Reads files just added, from the copies in hand, so a later sort or search
// finds them done. Quiet: a failure only means they are read then. Not on a
// phone, where the model may not fit.
function readAhead(kind, fileIds, files) {
  if (isPhone) return;
  const blobs = new Map(fileIds.map((id, i) => [id, files[i]]));
  readFiles(kind, fileIds, async (id) => blobs.get(id)).catch(() => {});
}

// Scores image, audio or video sparks against typed words, outside the Sparks
// list's own job (Chat's `media` lookup). `sparks` is each spark's file ids.
async function rankMedia(kind, sparks, query, fetchBlob) {
  await readFiles(kind, sparks.flat(), fetchBlob, undefined, () => {});
  return runMediaJob('search', { kind, sparks, query });
}

export { setMediaSharing, readAhead, rankMedia, COPY_FLOOR, readFiles, runMediaJob, cancelMediaJobs, sampleVideoFrames, videoSampleTimes };
