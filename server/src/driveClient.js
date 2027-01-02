// Server-side counterpart to src/lib/driveApi.js's old direct-OAuth
// branch. Logic is intentionally a straight port — same query shapes, same
// pagination, same supportsAllDrives handling — so behavior doesn't shift
// as part of moving where it runs. See driveApi.js for the reasoning
// comments on DRIVE_ALL_DRIVES / the folder-tree BFS / etc.; not repeated
// here to avoid the two copies drifting out of sync in wording only.

const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';
const DRIVE_ALL_DRIVES = 'supportsAllDrives=true&includeItemsFromAllDrives=true';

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

function authHeaders(accessToken, extra = {}) {
  return { Authorization: `Bearer ${accessToken}`, ...extra };
}

async function listFolderTree(accessToken, rootFolderId) {
  const allFolders = [];
  let frontier = [rootFolderId];
  while (frontier.length) {
    const chunks = chunkArray(frontier, 10);
    const chunkResults = await Promise.all(
      chunks.map(async (chunk) => {
        const parentClauses = chunk.map((id) => `'${id}' in parents`).join(' or ');
        const q = encodeURIComponent(`(${parentClauses}) and mimeType = 'application/vnd.google-apps.folder' and trashed = false`);
        const fields = encodeURIComponent('files(id,name,parents),nextPageToken');
        let pageToken = '';
        const found = [];
        do {
          const url = `${DRIVE_FILES_URL}?q=${q}&fields=${fields}&pageSize=1000&${DRIVE_ALL_DRIVES}${
            pageToken ? `&pageToken=${pageToken}` : ''
          }`;
          const res = await fetch(url, { headers: authHeaders(accessToken) });
          if (!res.ok) throw driveError(res, 'Drive folder list failed');
          const data = await res.json();
          found.push(...(data.files || []));
          pageToken = data.nextPageToken || '';
        } while (pageToken);
        return found;
      })
    );
    const nextFrontier = [];
    chunkResults.flat().forEach((f) => {
      allFolders.push(f);
      nextFrontier.push(f.id);
    });
    frontier = nextFrontier;
  }
  return allFolders;
}

async function listVaultContentInFolders(accessToken, folderIds) {
  const chunks = chunkArray(folderIds, 10);
  const chunkResults = await Promise.all(
    chunks.map(async (chunk) => {
      const parentClauses = chunk.map((id) => `'${id}' in parents`).join(' or ');
      const q = encodeURIComponent(`(${parentClauses}) and trashed = false and not mimeType contains 'vnd.google-apps'`);
      const fields = encodeURIComponent('files(id,name,modifiedTime,parents,mimeType,size),nextPageToken');
      let pageToken = '';
      const found = [];
      do {
        const url = `${DRIVE_FILES_URL}?q=${q}&fields=${fields}&pageSize=1000&orderBy=name&${DRIVE_ALL_DRIVES}${
          pageToken ? `&pageToken=${pageToken}` : ''
        }`;
        const res = await fetch(url, { headers: authHeaders(accessToken) });
        if (!res.ok) throw driveError(res, 'Drive list failed');
        const data = await res.json();
        found.push(...(data.files || []));
        pageToken = data.nextPageToken || '';
      } while (pageToken);
      return found;
    })
  );
  return chunkResults.flat();
}

async function getFileContent(accessToken, fileId) {
  const res = await fetch(`${DRIVE_FILES_URL}/${fileId}?alt=media&${DRIVE_ALL_DRIVES}`, { headers: authHeaders(accessToken) });
  if (!res.ok) throw driveError(res, 'Drive fetch failed');
  return res.text();
}

async function getFileMetadata(accessToken, fileId) {
  const fields = encodeURIComponent('id,name,modifiedTime,parents');
  const res = await fetch(`${DRIVE_FILES_URL}/${fileId}?fields=${fields}&${DRIVE_ALL_DRIVES}`, { headers: authHeaders(accessToken) });
  if (!res.ok) throw driveError(res, 'Drive metadata fetch failed');
  return res.json();
}

