// Main-thread side of lib/mediaWorker.js: similarity between image, audio or
// video sparks. The worker (and its models) starts on first use. The page
// fetches each unread file and decodes sound or samples frames as needed.
const AUDIO_RATE = 48000; // mediaModel.js's AUDIO_RATE
const STRETCH = AUDIO_RATE * 10; // the sound model hears 10 seconds at a time
const CANCELLED = 'Cancelled';
// How alike two sparks must be for Dedupe to call one a copy. Measured on
// samples: a picture at half size and lower quality scores 0.88 against the
// original, different pictures 0.65 or less. Sound is kept to the same clip
// added twice: a quieter copy (0.97) scores below two different tones (0.99).
// Video uses the same picture model, with a vector averaged across frames.
const COPY_FLOOR = { image: 0.87, audio: 0.995, video: 0.87 };

let worker = null;
let nextId = 1;
const pending = new Map();
let stops = 0; // counts Cancel presses, so work between worker jobs notices one

function stopAll(message) {
  stops += 1;
  if (worker) worker.terminate();
  worker = null;
  pending.forEach((job) => job.reject(new Error(message)));
  pending.clear();
}

function runMediaJob(op, args, onProgress = () => {}, transfer = []) {
  if (!worker) {
    worker = new Worker(new URL('./mediaWorker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      const job = pending.get(data.id);
      if (!job) return;
      if (data.progress) return job.onProgress(data.progress);
      pending.delete(data.id);
      if (data.error) job.reject(new Error(data.error));
      else job.resolve(data.result);
    };
    worker.onerror = (e) => stopAll(e.message || 'The similarity worker failed to start');
  }
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject, onProgress });
    worker.postMessage({ id, op, ...args }, transfer);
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

// Makes sure every file has a saved vector, reading the ones that have none.
// A file that cannot be fetched or decoded is skipped: its spark sorts last.
// `onProgress({ label, done, total })`.
async function readFiles(kind, fileIds, fetchBlob, onProgress = () => {}) {
  const began = stops;
  const ids = Array.from(new Set(fileIds));
  await sharing?.pull();
  const missing = await runMediaJob('missing', { kind, fileIds: ids });
  const label = kind === 'audio' ? 'Listening to clips' : kind === 'video' ? 'Watching videos' : 'Looking at pictures';
  let done = 0;
  let read = 0;
  let failed = 0;
  onProgress({ label: missing.length ? `Loading the ${kind === 'audio' ? 'sound' : 'picture'} model` : label, done: 0, total: 0 });
  // Fetches run a few ahead of the model, which takes one file at a time.
  const fetches = new Map();
  const fetchAt = (i) => {
    if (i < missing.length && !fetches.has(i)) {
      fetches.set(i, fetchBlob(missing[i]).then((blob) => (kind === 'audio' ? decodeClip(blob) : kind === 'video' ? sampleVideoFrames(blob) : blob)).catch(() => null));
    }
    return fetches.get(i);
  };
  for (let i = 0; i < missing.length; i++) {
    for (let k = 1; k <= 3; k++) fetchAt(i + k);
    const input = await fetchAt(i);
    fetches.delete(i);
    // Cancel pressed while a file was being fetched: no job was there to reject.
    if (stops !== began) throw new Error(CANCELLED);
    if (input) {
      try {
        await runMediaJob('read', { kind, fileId: missing[i], input }, undefined, kind === 'audio' ? input.map((a) => a.buffer) : []);
        read += 1;
      } catch (err) {
        // One bad file is skipped; three failures with nothing read yet is the model not loading.
        failed += 1;
        if (err.message === CANCELLED || (!read && failed >= 3) || (!read && i === missing.length - 1)) throw err;
      }
    }
    done += 1;
    onProgress({ label, done, total: missing.length });
  }
  await sharing?.push(kind, ids);
  if (stops !== began) throw new Error(CANCELLED);
}

// Scores image, audio or video sparks against typed words, outside the Sparks
// list's own job (Chat's `media` lookup). `sparks` is each spark's file ids.
async function rankMedia(kind, sparks, query, fetchBlob) {
  await readFiles(kind, sparks.flat(), fetchBlob);
  return runMediaJob('search', { kind, sparks, query });
}

export { setMediaSharing, rankMedia, COPY_FLOOR, readFiles, runMediaJob, cancelMediaJobs, sampleVideoFrames, videoSampleTimes };
