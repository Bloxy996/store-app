import { API_KEY, APP_ID, BACKEND_URL, classifyKind } from './vaultConfig.js';
import { localCreateFile, localCreateFolder, localDeleteItem, localGetBlob, localGetContent, localGetMetadata, localListFolderTree, localListVaultContent, localMoveItem, localRenameItem, localTrashItem, localUntrashItem, localUpdateContent, localUploadBinary } from './localDrive.js';


// ---------------------------------------------------------------------------
// store backend relay (see server/README.md)
//
// The functions below used to call googleapis.com directly with a bearer
// token held in the browser. That token now lives server-side (as a
// refresh token, in an httpOnly session cookie) — the frontend calls this
// backend instead, with `credentials: 'include'` so the session cookie
// rides along, and the backend attaches a fresh Google access token on our
// behalf. `token` is still threaded through every function below for
// backward compatibility with every call site (App.jsx, useVaultSync.js,
// etc.) and to keep dispatching on isProxy(token) working unchanged — in
// backend-relay mode its value is just a truthy "signed in" marker, not a
// real bearer token (see hooks/useAuth.js).
// ---------------------------------------------------------------------------
const BACKEND_DRIVE_URL = `${BACKEND_URL}/api/drive`;


// File bytes come straight from Google with a short-lived access token from
// the backend, so they don't use up the host's transfer allowance. The relay
// routes are the fallback.
let access = null; // { token: Promise<string>, at }
const forgetAccessToken = () => {
  access = null;
};
function accessToken() {
  if (!access || Date.now() - access.at > 5 * 60 * 1000) {
    const token = fetch(`${BACKEND_URL}/auth/picker-token`, { credentials: 'include' }).then(async (res) => {
      if (!res.ok) throw new Error('Not signed in');
      return (await res.json()).accessToken;
    });
    token.catch(forgetAccessToken);
    access = { token, at: Date.now() };
  }
  return access.token;
}