// Returns the raw Response so the route can stream bytes + content-type
// straight through without buffering the whole file in memory twice.
// `ifNoneMatch` (the browser's own conditional-GET header, forwarded by
// the route) is passed straight through to Drive's media endpoint, which
// honors it the same way any HTTP server would — a 304 comes back with no
// body, so an unchanged asset (image/audio/video, see the route comment)
// never gets re-transferred OR re-decoded by the browser on a revisit,
// without this server needing to fetch/compare anything itself.
// `range` (a Range header value) asks Drive for part of the file; the reply
// is then a 206 with Content-Range.
async function getFileRaw(accessToken, fileId, ifNoneMatch, range) {
  const headers = authHeaders(accessToken, {
    ...(ifNoneMatch ? { 'If-None-Match': ifNoneMatch } : {}),
    ...(range ? { Range: range } : {})
  });
  const res = await fetch(`${DRIVE_FILES_URL}/${fileId}?alt=media&${DRIVE_ALL_DRIVES}`, { headers });
  if (!res.ok && res.status !== 304) throw driveError(res, 'Drive fetch failed');
  return res;
}

async function updateFileContent(accessToken, fileId, content, mimeType = 'text/markdown') {
  const res = await fetch(`${DRIVE_UPLOAD_URL}/${fileId}?uploadType=media&fields=id,name,modifiedTime&${DRIVE_ALL_DRIVES}`, {
    method: 'PATCH',
    headers: authHeaders(accessToken, { 'Content-Type': mimeType }),
    body: content
  });
  if (!res.ok) throw driveError(res, 'Drive save failed');
  return res.json();
}

async function createFile(accessToken, folderId, name, content, mimeType) {
  const metadata = { name, parents: [folderId], mimeType };
  const boundary = `vault-${Date.now()}`;
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${mimeType}\r\n\r\n` +
    `${content}\r\n` +
    `--${boundary}--`;
  const res = await fetch(`${DRIVE_UPLOAD_URL}?uploadType=multipart&fields=id,name,modifiedTime,parents&${DRIVE_ALL_DRIVES}`, {
    method: 'POST',
    headers: authHeaders(accessToken, { 'Content-Type': `multipart/related; boundary=${boundary}` }),
    body
  });
  if (!res.ok) throw driveError(res, 'Drive create failed');
  return res.json();
}

// Opens a Drive resumable upload and returns its one-time URL. The browser
// then PUTs the bytes straight to that URL, so a large file never passes
// through this server (Vercel refuses request bodies over about 4.5 MB).
// `origin` is the page's origin: Drive allows cross-origin PUTs to the
// session only from the Origin the session was opened with.
async function startUpload(accessToken, folderId, name, mimeType, size, origin) {
  const type = mimeType || 'application/octet-stream';
  const res = await fetch(`${DRIVE_UPLOAD_URL}?uploadType=resumable&fields=id,name,modifiedTime,parents,mimeType&${DRIVE_ALL_DRIVES}`, {
    method: 'POST',
    headers: authHeaders(accessToken, {
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': type,
      'X-Upload-Content-Length': String(size),
      // A caller that is not a browser (the Android companion) sends none.
      ...(origin ? { Origin: origin } : {})
    }),
    body: JSON.stringify({ name, parents: [folderId], mimeType: type })
  });
  if (!res.ok) throw driveError(res, 'Drive upload failed');
  const url = res.headers.get('location');
  if (!url) throw new Error('Drive returned no upload URL');
  return url;
}

// The metadata of a folder's direct child file with this exact name, or null.
async function findChildFile(accessToken, parentId, name) {
  const q = encodeURIComponent(`'${parentId}' in parents and name = '${name.replace(/['\\]/g, '\\$&')}' and trashed = false and not mimeType contains 'vnd.google-apps'`);
  const res = await fetch(`${DRIVE_FILES_URL}?q=${q}&fields=${encodeURIComponent('files(id,name,modifiedTime,parents,mimeType)')}&pageSize=1&${DRIVE_ALL_DRIVES}`, { headers: authHeaders(accessToken) });
  if (!res.ok) throw driveError(res, 'Drive file list failed');
  return (await res.json()).files?.[0] || null;
}

