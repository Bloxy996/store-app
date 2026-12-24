import { driveGetFileContent, driveTrashItem, driveUploadBinary, isProxy } from './driveApi.js';
import { runMediaJob as run, setMediaSharing } from './mediaSimilarity.js';

// ---------------------------------------------------------------------------
// Picture, sound and video vectors (lib/mediaWorker.js) shared between
// devices, so a file is only run through a model once. Like the text vectors
// (hooks/useEmbeddingWarmup.js) they are write-once files in `.store`:
// JSON of { "<model id>:<file id>": base64 Float32Array }. Before reading
// files a device imports the shared ones it hasn't taken; afterwards it
// uploads the vectors none of them holds. Past TIDY_ABOVE files they are
// rewritten as few. A failure only means a file is read again, so nothing
// here throws. Not shared through the Apps Script proxy.
// ---------------------------------------------------------------------------
const PREFIX = 'media-vectors-';
const PER_FILE = 500;
const TIDY_ABOVE = 24;

let store = null; // { token, folderId, files }
// The listing can be older than this session's uploads and deletions.
const binned = new Set();

function setSharedStore(token, folderId, internalFiles) {
  if (!token || !folderId || isProxy(token)) store = null;
  else store = { token, folderId, files: internalFiles.filter((f) => f.name.startsWith(PREFIX) && f.parents?.[0] === folderId) };
  setMediaSharing(store && { pull: pullShared, push: pushShared });
}

const encode = (vector) => btoa(String.fromCharCode(...new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength)));
const decode = (text) => new Float32Array(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer);

async function read(token, file) {
  return Object.entries(JSON.parse(await driveGetFileContent(token, file.id))).map(([key, text]) => [key, decode(text)]);
}

async function write(token, folderId, entries) {
  for (let at = 0; at < entries.length; at += PER_FILE) {
    const part = entries.slice(at, at + PER_FILE);
    const body = JSON.stringify(Object.fromEntries(part.map(([key, vector]) => [key, encode(vector)])));
    const name = `${PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`;
    const made = await driveUploadBinary(token, folderId, new File([body], name, { type: 'application/json' }));
    await run('shared', { keys: part.map(([key]) => key), fileId: made.id });
  }
}

async function pullShared() {
  if (!store) return;
  const { token, folderId } = store;
  const files = store.files.filter((f) => !binned.has(f.id));
  if (!files.length) return;
  try {
    const tidy = files.length > TIDY_ABOVE;
    const wanted = new Set(tidy ? files.map((f) => f.id) : await run('untaken', { fileIds: files.map((f) => f.id) }));
    const queue = files.filter((f) => wanted.has(f.id));
    const all = new Map();
    const got = [];
    const worker = async () => {
      for (let f = queue.shift(); f; f = queue.shift()) {
        try {
          const entries = await read(token, f);
          await run('import', { fileId: f.id, entries });
          if (tidy) entries.forEach(([key, vector]) => all.set(key, vector));
          got.push(f.id);
        } catch {
          // Tried again next time.
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
    // Only files whose vectors are in the new ones are binned, and only if
    // that leaves fewer than before.
    if (!tidy || got.length <= Math.ceil(all.size / PER_FILE)) return;
    await write(token, folderId, Array.from(all));
    await Promise.all(got.map((id) => driveTrashItem(token, id).then(() => binned.add(id))));
  } catch {
    // Read on this device instead.
  }
}

async function pushShared(kind, fileIds) {
  if (!store) return;
  try {
    await write(store.token, store.folderId, await run('unshared', { kind, fileIds }));
  } catch {
    // Uploaded the next time these are used.
  }
}

export { setSharedStore };
