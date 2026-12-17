// Main-thread side of lib/similarityWorker.js. The worker (and with it the
// embedding model) is only started on first use.
let worker = null;
let nextId = 1;
const pending = new Map();
// Workers running the model for the similarity worker, by its id for them.
const helpers = new Map();

function onHelper(data) {
  if (data.helper === 'stop') {
    helpers.get(data.helperId)?.terminate();
    helpers.delete(data.helperId);
    return;
  }
  const owner = worker;
  const helper = new Worker(new URL('./embedWorker.js', import.meta.url), { type: 'module' });
  helper.onerror = (e) => {
    if (worker === owner) owner.postMessage({ helperError: data.helperId, message: e.message || '' });
  };
  helper.postMessage({ port: data.port }, [data.port]);
  helpers.set(data.helperId, helper);
}

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('./similarityWorker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      if (data.helper) return onHelper(data);
      const job = pending.get(data.id);
      if (!job) return;
      if (data.progress) return job.onProgress(data.progress);
      pending.delete(data.id);
      if (data.error) job.reject(new Error(data.error));
      else job.resolve(data.result);
    };
    worker.onerror = (e) => stopAll(e.message || 'The similarity worker failed to start');
  }
  return worker;
}

function stopAll(message) {
  if (worker) worker.terminate();
  worker = null;
  helpers.forEach((h) => h.terminate());
  helpers.clear();
  pending.forEach((job) => job.reject(new Error(message)));
  pending.clear();
}

// Runs one job in the worker. `onProgress({ label, done, total })`.
// `transfer`: ArrayBuffers in `args` to hand over rather than copy.
function runSimilarityJob(op, args, onProgress = () => {}, transfer = []) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject, onProgress });
    getWorker().postMessage({ id, op, ...args }, transfer);
  });
}

const CANCELLED = 'Cancelled';
// Stops whatever is running; its promise rejects with CANCELLED.
function cancelSimilarityJobs() {
  stopAll(CANCELLED);
}

export { runSimilarityJob, cancelSimilarityJobs, CANCELLED };