// The Response for a file's content, or null if Google could not be asked.
async function downloadDirect(fileId, retry = true) {
  try {
    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`, {
      headers: { Authorization: `Bearer ${await accessToken()}` },
      cache: 'no-cache'
    });
    if (res.ok) return res;
    if (res.status !== 401 || !retry) return null;
    forgetAccessToken();
    return downloadDirect(fileId, false);
  } catch {
    return null;
  }
}


// --- Apps Script proxy support -------------------------------------------
// token is either a bearer-token string (direct Google OAuth, existing
// behavior) or an { proxy: true, url, secret } object (Apps Script proxy).
// Each drive*() function below branches on this. With the current
// google/appscript.gs deployment, proxy mode has the same Drive capabilities
// as backend sign-in: arbitrary file kinds, binary upload/download, moves,
// metadata, and permanent deletion of app-internal files.
function isProxy(token) {
  return !!(token && typeof token === 'object' && token.proxy);
}

function isLocal(token) {
  return !!(token && typeof token === 'object' && token.local);
}


async function proxyGet(token, params) {
  const url = new URL(token.url);
  Object.entries({ ...params, secret: token.secret }).forEach(([k, v]) => url.searchParams.set(k, v));
  const res = await fetch(url.toString());
  if (!res.ok) throw new Error(`Proxy request failed (${res.status})`);
  return res;
}


// Content-Type text/plain (not application/json) deliberately — it's a
// CORS-safelisted type, so the browser sends this as a "simple request"
// with no OPTIONS preflight. Apps Script doesn't answer preflights, so
// application/json here would silently fail cross-origin.
async function proxyPost(token, body) {
  const res = await fetch(token.url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ ...body, secret: token.secret })
  });
  if (!res.ok) throw new Error(`Proxy request failed (${res.status})`);
  const data = await res.json();
  if (data.error) throw new Error(data.error);
  return data;
}

async function proxyJson(res) {
  const data = await res.json();
  if (data.error) throw new Error(data.error);
  return data;
}

function bytesFromBase64(base64) {
  const binary = atob(base64 || '');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}


async function driveBrowseFolders(token, parentId) {
  const res = await proxyGet(token, { action: 'browse', parent: parentId || 'root' });
  const data = await proxyJson(res);
  return data.folders || [];
}


// For folders the browse action can never reach (chiefly anything under
// "Computers" — Drive's desktop-backup section has no browsing API at
// all). The user pastes a Drive folder URL or bare ID instead of
// navigating to it.
async function driveResolveFolder(token, idOrUrl) {
  const id = extractDriveFolderId(idOrUrl);
  const res = await proxyGet(token, { action: 'resolveFolder', id });
  return proxyJson(res); // { id, name }
}


function extractDriveFolderId(input) {
  const trimmed = input.trim();
  const fromPath = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (fromPath) return fromPath[1];
  const fromQuery = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (fromQuery) return fromQuery[1];
  return trimmed; // assume it's already a bare folder ID
}


function chunkArray(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}


function driveError(res, label) {
  const err = new Error(`${label} (${res.status})`);
  err.status = res.status;
  return err;
}


// Real vaults are almost always nested (subfolders for daily notes,
// attachments, etc). Drive's API has no recursive "in ancestors" query, so
// we BFS the folder tree ourselves, one level at a time. Different chunks
// *within* a level are independent queries, so they run concurrently —
// only levels themselves are sequential (a child folder can't be queried
// until its parent's id is known).
async function driveListFolderTree(token, rootFolderId) {
  if (isLocal(token)) return localListFolderTree(rootFolderId);
  if (isProxy(token)) {
    const res = await proxyGet(token, { action: 'listFolderTree', root: rootFolderId });
    return (await proxyJson(res)).folders || [];
  }
  // The BFS itself now runs server-side (server/src/driveClient.js) — same
  // logic, moved so the browser doesn't need a bearer token to drive it.
  const res = await fetch(`${BACKEND_DRIVE_URL}/folder-tree?root=${encodeURIComponent(rootFolderId)}`, {
    credentials: 'include'
  });
  if (!res.ok) throw driveError(res, 'Drive folder list failed');
  const data = await res.json();
  return data.folders || [];
}


// Lists every real file across the given folder ids in one
// pass — a single Drive query covers both kinds (rather than two separate
// listing round-trips), and chunks of folder ids are queried concurrently.
async function driveListVaultContentInFolders(token, folderIds) {
  if (isLocal(token)) return localListVaultContent(folderIds);
  if (isProxy(token)) {
    const res = await proxyGet(token, { action: 'listStoreFiles', folders: folderIds.join(',') });
    // The proxy returns Drive's metadata; classify here so .base,
    // .canvas, .vec, media and every other file kind keep their own editor.
    return ((await proxyJson(res)).files || []).map((f) => ({ ...f, kind: classifyKind(f.name, f.mimeType) }));
  }
  // Any real file (notes, images, video, audio, PDFs, zips, whatever) syncs
  // now — only Google's native app types (Docs/Sheets/Slides/etc, which
  // have no downloadable bytes via alt=media in the format this app wants)
  // and folders (handled by the separate folder-tree listing) are excluded.
  // Query construction/pagination moved server-side (driveClient.js); the
  // frontend just hands over the folder ids to search.
  const res = await fetch(`${BACKEND_DRIVE_URL}/vault-content?folders=${encodeURIComponent(folderIds.join(','))}`, {
    credentials: 'include'
  });
  if (!res.ok) throw driveError(res, 'Drive list failed');
  const data = await res.json();
  return (data.files || []).map((f) => ({
    ...f,
    kind: classifyKind(f.name, f.mimeType)
  }));
}


// Returns the full vault contents: every subfolder record, and every
// file across the root + all subfolders.
async function driveListVaultFiles(token, rootFolderId) {
  const folders = await driveListFolderTree(token, rootFolderId);
  const folderIds = [rootFolderId, ...folders.map((f) => f.id)];
  const files = await driveListVaultContentInFolders(token, folderIds);
  return { folders, files };
}


async function driveGetFileContent(token, fileId) {
  if (isLocal(token)) return localGetContent(fileId);
  if (isProxy(token)) {
    const res = await proxyGet(token, { action: 'getContent', id: fileId });
    const text = await res.text();
    // The script answers 200 either way: file content is text/plain, a
    // failure is JSON `{ error }` (or Google's HTML error page).
    const type = res.headers.get('content-type') || '';
    if (type.includes('text/html')) throw new Error('Proxy request failed');
    if (type.includes('json')) {
      let error = null;
      try {
        error = JSON.parse(text)?.error;
      } catch {
        // not an error reply
      }
      if (error) throw new Error(String(error));
    }
    return text;
  }
  const res = (await downloadDirect(fileId)) || (await fetch(`${BACKEND_DRIVE_URL}/file/${fileId}/content`, { credentials: 'include' }));
  if (!res.ok) throw driveError(res, 'Drive fetch failed');
  return res.text();
}


async function driveGetFileMetadata(token, fileId) {
  if (isLocal(token)) return localGetMetadata(fileId);
  if (isProxy(token)) {
    try {
      return await proxyJson(await proxyGet(token, { action: 'getMetadata', id: fileId }));
    } catch (err) {
      // Older Apps Script deployments predate metadata. Keep their legacy
      // behavior (no fast-path timestamp) instead of breaking every save.
      if (err.message === 'unknown action') return { id: fileId };
      throw err;
    }
  }
  const res = await fetch(`${BACKEND_DRIVE_URL}/file/${fileId}/metadata`, { credentials: 'include' });
  if (!res.ok) throw driveError(res, 'Drive metadata fetch failed');
  return res.json();
}


// Runs fn over items, `limit` at a time, and returns the results in order.
async function mapInOrder(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// Same request as above, but returns a Blob — used for images, which are
// fetched on demand only (see the constant comment on FETCH_CONCURRENCY).
async function driveGetFileBlob(token, fileId) {
  if (isLocal(token)) return localGetBlob(fileId);
  if (isProxy(token)) {
    // Apps Script responses are size-limited, so binary files arrive in
    // ranged base64 parts and are reassembled here. Four MiB keeps each
    // response comfortably small while limiting round trips.
    const chunkBytes = 4 * 1024 * 1024;
    const readPart = async (start, end) => {
      const data = await proxyJson(await proxyGet(token, { action: 'getBlobRange', id: fileId, start, end }));
      return { ...data, bytes: bytesFromBase64(data.base64) };
    };
    const metadata = await driveGetFileMetadata(token, fileId).catch(() => null);
    const knownSize = Number(metadata?.size) || 0;
    if (metadata?.size !== undefined && Number(metadata.size) === 0) return new Blob([], { type: metadata.mimeType || '' });
    let first;
    try {
      first = await readPart(0, chunkBytes - 1);
    } catch (err) {
      if (err.message !== 'unknown action') throw err;
      // Older deployments only have the whole-file binary endpoint.
      const legacy = await proxyJson(await proxyGet(token, { action: 'getBlob', id: fileId }));
      return new Blob([bytesFromBase64(legacy.base64)], { type: legacy.mimeType });
    }
    if (knownSize && first.size && Number(first.size) !== knownSize) {
      throw new Error('Drive fetch failed (file changed while downloading)');
    }
    const total = knownSize || Number(first.size) || first.bytes.length;
    const parts = new Array(Math.max(1, Math.ceil(total / chunkBytes)));
    parts[0] = first.bytes;
    if (total > chunkBytes) {
      const starts = [];
      for (let at = chunkBytes; at < total; at += chunkBytes) starts.push(at);
      const rest = await mapInOrder(starts, 3, (at) => readPart(at, Math.min(at + chunkBytes, total) - 1));
      rest.forEach((part, i) => {
        if ((first.etag && part.etag && part.etag !== first.etag) || (first.size && part.size && part.size !== first.size)) {
          throw new Error('Drive fetch failed (file changed while downloading)');
        }
        parts[i + 1] = part.bytes;
      });
    }
    return new Blob(parts.filter(Boolean), { type: first.mimeType });
  }
  const direct = await downloadDirect(fileId);
  if (direct) return direct.blob();
  const blobUrl = `${BACKEND_DRIVE_URL}/file/${fileId}/blob`;
  const res = await fetch(blobUrl, { credentials: 'include' });
  // A large file comes back as 413 with its size (the host refuses big
  // responses); it is then fetched in Range parts and put back together.
  if (res.status === 413) {
    const { size, partBytes } = await res.json().catch(() => ({}));
    if (!size || !partBytes) throw driveError(res, 'Drive fetch failed');
    const starts = [];
    for (let at = 0; at < size; at += partBytes) starts.push(at);
    let type = '';
    let revision = null;
    const changed = () => new Error('Drive fetch failed (file changed while downloading)');
    const parts = await mapInOrder(starts, 3, async (at) => {
      const part = await fetch(blobUrl, {
        credentials: 'include',
        headers: { Range: `bytes=${at}-${Math.min(at + partBytes, size) - 1}` }
      });
      if (part.status !== 206) throw driveError(part, 'Drive fetch failed');
      // Every part must belong to the same file: same total size, and the
      // same ETag when Drive sends one. Otherwise the file was replaced on
      // Drive mid-download and the parts would not fit together.
      const total = Number((part.headers.get('Content-Range') || '').split('/')[1]);
      if (total !== size) throw changed();
      const etag = part.headers.get('ETag') || '';
      if (revision === null) revision = etag;
      else if (etag !== revision) throw changed();
      const blob = await part.blob();
      type = type || blob.type;
      return blob;
    });
    return new Blob(parts, { type });
  }
  if (!res.ok) throw driveError(res, 'Drive fetch failed');
  return res.blob();
}


async function driveUpdateFileContent(token, fileId, content) {
  if (isLocal(token)) return localUpdateContent(fileId, content);
  if (isProxy(token)) {
    return proxyPost(token, { action: 'updateContent', id: fileId, content });
  }
  const res = await fetch(`${BACKEND_DRIVE_URL}/file/${fileId}/content`, {
    method: 'PATCH',
    credentials: 'include',
    headers: { 'Content-Type': 'text/markdown' },
    body: content
  });
  if (!res.ok) throw driveError(res, 'Drive save failed');
  return res.json();
}


// `ext`/`mimeType` default to plain markdown notes; database creation passes
// ext='base', mimeType='application/json' so the same multipart-upload
// plumbing (and the same proxy action) can create either page kind. The
// extension is decided here, never inside the proxy.
async function driveCreateFile(token, folderId, rawName, content = '', ext = 'md', mimeType = 'text/markdown') {
  const suffix = `.${ext}`;
  const name = rawName.toLowerCase().endsWith(suffix) ? rawName : `${rawName}${suffix}`;
  if (isLocal(token)) return localCreateFile(folderId, name, content, mimeType);
  if (isProxy(token)) {
    return proxyPost(token, { action: 'createFile', folderId, name, content, mimeType });
  }
  // The multipart request body is now assembled server-side
  // (driveClient.js's createFile) — the browser just sends the plain
  // fields it wants written.
  const res = await fetch(`${BACKEND_DRIVE_URL}/file`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ folderId, name, content, mimeType })
  });
  if (!res.ok) throw driveError(res, 'Drive create failed');
  return res.json();
}


// Uploads an arbitrary local File/Blob (used by the sidebar's "Upload
// files" action) preserving its real MIME type and bytes exactly — unlike
// driveCreateFile above, which writes UTF-8 text.

async function driveUploadBinary(token, folderId, file) {
  if (isLocal(token)) return localUploadBinary(folderId, file);
  const mimeType = file.type || 'application/octet-stream';
  // Bytes go straight to Google through a one-time upload URL: the host
  // limits both the size of a request and the total that passes through it.
  // Apps Script opens the same kind of Drive session without exposing its
  // OAuth token; the URL itself authorizes only this upload.
  let url;
  if (isProxy(token)) {
    ({ url } = await proxyPost(token, {
      action: 'startUpload',
      folderId,
      name: file.name,
      mimeType,
      size: file.size,
      origin: window.location.origin
    }));
  } else {
    const session = await fetch(`${BACKEND_DRIVE_URL}/file/upload-session`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folderId, name: file.name, mimeType, size: file.size })
    });
    if (!session.ok) throw driveError(session, 'Drive upload failed');
    ({ url } = await session.json());
  }
  const put = await fetch(url, { method: 'PUT', headers: { 'Content-Type': mimeType }, body: file });
  if (!put.ok) throw driveError(put, 'Drive upload failed');
  return put.json();
}


async function driveCreateFolder(token, parentId, name) {
  if (isLocal(token)) return localCreateFolder(parentId, name);
  if (isProxy(token)) {
    return proxyPost(token, { action: 'createFolder', parentId, name });
  }
  const res = await fetch(`${BACKEND_DRIVE_URL}/folder`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ parentId, name })
  });
  if (!res.ok) throw driveError(res, 'Drive folder create failed');
  return res.json();
}


// Renames a file or folder (metadata-only PATCH — content untouched).
async function driveRenameItem(token, id, newName) {
  if (isLocal(token)) return localRenameItem(id, newName);
  if (isProxy(token)) {
    return proxyPost(token, { action: 'rename', id, newName });
  }
  const res = await fetch(`${BACKEND_DRIVE_URL}/item/${id}/rename`, {
    method: 'PATCH',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: newName })
  });
  if (!res.ok) throw driveError(res, 'Drive rename failed');
  return res.json();
}


// Moves a file or folder to a new parent folder — powers drag-and-drop
// reorganization in the sidebar.
async function driveMoveItem(token, id, newParentId, oldParentId) {
  if (isLocal(token)) return localMoveItem(id, newParentId);
  if (isProxy(token)) {
    return proxyPost(token, { action: 'move', id, newParentId, oldParentId });
  }
  const res = await fetch(`${BACKEND_DRIVE_URL}/item/${id}/move`, {
    method: 'PATCH',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ newParentId, oldParentId })
  });
  if (!res.ok) throw driveError(res, 'Drive move failed');
  return res.json();
}


// Moves a file or folder to Drive's trash (recoverable), rather than
// permanently deleting — matches what "Delete" does in Drive's own UI.
// Trashing a folder hides its contents from listings too; the app treats
// them as gone on the next sync without needing to trash each child.
async function driveTrashItem(token, id) {
  if (isLocal(token)) return localTrashItem(id);
  if (isProxy(token)) {
    return proxyPost(token, { action: 'trash', id });
  }
  const res = await fetch(`${BACKEND_DRIVE_URL}/item/${id}/trash`, {
    method: 'PATCH',
    credentials: 'include'
  });
  if (!res.ok) throw driveError(res, 'Drive delete failed');
  return res.json();
}


// Permanently deletes a file. Only use for internal files already confirmed
// unreferenced: unlike driveTrashItem there is no recovery copy in Drive.
async function driveDeleteItem(token, id) {
  if (isLocal(token)) return localDeleteItem(id);
  if (isProxy(token)) {
    return proxyPost(token, { action: 'delete', id });
  }
  const res = await fetch(`${BACKEND_DRIVE_URL}/item/${id}`, {
    method: 'DELETE',
    credentials: 'include'
  });
  if (res.status === 404) return { deleted: true, already: true };
  if (!res.ok) throw driveError(res, 'Drive permanent delete failed');
  return res.json();
}


// Undo for driveTrashItem. In proxy mode this needs the `untrash` action
// from the current google/appscript.gs; an older deployed script answers
// "unknown action", surfaced here as an error.
async function driveUntrashItem(token, id) {
  if (isLocal(token)) return localUntrashItem(id);
  if (isProxy(token)) {
    return proxyPost(token, { action: 'untrash', id });
  }
  const res = await fetch(`${BACKEND_DRIVE_URL}/item/${id}/untrash`, {
    method: 'PATCH',
    credentials: 'include'
  });
  if (!res.ok) throw driveError(res, 'Drive restore failed');
  return res.json();
}

// ---------------------------------------------------------------------------
// Google Picker (vault folder selection)
// ---------------------------------------------------------------------------
function loadScriptOnce(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = resolve;
    s.onerror = reject;
    document.head.appendChild(s);
  });
}


async function ensurePickerLoaded() {
  if (!window.gapi) await loadScriptOnce('https://apis.google.com/js/api.js');
  await new Promise((resolve) => window.gapi.load('picker', resolve));
}


// The Picker widget makes its own calls straight to Google, not through
// driveApi's backend relay, so it needs a real bearer token — minted
// on demand from the refresh token the backend holds, and used here only
// in memory for as long as the Picker is open. The `token` param is kept
// (App.jsx still gates on it/isProxy(token) before calling this) but is no
// longer what's actually handed to the Picker.
async function fetchPickerAccessToken() {
  const res = await fetch(`${BACKEND_URL}/auth/picker-token`, { credentials: 'include' });
  if (!res.ok) throw driveError(res, 'Could not get a Picker token');
  const data = await res.json();
  return data.accessToken;
}


async function openFolderPicker(token) {
  await ensurePickerLoaded();
  const accessToken = await fetchPickerAccessToken();
  return new Promise((resolve) => {
    const view = new window.google.picker.DocsView(window.google.picker.ViewId.FOLDERS)
      .setSelectFolderEnabled(true)
      .setIncludeFolders(true);
    const builder = new window.google.picker.PickerBuilder()
      .setOAuthToken(accessToken)
      .addView(view)
      .setTitle('Select your store folder')
      .setCallback((data) => {
        if (data.action === window.google.picker.Action.PICKED) {
          const doc = data.docs[0];
          resolve({ id: doc.id, name: doc.name });
        } else if (data.action === window.google.picker.Action.CANCEL) {
          resolve(null);
        }
      });
    if (API_KEY) builder.setDeveloperKey(API_KEY);
    if (APP_ID) builder.setAppId(APP_ID);
    builder.build().setVisible(true);
  });
}

export { forgetAccessToken, isProxy, isLocal, proxyGet, proxyPost, driveBrowseFolders, driveResolveFolder, extractDriveFolderId, chunkArray, driveError, driveListFolderTree, driveListVaultContentInFolders, driveListVaultFiles, driveGetFileContent, driveGetFileMetadata, driveGetFileBlob, driveUpdateFileContent, driveCreateFile, driveUploadBinary, driveCreateFolder, driveRenameItem, driveMoveItem, driveTrashItem, driveDeleteItem, driveUntrashItem, loadScriptOnce, ensurePickerLoaded, openFolderPicker };