async function createFolder(accessToken, parentId, name) {
  const res = await fetch(`${DRIVE_FILES_URL}?fields=id,name,parents&${DRIVE_ALL_DRIVES}`, {
    method: 'POST',
    headers: authHeaders(accessToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ name, parents: [parentId], mimeType: 'application/vnd.google-apps.folder' })
  });
  if (!res.ok) throw driveError(res, 'Drive folder create failed');
  return res.json();
}

// The id of a folder's child folder with this name, made if there is none.
async function ensureChildFolder(accessToken, parentId, name) {
  const q = encodeURIComponent(`'${parentId}' in parents and name = '${name.replace(/['\\]/g, '\\$&')}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`);
  const res = await fetch(`${DRIVE_FILES_URL}?q=${q}&fields=${encodeURIComponent('files(id)')}&pageSize=1&${DRIVE_ALL_DRIVES}`, { headers: authHeaders(accessToken) });
  if (!res.ok) throw driveError(res, 'Drive folder list failed');
  const found = (await res.json()).files?.[0]?.id;
  return found || (await createFolder(accessToken, parentId, name)).id;
}

async function renameItem(accessToken, id, newName) {
  const res = await fetch(`${DRIVE_FILES_URL}/${id}?fields=id,name,modifiedTime&${DRIVE_ALL_DRIVES}`, {
    method: 'PATCH',
    headers: authHeaders(accessToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ name: newName })
  });
  if (!res.ok) throw driveError(res, 'Drive rename failed');
  return res.json();
}

async function moveItem(accessToken, id, newParentId, oldParentId) {
  const res = await fetch(
    `${DRIVE_FILES_URL}/${id}?addParents=${newParentId}&removeParents=${oldParentId}&fields=id,parents&${DRIVE_ALL_DRIVES}`,
    { method: 'PATCH', headers: authHeaders(accessToken) }
  );
  if (!res.ok) throw driveError(res, 'Drive move failed');
  return res.json();
}

async function setTrashed(accessToken, id, trashed) {
  const res = await fetch(`${DRIVE_FILES_URL}/${id}?${DRIVE_ALL_DRIVES}`, {
    method: 'PATCH',
    headers: authHeaders(accessToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ trashed })
  });
  if (!res.ok) throw driveError(res, trashed ? 'Drive delete failed' : 'Drive restore failed');
  return res.json();
}

const trashItem = (accessToken, id) => setTrashed(accessToken, id, true);
// Permanent delete is reserved for app-internal files already known to be
// unreferenced (orphaned spark attachments). Normal user-facing deletes use
// trashItem so Drive can restore them.
async function deleteItem(accessToken, id) {
  const res = await fetch(`${DRIVE_FILES_URL}/${id}?${DRIVE_ALL_DRIVES}`, {
    method: 'DELETE',
    headers: authHeaders(accessToken)
  });
  if (!res.ok) throw driveError(res, 'Drive permanent delete failed');
}
// Undo for a delete: takes the item (and, for a folder, its contents) back
// out of Drive's trash.
const untrashItem = (accessToken, id) => setTrashed(accessToken, id, false);

// --- multi-drive (drives.js) ---
async function driveJson(accessToken, url, label, method = 'GET', body) {
  const res = await fetch(url, {
    method,
    headers: authHeaders(accessToken, body ? { 'Content-Type': 'application/json' } : {}),
    body: body && JSON.stringify(body)
  });
  if (!res.ok) {
    const err = driveError(res, label);
    err.reason = (await res.json().catch(() => null))?.error?.message;
    throw err;
  }
  return res.json();
}

const fileUrl = (id, query) => `${DRIVE_FILES_URL}/${id}?${query}&${DRIVE_ALL_DRIVES}`;

