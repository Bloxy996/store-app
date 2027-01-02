// ---------------------------------------------------------------------------
// Local-first vault storage. Implements the same file/folder operations as
// driveApi.js's Drive adapters, but persists everything in this browser's
// IndexedDB so Store opens and works without any Google sign-in. The object
// shape deliberately mirrors Drive metadata closely enough for the rest of
// the app (id/name/parents/mimeType/modifiedTime/size/kind); LOCAL_ROOT_ID
// itself is the invisible vault root, like the Drive folder id is online.
// ---------------------------------------------------------------------------

import { classifyKind } from './vaultConfig.js';

const DB_NAME = 'store-local-vault';
const DB_VERSION = 1;
const ITEMS = 'items';
const CONTENTS = 'contents';
const LOCAL_ROOT_ID = 'local';
const LOCAL_TOKEN = Object.freeze({ local: true });
const LOCAL_VAULT_FOLDER = Object.freeze({ id: LOCAL_ROOT_ID, name: 'Local store', type: 'local' });

let dbPromise = null;
let queue = Promise.resolve();
const memory = typeof indexedDB === 'undefined' ? { items: new Map(), contents: new Map() } : null;

function openDb() {
  if (memory) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(ITEMS)) db.createObjectStore(ITEMS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(CONTENTS)) db.createObjectStore(CONTENTS, { keyPath: 'id' });
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
  dbPromise.catch(() => {
    dbPromise = null;
  });
  return dbPromise;
}

function requestDone(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getAllRecords(store) {
  if (memory) return Array.from(memory[store === ITEMS ? 'items' : 'contents'].values());
  const db = await openDb();
  return requestDone(db.transaction(store, 'readonly').objectStore(store).getAll());
}

async function getRecord(store, id) {
  if (memory) return memory[store === ITEMS ? 'items' : 'contents'].get(id) || null;
  const db = await openDb();
  return requestDone(db.transaction(store, 'readonly').objectStore(store).get(id));
}

async function putRecord(store, record) {
  if (memory) {
    memory[store === ITEMS ? 'items' : 'contents'].set(record.id, record);
    return;
  }
  const db = await openDb();
  await requestDone(db.transaction(store, 'readwrite').objectStore(store).put(record));
}

async function deleteRecord(store, id) {
  if (memory) {
    memory[store === ITEMS ? 'items' : 'contents'].delete(id);
    return;
  }
  const db = await openDb();
  await requestDone(db.transaction(store, 'readwrite').objectStore(store).delete(id));
}

// Serializes mutations. Reads are cheap, but a create followed by an upload
// or an autosave must never lose another write because both started from the
// same pre-write list of items.
function enqueue(job) {
  const run = queue.then(job);
  queue = run.catch(() => {});
  return run;
}

const now = () => new Date().toISOString();
const newLocalId = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `local-${Date.now()}-${Math.random().toString(36).slice(2)}`);

function isFolder(item) {
  return item?.mimeType === 'application/vnd.google-apps.folder' || item?.folder === true;
}

function isVisible(item, byId) {
  if (!item || item.trashed) return false;
  let current = item;
  const seen = new Set();
  while (current) {
    if (current.trashed) return false;
    const parent = current.parents?.[0];
    if (!parent || parent === LOCAL_ROOT_ID) return true;
    if (seen.has(parent)) return false;
    seen.add(parent);
    current = byId.get(parent);
  }
  return false;
}

async function readState() {
  const items = await getAllRecords(ITEMS);
  return { items, byId: new Map(items.map((item) => [item.id, item])) };
}

function visibleItems(state) {
  return state.items.filter((item) => isVisible(item, state.byId));
}

function descendantsOf(folderId, items) {
  const ids = new Set([folderId]);
  for (let grew = true; grew;) {
    grew = false;
    items.forEach((item) => {
      if (!ids.has(item.id) && ids.has(item.parents?.[0])) {
        ids.add(item.id);
        grew = true;
      }
    });
  }
  return ids;
}

function publicItem(item) {
  if (!item) return null;
  const { folder, trashed, ...rest } = item;
  return { ...rest, kind: item.kind || classifyKind(item.name, item.mimeType) };
}

async function requireItem(id) {
  const state = await readState();
  const item = state.byId.get(id);
  if (!item || !isVisible(item, state.byId)) {
    const err = new Error('File not found');
    err.status = 404;
    throw err;
  }
  return { state, item };
}

async function localListFolderTree(rootFolderId) {
  const state = await readState();
  return visibleItems(state)
    .filter((item) => isFolder(item) && item.id !== rootFolderId)
    .map((item) => ({ id: item.id, name: item.name, parents: item.parents || [] }));
}

async function localListVaultContent(folderIds) {
  const wanted = new Set(folderIds);
  const state = await readState();
  return visibleItems(state)
    .filter((item) => !isFolder(item) && wanted.has(item.parents?.[0]))
    .map(publicItem);
}

async function localGetContent(id) {
  const { item } = await requireItem(id);
  const row = await getRecord(CONTENTS, item.id);
  if (!row) return '';
  return typeof row.content === 'string' ? row.content : row.content.text();
}

