import { DB_NAME, DB_VERSION, BODIES_DB_NAME, STORE_FILES, STORE_FOLDERS, STORE_LINKS, STORE_META, STORE_BODIES, STORE_OFFLINE_NOTES, STORE_OFFLINE_ASSETS } from './vaultConfig.js';


// ---------------------------------------------------------------------------
// IndexedDB — a cache of what is in Drive. Note bodies are kept in
// STORE_BODIES (search/tag index) and, for files marked "Available
// offline", in the offline stores. Connections stay open: opening one per
// get/put made every keystroke and every bulk sync pay for database setup
// again (and each write already has its own transaction).
// ---------------------------------------------------------------------------
const connections = new Map(); // database name -> Promise<IDBDatabase>

function openDB(store) {
  const bodies = store === STORE_BODIES;
  const name = bodies ? BODIES_DB_NAME : DB_NAME;
  const open = connections.get(name);
  if (open) return open;
  const promise = new Promise((resolve, reject) => {
    const req = bodies ? indexedDB.open(BODIES_DB_NAME, 1) : indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (bodies) {
        db.createObjectStore(STORE_BODIES, { keyPath: 'fileId' });
        return;
      }
      if (!db.objectStoreNames.contains(STORE_FILES)) db.createObjectStore(STORE_FILES, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE_FOLDERS)) db.createObjectStore(STORE_FOLDERS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE_LINKS)) db.createObjectStore(STORE_LINKS, { keyPath: 'fileId' });
      if (!db.objectStoreNames.contains(STORE_META)) db.createObjectStore(STORE_META, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(STORE_OFFLINE_NOTES)) db.createObjectStore(STORE_OFFLINE_NOTES, { keyPath: 'fileId' });
      if (!db.objectStoreNames.contains(STORE_OFFLINE_ASSETS)) db.createObjectStore(STORE_OFFLINE_ASSETS, { keyPath: 'fileId' });
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
  connections.set(name, promise);
  promise.catch(() => {
    if (connections.get(name) === promise) connections.delete(name);
  });
  return promise;
}


async function idbGetAll(store) {
  const db = await openDB(store);
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}


async function idbGet(store, key) {
  const db = await openDB(store);
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}


async function idbPutMany(store, records) {
  if (!records.length) return;
  const db = await openDB(store);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    const os = tx.objectStore(store);
    records.forEach((r) => os.put(r));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}


function idbPut(store, record) {
  return idbPutMany(store, [record]);
}


async function idbDeleteMany(store, keys) {
  if (!keys.length) return;
  const db = await openDB(store);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    const os = tx.objectStore(store);
    keys.forEach((k) => os.delete(k));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbClear(store) {
  const db = await openDB(store);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export { openDB, idbGetAll, idbGet, idbPutMany, idbPut, idbDeleteMany, idbClear };