const accountEmail = async (accessToken) =>
  (await driveJson(accessToken, 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', 'Drive account failed')).user.emailAddress;

const getFolderAssignment = (accessToken, id) => driveJson(accessToken, fileUrl(id, 'fields=parents,properties'), 'Drive folder read failed');

const getOwnership = (accessToken, id) => driveJson(accessToken, fileUrl(id, 'fields=parents,owners(emailAddress)'), 'Drive file read failed');

const sharedKey = (email) => `shared:${email}`;

// A null value removes a property.
const setFolderAssignment = (accessToken, id, drive) =>
  driveJson(accessToken, fileUrl(id, 'fields=id'), 'Drive folder update failed', 'PATCH', {
    // The per-account mark stays, so removing a drive finds every folder it was given.
    properties: { storeDrive: drive, storeAssigned: drive && '1', ...(drive && drive !== 'main' && { [sharedKey(drive)]: '1' }) }
  });

// Other collaborators can read properties: don't keep a removed address.
const clearSharedMark = (accessToken, id, email) =>
  driveJson(accessToken, fileUrl(id, 'fields=id'), 'Drive folder update failed', 'PATCH', { properties: { [sharedKey(email)]: null } });

async function listFoldersWith(accessToken, key) {
  const q = encodeURIComponent(`properties has { key='${key.replace(/['\\]/g, '\\$&')}' and value='1' } and trashed = false`);
  const url = `${DRIVE_FILES_URL}?q=${q}&fields=${encodeURIComponent('nextPageToken,files(id,properties)')}&pageSize=1000&${DRIVE_ALL_DRIVES}`;
  const files = [];
  let page = '';
  do {
    const data = await driveJson(accessToken, page ? `${url}&pageToken=${encodeURIComponent(page)}` : url, 'Drive folder list failed');
    files.push(...(data.files || []));
    page = data.nextPageToken;
  } while (page);
  return files;
}
const listAssignedFolders = (accessToken) => listFoldersWith(accessToken, 'storeAssigned');
const listSharedFolders = (accessToken, email) => listFoldersWith(accessToken, sharedKey(email));

async function unshare(accessToken, id, email) {
  const { permissions = [] } = await driveJson(accessToken, fileUrl(`${id}/permissions`, 'fields=permissions(id,emailAddress)'), 'Drive sharing read failed');
  const found = permissions.find((p) => p.emailAddress?.toLowerCase() === email.toLowerCase());
  if (!found) return;
  const res = await fetch(fileUrl(`${id}/permissions/${found.id}`, ''), { method: 'DELETE', headers: authHeaders(accessToken) });
  if (!res.ok) throw driveError(res, 'Drive unsharing failed');
}

const shareWith = (accessToken, id, email, extra = {}) =>
  driveJson(accessToken, `${DRIVE_FILES_URL}/${id}/permissions?sendNotificationEmail=${!!extra.pendingOwner}&supportsAllDrives=true`, 'Drive sharing failed', 'POST', {
    type: 'user', role: 'writer', emailAddress: email, ...extra
  });

// Workspace accounts transfer directly. Personal ones refuse that and need both
// halves: the owner offers, the new owner accepts.
async function transferOwnership(ownerToken, targetToken, id, targetEmail) {
  const direct = `${DRIVE_FILES_URL}/${id}/permissions?transferOwnership=true&supportsAllDrives=true`;
  try {
    await driveJson(ownerToken, direct, 'Drive ownership transfer failed', 'POST', { type: 'user', role: 'owner', emailAddress: targetEmail });
    return;
  } catch (err) {
    if (err.status !== 400 && err.status !== 403) throw err;
  }
  const permission = await shareWith(ownerToken, id, targetEmail, { pendingOwner: true });
  await driveJson(targetToken, `${DRIVE_FILES_URL}/${id}/permissions/${permission.id}?transferOwnership=true`, 'Drive ownership transfer failed', 'PATCH', { role: 'owner' });
}

export {
  accountEmail,
  getFolderAssignment,
  getOwnership,
  setFolderAssignment,
  listAssignedFolders,
  listSharedFolders,
  clearSharedMark,
  unshare,
  shareWith,
  transferOwnership,
  listFolderTree,
  listVaultContentInFolders,
  getFileContent,
  getFileMetadata,
  getFileRaw,
  updateFileContent,
  createFile,
  findChildFile,
  startUpload,
  createFolder,
  ensureChildFolder,
  renameItem,
  moveItem,
  trashItem,
  untrashItem,
  deleteItem
};