async function localGetMetadata(id) {
  const { item } = await requireItem(id);
  return publicItem(item);
}

async function localGetBlob(id) {
  const { item } = await requireItem(id);
  const row = await getRecord(CONTENTS, item.id);
  if (!row) return new Blob([], { type: item.mimeType || '' });
  if (row.content instanceof Blob) return new Blob([row.content], { type: row.content.type || item.mimeType || '' });
  return new Blob([row.content], { type: item.mimeType || 'text/plain' });
}

async function mutate(id, fn) {
  return enqueue(async () => {
    const state = await readState();
    const item = state.byId.get(id);
    if (!item || !isVisible(item, state.byId)) {
      const err = new Error('File not found');
      err.status = 404;
      throw err;
    }
    const result = await fn(item, state);
    if (result !== null) await putRecord(ITEMS, item);
    return result === null ? publicItem(item) : result;
  });
}

async function localUpdateContent(id, content) {
  return mutate(id, async (item) => {
    item.modifiedTime = now();
    item.size = typeof content === 'string' ? new Blob([content]).size : content.size;
    await putRecord(CONTENTS, { id, content });
    return { ...publicItem(item), modifiedTime: item.modifiedTime };
  });
}

async function localCreateFile(folderId, name, content = '', mimeType = 'text/markdown') {
  return enqueue(async () => {
    const id = newLocalId();
    const item = {
      id,
      name,
      parents: [folderId || LOCAL_ROOT_ID],
      mimeType,
      modifiedTime: now(),
      size: new Blob([content]).size,
      kind: classifyKind(name, mimeType)
    };
    await putRecord(ITEMS, item);
    await putRecord(CONTENTS, { id, content });
    return publicItem(item);
  });
}

async function localUploadBinary(folderId, file) {
  return enqueue(async () => {
    const id = newLocalId();
    const mimeType = file.type || 'application/octet-stream';
    const item = {
      id,
      name: file.name,
      parents: [folderId || LOCAL_ROOT_ID],
      mimeType,
      modifiedTime: now(),
      size: file.size,
      kind: classifyKind(file.name, mimeType)
    };
    await putRecord(ITEMS, item);
    await putRecord(CONTENTS, { id, content: file instanceof Blob ? file : new Blob([file], { type: mimeType }) });
    return publicItem(item);
  });
}

async function localCreateFolder(parentId, name) {
  return enqueue(async () => {
    const item = {
      id: newLocalId(),
      name,
      parents: [parentId || LOCAL_ROOT_ID],
      mimeType: 'application/vnd.google-apps.folder',
      folder: true,
      modifiedTime: now()
    };
    await putRecord(ITEMS, item);
    return { id: item.id, name: item.name, parents: item.parents };
  });
}

async function localRenameItem(id, newName) {
  return mutate(id, async (item) => {
    item.name = newName;
    item.modifiedTime = now();
    item.kind = isFolder(item) ? undefined : classifyKind(newName, item.mimeType);
    return publicItem(item);
  });
}

async function localMoveItem(id, newParentId) {
  return mutate(id, async (item, state) => {
    if (isFolder(item) && descendantsOf(item.id, state.items).has(newParentId)) throw new Error('A folder cannot be moved into itself');
    item.parents = [newParentId || LOCAL_ROOT_ID];
    item.modifiedTime = now();
    return publicItem(item);
  });
}

async function localTrashItem(id) {
  return mutate(id, async (item) => {
    item.trashed = true;
    item.modifiedTime = now();
    return { trashed: true };
  });
}

async function localUntrashItem(id) {
  return enqueue(async () => {
    const state = await readState();
    const item = state.byId.get(id);
    if (!item) {
      const err = new Error('File not found');
      err.status = 404;
      throw err;
    }
    item.trashed = false;
    item.modifiedTime = now();
    await putRecord(ITEMS, item);
    return { trashed: false };
  });
}

async function localDeleteItem(id) {
  return enqueue(async () => {
    const state = await readState();
    const item = state.byId.get(id);
    if (!item) return { deleted: true, already: true };
    const ids = isFolder(item) ? descendantsOf(id, state.items) : new Set([id]);
    await Promise.all(Array.from(ids, (itemId) => Promise.all([deleteRecord(ITEMS, itemId), deleteRecord(CONTENTS, itemId)])));
    return { deleted: true };
  });
}

function resetLocalVaultForTests() {
  if (!memory) return Promise.resolve();
  memory.items.clear();
  memory.contents.clear();
  queue = Promise.resolve();
  return Promise.resolve();
}

export {
  LOCAL_ROOT_ID,
  LOCAL_TOKEN,
  LOCAL_VAULT_FOLDER,
  localListFolderTree,
  localListVaultContent,
  localGetContent,
  localGetMetadata,
  localGetBlob,
  localUpdateContent,
  localCreateFile,
  localUploadBinary,
  localCreateFolder,
  localRenameItem,
  localMoveItem,
  localTrashItem,
  localUntrashItem,
  localDeleteItem,
  resetLocalVaultForTests
};
