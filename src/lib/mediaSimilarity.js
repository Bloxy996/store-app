// Main-thread side of lib/mediaWorker.js: similarity between image sparks
// and between audio sparks. The worker (and its models) starts on first use.
// The page fetches each file not read yet and, for sound, decodes it (a
// worker has no audio decoder); the worker keeps the vectors.
const AUDIO_RATE = 48000; // mediaModel.js's AUDIO_RATE
const STRETCH = AUDIO_RATE * 10; // the sound model hears 10 seconds at a time
const CANCELLED = 'Cancelled';
// How alike two sparks must be for Dedupe to call one a copy. Measured on
// samples: a picture at half size and lower quality scores 0.88 against the
// original, different pictures 0.65 or less. Sound is kept to the same clip
// added twice: a quieter copy (0.97) scores below two different tones (0.99).
const COPY_FLOOR = { image: 0.87, audio: 0.995 };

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

// Makes sure every file has a saved vector, reading the ones that have none.
// A file that cannot be fetched or decoded is skipped: its spark sorts last.
// `onProgress({ label, done, total })`.
async function readFiles(kind, fileIds, fetchBlob, onProgress = () => {}) {
  const missing = await runMediaJob('missing', { kind, fileIds: Array.from(new Set(fileIds)) });
  const label = kind === 'audio' ? 'Listening to clips' : 'Looking at pictures';
  let done = 0;
  let read = 0;
  let failed = 0;
  const began = stops;
  onProgress({ label: missing.length ? `Loading the ${kind === 'audio' ? 'sound' : 'picture'} model` : label, done: 0, total: 0 });
  // Fetches run a few ahead of the model, which takes one file at a time.
  const fetches = new Map();
  const fetchAt = (i) => {
    if (i < missing.length && !fetches.has(i)) {
      fetches.set(i, fetchBlob(missing[i]).then((blob) => (kind === 'audio' ? decodeClip(blob) : blob)).catch(() => null));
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
}

// Scores image or audio sparks against typed words, outside the Sparks
// list's own job (Chat's `media` lookup). `sparks` is each spark's file ids.
async function rankMedia(kind, sparks, query, fetchBlob) {
  await readFiles(kind, sparks.flat(), fetchBlob);
  return runMediaJob('search', { kind, sparks, query });
}

export { rankMedia, COPY_FLOOR, readFiles, runMediaJob, cancelMediaJobs };
