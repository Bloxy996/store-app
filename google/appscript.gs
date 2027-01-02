/**
 * store Drive Proxy
 * ------------------
 * Deploy this as a Web App ("Execute as: Me", "Who has access: Anyone").
 * It runs under YOUR (personal) Google identity, so it already has
 * permission to read/write your Drive — visitors never need their own
 * Google OAuth grant.
 *
 * Whenever you edit this file, you must push a new version for the
 * change to reach your live URL: Deploy → Manage deployments → Edit
 * (pencil) → Version: New version → Deploy.
 *
 * Security: the shared secret is the key to everything this script can do
 * in Drive. Phone linking does not hand that secret to the phone: it makes
 * a separate random key that can use only the phone routes below. Signing
 * out of proxy mode in the web app revokes those phone keys.
 */

function setSecret() {
  PropertiesService.getScriptProperties().setProperty('STORE_SECRET', 'YOUR_SECRET_HERE');
}

// Run this once manually (select it in the function dropdown → Run) the
// first time you deploy, or any time you see a permissions error — it
// forces the authorization dialog to appear so you can approve it. A
// deployed Web App can never show that dialog itself.
function authorize_() {
  DriveApp.getRootFolder();
  UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/about?fields=user', {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });
}

function getSecret_() {
  return PropertiesService.getScriptProperties().getProperty('STORE_SECRET');
}

function authOk_(secret) {
  const stored = getSecret_();
  return !!stored && !!secret && secret === stored;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

const IMAGE_RE = /\.(png|jpe?g|gif|webp|svg|bmp)$/i;
const FILE_ID_RE = /^[\w-]{10,100}$/;
const SPARK_ATTACHMENTS_FOLDER_NAME = 'spark-attachments';
const SPARK_INBOX_PREFIX = 'spark-inbox-';
const TASKS_FILE_NAME = 'tasks.json';
const SPECIAL_NOTES_FILE_NAME = 'special-notes.json';
const PHONE_MAX_SPARKS_PER_CALL = 500;
const PHONE_MAX_TEXT = 20000;
const PHONE_MAX_FILES_PER_SPARK = 20;
const PHONE_MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

function doGet(e) {
  try {
    const p = e.parameter || {};
    if (!authOk_(p.secret)) return json_({ error: 'unauthorized' });

    switch (p.action) {
      case 'ping':
        return json_({ ok: true, version: 2 });
      case 'listFolderTree':
        return json_({ folders: listFolderTree_(p.root) });
      case 'listStoreFiles':
        return json_({ files: listStoreFiles_((p.folders || '').split(',').filter(Boolean)) });
      case 'getContent':
        return getContent_(p.id);
      case 'getBlob':
        return json_(getBlobBase64_(p.id));
      case 'getBlobRange':
        return json_(getBlobRangeBase64_(p.id, Number(p.start), Number(p.end)));
      case 'getMetadata':
        return json_(getMetadata_(p.id));
      case 'browse':
        return json_({ folders: browseFolders_(p.parent || 'root') });
      case 'resolveFolder':
        return json_(resolveFolder_(p.id));
      default:
        return json_({ error: 'unknown action' });
    }
  } catch (err) {
    return json_({ error: String(err) });
  }
}

function doPost(e) {
  try {
    const body = JSON.parse((e.postData && e.postData.contents) || '{}');
    // Phone keys authenticate inside handlePhone_; they deliberately do not
    // carry or reveal the master shared secret.
    if (body.action === 'phone') return json_(handlePhone_(body));
    if (!authOk_(body.secret)) return json_({ error: 'unauthorized' });

    switch (body.action) {
      case 'createFile':
        return json_(createFile_(body.folderId, body.name, body.content || '', body.mimeType));
      case 'createFolder':
        return json_(createFolder_(body.parentId, body.name));
      case 'updateContent':
        return json_(updateContent_(body.id, body.content || '', body.mimeType));
      case 'rename':
        return json_(renameItem_(body.id, body.newName));
      case 'move':
        return json_(moveItem_(body.id, body.newParentId, body.oldParentId));
      case 'trash':
        return json_(trashItem_(body.id));
      case 'untrash':
        return json_(Drive.Files.update({ trashed: false }, body.id, null, { fields: 'id,name,trashed,modifiedTime', supportsAllDrives: true }));
      case 'delete':
        return json_(deleteItem_(body.id));
      case 'startUpload':
        return json_({ url: startUploadUrl_(body.folderId, body.name, body.mimeType, Number(body.size), body.origin || '') });
      case 'createPhoneLink':
        return json_(createPhoneLink_(body.folderId, body.sparkFileId));
      case 'revokePhoneLinks':
        return json_(revokePhoneLinks_());
      case 'checkLinks':
        return json_({ results: checkLinks_(body.urls) });
      default:
        return json_({ error: 'unknown action' });
    }
  } catch (err) {
    return json_({ error: String(err) });
  }
}

// ---------------------------------------------------------------------------
// Drive operations (Advanced Drive Service — mirrors the Drive v3 REST API
// calls store already makes, so behavior matches what it expects)
// ---------------------------------------------------------------------------

// Every list/get/create/update call below sets these three so Shared Drive
// content (e.g. a drive called "Laptops") is visible, not just My Drive.
// corpora: 'allDrives' is what makes an explicit parent-folder query reach
// into Shared Drives at all; supportsAllDrives + includeItemsFromAllDrives
// are required alongside it by the API.
const ALL_DRIVES_PARAMS = {
  supportsAllDrives: true,
  includeItemsFromAllDrives: true,
  corpora: 'allDrives'
};

function cleanId_(id) {
  const text = String(id || '');
  if (!FILE_ID_RE.test(text)) throw new Error('Bad Drive file id');
  return text;
}

function escapeQuery_(text) {
  return String(text || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function chunk_(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function listFolderTree_(rootId) {
  const out = [];
  let frontier = [rootId];
  while (frontier.length) {
    const next = [];
    chunk_(frontier, 10).forEach((chunk) => {
      const parents = chunk.map((id) => `'${id}' in parents`).join(' or ');
      const q = `(${parents}) and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
      let pageToken = null;
      do {
        const res = Drive.Files.list(
          Object.assign({ q, fields: 'files(id,name,parents),nextPageToken', pageSize: 1000, pageToken }, ALL_DRIVES_PARAMS)
        );
        (res.files || []).forEach((f) => {
          out.push(f);
          next.push(f.id);
        });
        pageToken = res.nextPageToken || null;
      } while (pageToken);
    });
    frontier = next;
  }
  return out;
}

// Every real file in the vault syncs in proxy mode exactly as it does with
// Google sign-in. Only Google's native app types are excluded: they have no
// downloadable bytes in the formats store edits.
function listStoreFiles_(folderIds) {
  const out = [];
  chunk_(folderIds.filter(Boolean), 10).forEach((chunk) => {
    const parents = chunk.map((id) => `'${id}' in parents`).join(' or ');
    const q = `(${parents}) and trashed = false and not mimeType contains 'vnd.google-apps'`;
    let pageToken = null;
    do {
      const res = Drive.Files.list(
        Object.assign(
          {
            q,
            fields: 'files(id,name,modifiedTime,parents,mimeType,size),nextPageToken',
            pageSize: 1000,
            orderBy: 'name',
            pageToken
          },
          ALL_DRIVES_PARAMS
        )
      );
      (res.files || []).forEach((f) => out.push(f));
      pageToken = res.nextPageToken || null;
    } while (pageToken);
  });
  return out;
}

// Drive.Files.get(id, {alt:'media'}) via the Advanced Service is flaky for
// non-JSON content (i.e. every note) — it can throw an HttpResponseException
// even on a genuine 200, with the real file content embedded in the
// exception's message. DriveApp — Apps Script's built-in, non-"Advanced"
// Drive service — doesn't have that bug and needs no extra OAuth scope
// beyond the Drive access this project already has.
function getContent_(id) {
  const blob = DriveApp.getFileById(cleanId_(id)).getBlob();
  return ContentService.createTextOutput(blob.getDataAsString('UTF-8')).setMimeType(ContentService.MimeType.TEXT);
}

function getBlobBase64_(id) {
  const blob = DriveApp.getFileById(cleanId_(id)).getBlob();
  return { base64: Utilities.base64Encode(blob.getBytes()), mimeType: blob.getContentType() };
}

function driveFetch_(url, options) {
  const res = UrlFetchApp.fetch(url, Object.assign({}, options || {}, {
    headers: Object.assign({ Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, (options && options.headers) || {}),
    muteHttpExceptions: true,
    followRedirects: !(options && options.followRedirects === false)
  }));
  const code = res.getResponseCode();
  if (code >= 400) throw new Error(`Drive request failed (${code})`);
  return res;
}

// Binary downloads are ranged: an Apps Script response cannot carry a large
// video as one base64 string. The browser asks for small parts and joins
// them back into one Blob.
function getBlobRangeBase64_(id, start, end) {
  id = cleanId_(id);
  start = Math.max(0, Math.floor(Number(start) || 0));
  end = Math.max(start, Math.floor(Number(end) || start));
  const res = driveFetch_(`https://www.googleapis.com/drive/v3/files/${id}?alt=media&supportsAllDrives=true`, {
    headers: { Range: `bytes=${start}-${end}` }
  });
  const headers = res.getAllHeaders();
  const range = headers['Content-Range'] || headers['content-range'] || '';
  const total = Number(String(range).split('/')[1]) || null;
  return {
    base64: Utilities.base64Encode(res.getBlob().getBytes()),
    mimeType: res.getBlob().getContentType(),
    etag: headers.ETag || headers.etag || '',
    start,
    end: start + res.getBlob().getBytes().length - 1,
    size: total
  };
}

function getMetadata_(id) {
  return Drive.Files.get(cleanId_(id), {
    fields: 'id,name,modifiedTime,parents,mimeType,size,trashed',
    supportsAllDrives: true
  });
}

function createFile_(folderId, name, content, mimeType) {
  const type = mimeType || 'text/markdown';
  const resource = { name, parents: [folderId], mimeType: type };
  const blob = Utilities.newBlob(content, type, name);
  return Drive.Files.create(resource, blob, { fields: 'id,name,modifiedTime,parents,mimeType,size', supportsAllDrives: true });
}

function createFolder_(parentId, name) {
  const resource = { name, parents: [parentId], mimeType: 'application/vnd.google-apps.folder' };
  return Drive.Files.create(resource, null, { fields: 'id,name,parents', supportsAllDrives: true });
}

function updateContent_(id, content, mimeType) {
  const existing = mimeType ? null : getMetadata_(id);
  const type = mimeType || (existing && existing.mimeType && !existing.mimeType.startsWith('application/vnd.google-apps') ? existing.mimeType : 'text/markdown');
  const blob = Utilities.newBlob(content, type);
  return Drive.Files.update({}, cleanId_(id), blob, { fields: 'id,name,modifiedTime,mimeType,size', supportsAllDrives: true });
}

function renameItem_(id, newName) {
  return Drive.Files.update({ name: newName }, cleanId_(id), null, { fields: 'id,name,modifiedTime', supportsAllDrives: true });
}

function moveItem_(id, newParentId, oldParentId) {
  return Drive.Files.update({}, cleanId_(id), null, {
    addParents: newParentId,
    removeParents: oldParentId,
    fields: 'id,parents',
    supportsAllDrives: true
  });
}

function trashItem_(id) {
  return Drive.Files.update({ trashed: true }, cleanId_(id), null, { fields: 'id,name,trashed,modifiedTime', supportsAllDrives: true });
}

function deleteItem_(id) {
  driveFetch_(`https://www.googleapis.com/drive/v3/files/${cleanId_(id)}?supportsAllDrives=true`, { method: 'delete' });
  return { deleted: true };
}

// Opens a Drive resumable upload and returns only its one-time upload URL.
// The browser/phone then PUTs bytes straight to Google, so large media does
// not pass through Apps Script and the script's OAuth token is never exposed.
function startUploadUrl_(folderId, name, mimeType, size, origin) {
  const type = mimeType || 'application/octet-stream';
  const headers = {
    'X-Upload-Content-Type': type,
    'X-Upload-Content-Length': String(size)
  };
  if (origin) headers.Origin = origin;
  const res = driveFetch_('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,modifiedTime,parents,mimeType,size&supportsAllDrives=true', {
    method: 'post',
    contentType: 'application/json; charset=UTF-8',
    payload: JSON.stringify({ name, parents: [folderId], mimeType: type }),
    headers,
    followRedirects: false
  });
  const responseHeaders = res.getAllHeaders();
  const url = responseHeaders.Location || responseHeaders.location;
  if (!url) throw new Error('Drive returned no upload URL');
  return url;
}

function findChildFile_(parentId, name) {
  const q = `'${parentId}' in parents and name = '${escapeQuery_(name)}' and trashed = false and not mimeType contains 'vnd.google-apps'`;
  const res = Drive.Files.list(Object.assign({ q, fields: 'files(id,name,modifiedTime,parents,mimeType,size)', pageSize: 1 }, ALL_DRIVES_PARAMS));
  return (res.files || [])[0] || null;
}

function findChildFolder_(parentId, name) {
  const q = `'${parentId}' in parents and name = '${escapeQuery_(name)}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const res = Drive.Files.list(Object.assign({ q, fields: 'files(id,name,parents)', pageSize: 1 }, ALL_DRIVES_PARAMS));
  return (res.files || [])[0] || null;
}

function ensureChildFolder_(parentId, name) {
  const found = findChildFolder_(parentId, name);
  return found ? found.id : createFolder_(parentId, name).id;
}

// Lists what to show one level below `parentId` for store's proxy-mode
// folder browser (replaces the Google Picker, which needs an OAuth token
// a proxied visitor doesn't have). At the top level ('root') this returns
// both your My Drive subfolders AND your Shared Drives (e.g. "Laptops") as
// siblings — a Shared Drive isn't a child of My Drive, so it has to be
// listed separately via Drive.Drives.list(). Below the top level, a Shared
// Drive's own ID doubles as its root folder ID, so the same folder query
// works whether you're inside My Drive or inside a Shared Drive.
//
// Folder *shortcuts* are resolved transparently: if you create a shortcut
// (right-click a folder → Organize → Add shortcut) to somewhere the API
// can't otherwise reach — most notably a folder under "Computers", Drive's
// desktop-backup section, which has no browsing API at all — it'll now
// just appear here like a normal folder, using the real target folder's ID.
function browseFolders_(parentId) {
  const items = [];
  const fields = 'files(id,name,mimeType,shortcutDetails)';
  const folderOrShortcut =
    "(mimeType = 'application/vnd.google-apps.folder' or mimeType = 'application/vnd.google-apps.shortcut')";

  function pushFolderLike(f) {
    if (f.mimeType === 'application/vnd.google-apps.shortcut') {
      if (f.shortcutDetails && f.shortcutDetails.targetMimeType === 'application/vnd.google-apps.folder') {
        items.push({ id: f.shortcutDetails.targetId, name: f.name, isDrive: false });
      }
      return; // shortcut to a non-folder — nothing to browse into
    }
    items.push({ id: f.id, name: f.name, isDrive: false });
  }

  if (parentId === 'root') {
    const q = `'root' in parents and ${folderOrShortcut} and trashed = false`;
    const res = Drive.Files.list(Object.assign({ q, fields, pageSize: 1000, orderBy: 'name' }, ALL_DRIVES_PARAMS));
    (res.files || []).forEach(pushFolderLike);

    let pageToken = null;
    do {
      const dres = Drive.Drives.list({ pageSize: 100, pageToken });
      (dres.drives || []).forEach((d) => items.push({ id: d.id, name: d.name, isDrive: true }));
      pageToken = dres.nextPageToken || null;
    } while (pageToken);
  } else {
    const q = `'${parentId}' in parents and ${folderOrShortcut} and trashed = false`;
    const res = Drive.Files.list(Object.assign({ q, fields, pageSize: 1000, orderBy: 'name' }, ALL_DRIVES_PARAMS));
    (res.files || []).forEach(pushFolderLike);
  }

  return items;
}

// Resolves a raw folder ID (or the front end already having stripped it out
// of a pasted Drive URL) to {id, name} — used for folders the browse action
// can never reach on its own, chiefly anything under "Computers". There is
// no Drive API to enumerate that section, but a folder inside it is a
// perfectly normal, readable/writable Drive file once you already know its
// ID — you just have to supply that ID rather than navigate to it.
function resolveFolder_(id) {
  const meta = Drive.Files.get(id, { fields: 'id,name,mimeType', supportsAllDrives: true });
  if (meta.mimeType !== 'application/vnd.google-apps.folder') {
    throw new Error('That ID/link is not a folder');
  }
  return { id: meta.id, name: meta.name };
}


// ---------------------------------------------------------------------------
// Chat outside-link checks (the Apps Script counterpart of server/links.js)
// ---------------------------------------------------------------------------

const LINK_CHECK_MAX_URLS = 20;
const LINK_CHECK_MAX_REDIRECTS = 4;

function parseLinkUrl_(raw) {
  const text = String(raw || '').trim();
  const match = text.match(/^(https?):\/\/([^/?#]+)([^?#]*)(?:\?([^#]*))?(?:#.*)?$/i);
  if (!match) return null;
  let authority = match[2];
  if (authority.indexOf('@') >= 0 || /\s/.test(authority)) return null;
  let host = authority;
  let port = '';
  const ipLiteral = host.charAt(0) === '[';
  if (ipLiteral) {
    const close = host.indexOf(']');
    if (close < 0) return null;
    const rest = host.slice(close + 1);
    if (rest) {
      if (!/^:\d+$/.test(rest)) return null;
      port = rest.slice(1);
    }
    host = host.slice(1, close);
    const low = host.toLowerCase();
    if (low === '::' || low === '::1' || low.indexOf('fc') === 0 || low.indexOf('fd') === 0 || low.indexOf('fe80') === 0 || low.indexOf('ff') === 0) return null;
  } else {
    const parts = host.split(':');
    if (parts.length > 2) return null;
    if (parts.length === 2) {
      host = parts[0];
      port = parts[1];
      if (!/^\d+$/.test(port)) return null;
    }
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      const octets = host.split('.').map(Number);
      const a = octets[0];
      const b = octets[1];
      if (octets.some((n) => n > 255) || a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224) return null;
    }
  }
  if (port && port !== '80' && port !== '443') return null;
  const lower = host.toLowerCase();
  if (!lower || lower === 'localhost' || lower.endsWith('.localhost') || lower.endsWith('.local') || (!ipLiteral && lower.indexOf('.') < 0)) return null;
  const path = `${match[3] || '/'}${match[4] ? `?${match[4]}` : ''}`;
  return `${match[1].toLowerCase()}://${authority}${path}`;
}

function resolveLinkUrl_(base, location) {
  const text = String(location || '').trim();
  if (!text) return '';
  if (/^https?:\/\//i.test(text)) return text;
  const parts = base.match(/^(https?:\/\/[^/]+)([^?#]*)?/i);
  if (!parts) return '';
  if (text.indexOf('//') === 0) return `${base.split(':')[0]}:${text}`;
  if (text.charAt(0) === '/') return parts[1] + text;
  const path = parts[2] || '/';
  return `${parts[1]}${path.slice(0, path.lastIndexOf('/') + 1)}${text}`;
}

function checkOneLink_(raw) {
  let next = raw;
  for (let hop = 0; hop <= LINK_CHECK_MAX_REDIRECTS; hop += 1) {
    const url = parseLinkUrl_(next);
    if (!url) return 'unknown';
    let res;
    try {
      res = UrlFetchApp.fetch(url, {
        method: 'get',
        followRedirects: false,
        muteHttpExceptions: true,
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; store-link-check)', Accept: 'text/html,*/*;q=0.8' }
      });
    } catch (err) {
      return 'unknown';
    }
    const status = res.getResponseCode();
    const headers = res.getAllHeaders();
    const location = headers.Location || headers.location;
    if (status >= 300 && status < 400 && location) {
      next = resolveLinkUrl_(url, location);
      continue;
    }
    if (status >= 200 && status < 300) return 'ok';
    return status === 404 || status === 410 ? 'gone' : 'unknown';
  }
  return 'unknown';
}

function checkLinks_(urls) {
  const seen = {};
  return (Array.isArray(urls) ? urls : [])
    .filter((url) => typeof url === 'string' && url.length <= 2000 && !seen[url] && (seen[url] = true))
    .slice(0, LINK_CHECK_MAX_URLS)
    .map((url) => ({ url, state: checkOneLink_(url) }));
}

// ---------------------------------------------------------------------------
// Phone link
// ---------------------------------------------------------------------------

function sha256Hex_(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)
    .map((b) => ((b < 0 ? b + 256 : b).toString(16)).padStart(2, '0'))
    .join('');
}

function phonePropertyKey_(key) {
  return `PHONE_${sha256Hex_(key)}`;
}

function createPhoneLink_(folderId, sparkFileId) {
  // Link only a real, readable store. The key carries no secret itself; its
  // hash is the name of this Script Property.
  getMetadata_(folderId);
  getMetadata_(sparkFileId);
  const key = `as1${Utilities.getUuid().replace(/-/g, '')}${Utilities.getUuid().replace(/-/g, '').slice(0, 8)}`;
  PropertiesService.getScriptProperties().setProperty(phonePropertyKey_(key), JSON.stringify({
    f: folderId,
    s: sparkFileId,
    createdAt: Date.now()
  }));
  return { key };
}

function phoneLink_(key) {
  if (!/^as1[a-f0-9]{40}$/.test(String(key || ''))) return null;
  const raw = PropertiesService.getScriptProperties().getProperty(phonePropertyKey_(key));
  if (!raw) return null;
  try {
    const link = JSON.parse(raw);
    return link && link.f && link.s ? link : null;
  } catch (err) {
    return null;
  }
}

function revokePhoneLinks_() {
  const props = PropertiesService.getScriptProperties();
  const all = props.getProperties();
  let count = 0;
  Object.keys(all).forEach((key) => {
    if (key.startsWith('PHONE_')) {
      props.deleteProperty(key);
      count += 1;
    }
  });
  return { revoked: count };
}

function phoneResult_(status, body) {
  return { status, body: body || {} };
}

function phonePayload_(body) {
  if (!body.body) return {};
  try {
    return JSON.parse(body.body);
  } catch (err) {
    return {};
  }
}

function handlePhone_(body) {
  const link = phoneLink_(body.key);
  if (!link) return phoneResult_(401, { error: 'Not linked' });
  try {
    const payload = phonePayload_(body);
    const rawPath = String(body.path || '');
    const queryText = rawPath.includes('?') ? rawPath.slice(rawPath.indexOf('?') + 1) : '';
    const path = rawPath.split('?')[0];
    const query = {};
    queryText.split('&').forEach((part) => {
      if (!part) return;
      const bits = part.split('=');
      query[decodeURIComponent(bits[0])] = decodeURIComponent(bits.slice(1).join('=') || '');
    });
    switch (path) {
      case '/api/sparks/append':
        return phoneAppendSparks_(link, payload);
      case '/api/sparks/upload-session':
        return phoneSparkUploadSession_(link, payload);
      case '/api/sparks/categories':
        return phoneSparkCategories_(link);
      case '/api/sparks/recent':
        return phoneRecentSparks_(link, Number(query.limit));
      case '/api/tasks':
        return phoneResult_(200, { tasks: visibleTasks_(readTasksPhone_(link).tasks) });
      case '/api/tasks/mutate':
        return phoneMutateTask_(link, payload);
      case '/api/special-notes':
        return phoneResult_(200, { notes: noteListPhone_(link, readSpecialPhone_(link).data) });
      case '/api/special-notes/create':
        return phoneCreateSpecialNote_(link, payload);
      case '/api/special-notes/content':
        return phoneReadSpecialNote_(link, payload);
      case '/api/special-notes/save':
        return phoneSaveSpecialNote_(link, payload);
      case '/api/special-notes/rename':
        return phoneRenameSpecialNote_(link, payload);
      case '/api/special-notes/delete':
        return phoneDeleteSpecialNote_(link, payload);
      default:
        return phoneResult_(404, { error: 'Unknown phone route' });
    }
  } catch (err) {
    const status = Number(err.status) || (String(err).indexOf('404') >= 0 ? 404 : 502);
    return phoneResult_(status === 404 ? 401 : status, { error: String(err.message || err) });
  }
}

// ---------------------------------------------------------------------------
// Phone: sparks
// ---------------------------------------------------------------------------

function cleanPhoneText_(s, max) {
  return String(s == null ? '' : s).replace(/[\t\n\r]+/g, ' ').trim().slice(0, max);
}

function cleanPhoneFileIds_(list) {
  return (Array.isArray(list) ? list : []).filter((id) => typeof id === 'string' && FILE_ID_RE.test(id)).slice(0, PHONE_MAX_FILES_PER_SPARK);
}

function cleanPhoneTags_(tags) {
  const seen = {};
  return (Array.isArray(tags) ? tags : []).map((tag) =>
    String(tag || '').replace(/[\t\n\r;,]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^#+\s*/, '')
  ).filter((tag) => {
    const key = tag.toLowerCase();
    return tag && !seen[key] && (seen[key] = true);
  });
}

function sparkMetaPhone_(s) {
  const parts = [];
  if (s.untriaged) parts.push('u=1');
  const tags = cleanPhoneTags_(s.tags);
  if (tags.length) parts.push(`t=${tags.join(',')}`);
  if (s.audioFileIds && s.audioFileIds.length) parts.push(`a=${s.audioFileIds.join(',')}`);
  if (s.videoFileIds && s.videoFileIds.length) parts.push(`v=${s.videoFileIds.join(',')}`);
  return parts.length ? [`~${parts.join(';')}`] : [];
}

function serializeSparkLinePhone_(s) {
  return [
    s.id,
    s.createdAt,
    cleanPhoneText_(s.category, 200),
    (s.linkedFileIds || []).join(','),
    (s.imageFileIds || []).join(','),
    ...sparkMetaPhone_(s),
    cleanPhoneText_(s.text, PHONE_MAX_TEXT)
  ].join('\t');
}

function phoneAppendSparks_(link, payload) {
  const incoming = Array.isArray(payload.sparks) ? payload.sparks.slice(0, PHONE_MAX_SPARKS_PER_CALL) : [];
  const have = {};
  const sparks = [];
  incoming.forEach((s) => {
    const id = cleanPhoneText_(s && s.id, 64);
    const text = cleanPhoneText_(s && s.text, PHONE_MAX_TEXT);
    const images = cleanPhoneFileIds_(s && s.imageFileIds);
    const audio = cleanPhoneFileIds_(s && s.audioFileIds);
    const video = cleanPhoneFileIds_(s && s.videoFileIds);
    if (!id || (!text && !images.length && !audio.length && !video.length) || have[id]) return;
    have[id] = true;
    sparks.push({
      id,
      text,
      createdAt: Number(s.createdAt) || Date.now(),
      category: cleanPhoneText_(s.category, 200),
      imageFileIds: images,
      audioFileIds: audio,
      videoFileIds: video,
      untriaged: true,
      tags: Array.isArray(s.tags) ? s.tags.filter((tag) => typeof tag === 'string') : []
    });
  });
  if (sparks.length) {
    const name = `${SPARK_INBOX_PREFIX}${Date.now()}-${Utilities.getUuid().slice(0, 8)}.txt`;
    createFile_(link.f, name, `${sparks.map(serializeSparkLinePhone_).join('\n')}\n`, 'text/plain');
  }
  return phoneResult_(200, { ok: true, saved: sparks.length });
}

function phoneSparkUploadSession_(link, payload) {
  const name = cleanPhoneText_(payload.name, 200).replace(/[\\/]/g, '_');
  const mimeType = cleanPhoneText_(payload.mimeType, 100);
  const size = Number(payload.size);
  if (!name || !/^(image|audio|video)\/[\w.+-]+$/.test(mimeType) || !Number.isInteger(size) || size <= 0 || size > PHONE_MAX_UPLOAD_BYTES) {
    return phoneResult_(400, { error: 'Needs a name, an image, audio or video type, and a size' });
  }
  const folder = ensureChildFolder_(link.f, SPARK_ATTACHMENTS_FOLDER_NAME);
  return phoneResult_(200, { url: startUploadUrl_(folder, name, mimeType, size, '') });
}

function phoneSparkCategories_(link) {
  const raw = DriveApp.getFileById(link.s).getBlob().getDataAsString('UTF-8');
  const latest = {};
  raw.split('\n').forEach((line) => {
    const parts = line.split('\t');
    const createdAt = Number(parts[1]) || 0;
    const category = parts[2];
    if (category) latest[category] = Math.max(latest[category] || 0, createdAt);
  });
  const categories = Object.keys(latest).sort((a, b) => latest[b] - latest[a]);
  return phoneResult_(200, { categories });
}


function parseSparkLinesPhone_(raw) {
  if (!raw) return [];
  return String(raw).split('\n').map((line) => line.replace(/\r$/, '')).filter((line) => line.trim()).map((line) => {
    const parts = line.split('\t');
    const rest = parts.slice(5);
    const meta = {};
    if (rest.length > 1 && rest[0] && rest[0].indexOf('~') === 0) {
      rest.shift().slice(1).split(';').forEach((pair) => {
        const at = pair.indexOf('=');
        if (at > 0) meta[pair.slice(0, at)] = pair.slice(at + 1);
      });
    }
    const ids = (text) => String(text || '').split(',').map((one) => one.trim()).filter(Boolean);
    return {
      id: parts[0] || '',
      createdAt: Number(parts[1]) || 0,
      category: parts[2] || '',
      linkedFileIds: ids(parts[3]),
      imageFileIds: ids(parts[4]),
      audioFileIds: ids(meta.a),
      videoFileIds: ids(meta.v),
      tags: cleanPhoneTags_(String(meta.t || '').split(',')),
      untriaged: meta.u === '1',
      text: rest.join('\t')
    };
  });
}

function sparkMediaKindPhone_(spark) {
  if ((spark.videoFileIds || []).length) return 'video';
  if ((spark.audioFileIds || []).length) return 'audio';
  if ((spark.imageFileIds || []).length) return 'image';
  return '';
}

// The widget's recent rows mirror server/src/routes/sparks.js: spark.txt
// plus the newest not-yet-folded phone inbox files, with attachment ids
// reduced to a kind and count before they leave the script.
function phoneRecentSparks_(link, limit) {
  limit = Math.max(1, Math.min(30, Math.floor(Number(limit) || 12)));
  const inboxFiles = listStoreFiles_([link.f])
    .filter((file) => file.name && file.name.indexOf(SPARK_INBOX_PREFIX) === 0 && file.name.slice(-4) === '.txt')
    .sort((a, b) => String(b.modifiedTime || '').localeCompare(String(a.modifiedTime || '')))
    .slice(0, 20);
  const bodies = [DriveApp.getFileById(link.s).getBlob().getDataAsString('UTF-8')].concat(
    inboxFiles.map((file) => DriveApp.getFileById(file.id).getBlob().getDataAsString('UTF-8'))
  );
  const seen = {};
  const sparks = [];
  bodies.forEach((body) => parseSparkLinesPhone_(body).forEach((spark) => {
    if (!spark.id || seen[spark.id]) return;
    seen[spark.id] = true;
    sparks.push(spark);
  }));
  sparks.sort((a, b) => b.createdAt - a.createdAt);
  return phoneResult_(200, {
    sparks: sparks.slice(0, limit).map((spark) => ({
      id: spark.id,
      createdAt: spark.createdAt,
      category: spark.category,
      text: spark.text,
      tags: spark.tags || [],
      untriaged: !!spark.untriaged,
      mediaKind: sparkMediaKindPhone_(spark),
      mediaCount: (spark.imageFileIds || []).length + (spark.audioFileIds || []).length + (spark.videoFileIds || []).length
    }))
  });
}

// ---------------------------------------------------------------------------
// Phone: shared checkbox tasks (same file format as src/lib/taskStore.js)
// ---------------------------------------------------------------------------

function makeTaskIdPhone_() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function cleanTaskTextPhone_(text) {
  return String(text || '').replace(/[\t\n\r]+/g, ' ').trim();
}

function cleanTaskTagPhone_(tag) {
  return String(tag || '').replace(/[\t\n\r,;]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^#+\s*/, '');
}

function cleanTaskPhone_(task) {
  const text = cleanTaskTextPhone_(task && task.text);
  const id = String((task && task.id) || '').trim();
  if (!id || !text) return null;
  const createdAt = Number(task.createdAt) || Date.now();
  return {
    id,
    text,
    tag: cleanTaskTagPhone_(task.tag),
    done: !!task.done,
    deleted: !!task.deleted,
    createdAt,
    updatedAt: Number(task.updatedAt) || createdAt
  };
}

function parseTasksPhone_(raw) {
  if (!raw || !String(raw).trim()) return [];
  try {
    const data = JSON.parse(raw);
    const list = Array.isArray(data) ? data : data && data.tasks;
    if (!Array.isArray(list)) return [];
    return list.map(cleanTaskPhone_).filter(Boolean).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  } catch (err) {
    return [];
  }
}

function serializeTasksPhone_(tasks) {
  const list = (Array.isArray(tasks) ? tasks : []).map(cleanTaskPhone_).filter(Boolean).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  return `${JSON.stringify({ version: 1, tasks: list }, null, 2)}\n`;
}

function mergeTasksPhone_(base, mine, theirs) {
  const byId = {};
  function put(list, side) {
    (Array.isArray(list) ? list : []).forEach((task) => {
      const clean = cleanTaskPhone_(task);
      if (!clean) return;
      byId[clean.id] = byId[clean.id] || {};
      byId[clean.id][side] = clean;
    });
  }
  put(base, 'base');
  put(mine, 'mine');
  put(theirs, 'theirs');
  const merged = [];
  Object.keys(byId).forEach((id) => {
    const rows = byId[id];
    const b = rows.base;
    const m = rows.mine;
    const t = rows.theirs;
    let row = null;
    if (m && t) row = m.updatedAt === t.updatedAt ? t : m.updatedAt > t.updatedAt ? m : t;
    else if (m || t) {
      const present = m || t;
      const other = m ? t : m;
      const absentSideKnew = b && b.updatedAt === (other ? other.updatedAt : undefined);
      row = absentSideKnew ? null : present;
    }
    if (row) merged.push(row);
  });
  return merged.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

function applyTaskMutationPhone_(tasks, mutation, now) {
  now = now || Date.now();
  const list = (Array.isArray(tasks) ? tasks : []).map(cleanTaskPhone_).filter(Boolean);
  if (mutation && mutation.op === 'add') {
    const text = cleanTaskTextPhone_(mutation.text);
    const id = cleanTaskTextPhone_(mutation.id) || makeTaskIdPhone_();
    if (!text || list.some((task) => task.id === id)) return list;
    return list.concat([{ id, text, tag: cleanTaskTagPhone_(mutation.tag), done: false, deleted: false, createdAt: now, updatedAt: now }]);
  }
  if (mutation && mutation.op === 'toggle') {
    return list.map((task) => task.id === mutation.id && !task.deleted ? Object.assign({}, task, { done: !!mutation.done, updatedAt: now }) : task);
  }
  if (mutation && mutation.op === 'delete') {
    return list.map((task) => task.id === mutation.id && !task.deleted ? Object.assign({}, task, { deleted: true, updatedAt: now }) : task);
  }
  return list;
}

function visibleTasks_(tasks) {
  return (Array.isArray(tasks) ? tasks : []).filter((task) => !task.deleted);
}

function readTasksPhone_(link) {
  const file = findChildFile_(link.f, TASKS_FILE_NAME);
  if (!file) return { file: null, tasks: [] };
  return { file, tasks: parseTasksPhone_(DriveApp.getFileById(file.id).getBlob().getDataAsString('UTF-8')) };
}

function writeMergedTasksPhone_(link, file, base, mine) {
  if (!file) {
    const appeared = findChildFile_(link.f, TASKS_FILE_NAME);
    if (!appeared) {
      createFile_(link.f, TASKS_FILE_NAME, serializeTasksPhone_(mine), 'application/json');
      return mine;
    }
    file = appeared;
  }
  const raw = DriveApp.getFileById(file.id).getBlob().getDataAsString('UTF-8');
  const remote = parseTasksPhone_(raw);
  const next = raw === serializeTasksPhone_(base) ? mine : mergeTasksPhone_(base, mine, remote);
  updateContent_(file.id, serializeTasksPhone_(next), 'application/json');
  return next;
}

function phoneMutateTask_(link, payload) {
  const op = String(payload.op || '');
  if (['add', 'toggle', 'delete'].indexOf(op) < 0) return phoneResult_(400, { error: 'Unknown task change' });
  const current = readTasksPhone_(link);
  const mine = applyTaskMutationPhone_(current.tasks, Object.assign({}, payload, { op }));
  const next = writeMergedTasksPhone_(link, current.file, current.tasks, mine);
  return phoneResult_(200, { tasks: visibleTasks_(next) });
}

// ---------------------------------------------------------------------------
// Phone: special notes (same file format as src/lib/specialNotesStore.js)
// ---------------------------------------------------------------------------

function emptySpecialNotesPhone_() {
  return { version: 1, bookmarks: {}, offlineDevices: {} };
}

function cleanSpecialNamePhone_(name) {
  return String(name || '').trim();
}

function parseSpecialNotesPhone_(raw) {
  if (!raw || !String(raw).trim()) return emptySpecialNotesPhone_();
  try {
    const data = JSON.parse(raw);
    const out = emptySpecialNotesPhone_();
    Object.keys((data && data.bookmarks) || {}).forEach((id) => {
      const row = data.bookmarks[id] || {};
      if (id) out.bookmarks[id] = { on: !!row.on, updatedAt: Number(row.updatedAt) || 0 };
    });
    Object.keys((data && data.offlineDevices) || {}).forEach((device) => {
      const row = data.offlineDevices[device] || {};
      if (!device) return;
      out.offlineDevices[device] = {
        updatedAt: Number(row.updatedAt) || 0,
        notes: (Array.isArray(row.notes) ? row.notes : []).map((note) => ({ id: String((note && note.id) || ''), name: cleanSpecialNamePhone_(note && note.name) })).filter((note) => note.id)
      };
    });
    return out;
  } catch (err) {
    return emptySpecialNotesPhone_();
  }
}

function serializeSpecialNotesPhone_(data) {
  const clean = emptySpecialNotesPhone_();
  Object.keys((data && data.bookmarks) || {}).forEach((id) => {
    const row = data.bookmarks[id] || {};
    if (id) clean.bookmarks[id] = { on: !!row.on, updatedAt: Number(row.updatedAt) || 0 };
  });
  Object.keys((data && data.offlineDevices) || {}).forEach((device) => {
    const row = data.offlineDevices[device] || {};
    const notes = (Array.isArray(row.notes) ? row.notes : []).map((note) => ({ id: String((note && note.id) || ''), name: cleanSpecialNamePhone_(note && note.name) })).filter((note) => note.id);
    if (device && notes.length) clean.offlineDevices[device] = { updatedAt: Number(row.updatedAt) || 0, notes };
  });
  return `${JSON.stringify(clean, null, 2)}\n`;
}

function mergeSpecialNotesPhone_(base, mine, theirs) {
  const out = emptySpecialNotesPhone_();
  const keys = {};
  [base, mine, theirs].forEach((data) => Object.keys((data && data.bookmarks) || {}).forEach((id) => { keys[id] = true; }));
  Object.keys(keys).forEach((id) => {
    const m = mine && mine.bookmarks && mine.bookmarks[id];
    const t = theirs && theirs.bookmarks && theirs.bookmarks[id];
    const b = base && base.bookmarks && base.bookmarks[id];
    const row = m && t ? (m.updatedAt === t.updatedAt ? t : m.updatedAt > t.updatedAt ? m : t) : m || t || b;
    if (row) out.bookmarks[id] = { on: !!row.on, updatedAt: Number(row.updatedAt) || 0 };
  });
  const devices = {};
  [base, mine, theirs].forEach((data) => Object.keys((data && data.offlineDevices) || {}).forEach((id) => { devices[id] = true; }));
  Object.keys(devices).forEach((device) => {
    const b = base && base.offlineDevices && base.offlineDevices[device];
    const m = mine && mine.offlineDevices && mine.offlineDevices[device];
    const t = theirs && theirs.offlineDevices && theirs.offlineDevices[device];
    let row = null;
    if (m && t) row = m.updatedAt === t.updatedAt ? t : m.updatedAt > t.updatedAt ? m : t;
    else if (m) row = m;
    else if (t && !(b && b.updatedAt === t.updatedAt)) row = t;
    if (row && row.notes && row.notes.length) out.offlineDevices[device] = { updatedAt: Number(row.updatedAt) || 0, notes: row.notes };
  });
  return out;
}

function withBookmarkPhone_(data, id, on, now) {
  const next = parseSpecialNotesPhone_(serializeSpecialNotesPhone_(data));
  next.bookmarks[id] = { on: !!on, updatedAt: now || Date.now() };
  return next;
}

function withoutSpecialNotePhone_(data, id) {
  const next = parseSpecialNotesPhone_(serializeSpecialNotesPhone_(data));
  if (next.bookmarks[id]) next.bookmarks[id] = { on: false, updatedAt: Date.now() };
  Object.keys(next.offlineDevices).forEach((device) => {
    next.offlineDevices[device].notes = next.offlineDevices[device].notes.filter((note) => note.id !== id);
    if (!next.offlineDevices[device].notes.length) delete next.offlineDevices[device];
  });
  return next;
}

function bookmarkedIdsPhone_(data) {
  return Object.keys((data && data.bookmarks) || {}).filter((id) => data.bookmarks[id].on);
}

function offlineMirrorNotesPhone_(data) {
  const byId = {};
  Object.keys((data && data.offlineDevices) || {}).forEach((device) => {
    (data.offlineDevices[device].notes || []).forEach((note) => { byId[note.id] = note; });
  });
  return Object.keys(byId).map((id) => byId[id]);
}

function readSpecialPhone_(link) {
  const file = findChildFile_(link.f, SPECIAL_NOTES_FILE_NAME);
  if (!file) return { file: null, data: parseSpecialNotesPhone_('') };
  return { file, data: parseSpecialNotesPhone_(DriveApp.getFileById(file.id).getBlob().getDataAsString('UTF-8')) };
}

function writeSpecialPhone_(link, file, data, base) {
  if (!file) {
    const appeared = findChildFile_(link.f, SPECIAL_NOTES_FILE_NAME);
    if (!appeared) {
      createFile_(link.f, SPECIAL_NOTES_FILE_NAME, serializeSpecialNotesPhone_(data), 'application/json');
      return data;
    }
    file = appeared;
  }
  let next = data;
  if (base) {
    const raw = DriveApp.getFileById(file.id).getBlob().getDataAsString('UTF-8');
    const remote = parseSpecialNotesPhone_(raw);
    if (raw !== serializeSpecialNotesPhone_(base)) next = mergeSpecialNotesPhone_(base, data, remote);
  }
  updateContent_(file.id, serializeSpecialNotesPhone_(next), 'application/json');
  return next;
}

function vaultRootIdPhone_(link) {
  const storeMeta = getMetadata_(link.f);
  return (storeMeta.parents || [])[0] || '';
}

// A file id in shared JSON is only data written by another editor, not proof
// that it belongs to this vault. Walk its Drive parents before letting the
// bearer key read or write it.
function isWithinVaultPhone_(link, id) {
  const root = vaultRootIdPhone_(link);
  if (!root) return false;
  const queue = [id];
  const seen = {};
  let count = 0;
  while (queue.length && count < 50) {
    const current = queue.shift();
    count += 1;
    if (!current || seen[current]) continue;
    seen[current] = true;
    if (current === root) return true;
    const meta = getMetadata_(current);
    const parents = Array.isArray(meta.parents) ? meta.parents : [];
    if (parents.indexOf(root) >= 0) return true;
    parents.forEach((parent) => queue.push(parent));
  }
  return false;
}

function cleanPhoneNoteName_(name) {
  return String(name || '').replace(/[\r\n\\/]+/g, ' ').trim().slice(0, 180);
}

function cleanPhoneNoteId_(id) {
  const text = String(id || '');
  return FILE_ID_RE.test(text) ? text : '';
}

function isNoteNamePhone_(name) {
  const match = String(name || '').match(/\.([a-z0-9]+)$/i);
  const ext = match && match[1] ? match[1].toLowerCase() : '';
  return !match || ext === 'md' || ext === 'markdown' || ext === 'txt';
}

function noteListPhone_(link, data) {
  const byId = {};
  offlineMirrorNotesPhone_(data).filter((note) => isNoteNamePhone_(note.name)).forEach((note) => {
    try {
      const meta = getMetadata_(note.id);
      if (!meta.trashed && isWithinVaultPhone_(link, note.id)) byId[note.id] = { id: note.id, name: note.name, bookmark: false, offline: true };
    } catch (err) {
      // Missing/trashed mirror rows drop out with the note.
    }
  });
  bookmarkedIdsPhone_(data).forEach((id) => {
    try {
      const meta = getMetadata_(id);
      if (meta.trashed || !isNoteNamePhone_(meta.name) || !isWithinVaultPhone_(link, id)) return;
      const existing = byId[id] || { id };
      byId[id] = { id, name: meta.name || existing.name || 'Untitled.md', bookmark: true, offline: !!existing.offline };
    } catch (err) {
      // A trashed/deleted note drops out of the phone list.
    }
  });
  return Object.keys(byId).map((id) => byId[id]).sort((a, b) => a.name.localeCompare(b.name));
}

function requireSpecialIdPhone_(link, id) {
  const data = readSpecialPhone_(link).data;
  const ids = {};
  bookmarkedIdsPhone_(data).forEach((noteId) => { ids[noteId] = true; });
  offlineMirrorNotesPhone_(data).forEach((note) => { ids[note.id] = true; });
  const meta = getMetadata_(id);
  if (!ids[id] || meta.trashed || !isNoteNamePhone_(meta.name) || !isWithinVaultPhone_(link, id)) {
    const err = new Error('Not a special note');
    err.status = 404;
    throw err;
  }
}

function phoneCreateSpecialNote_(link, payload) {
  const name = cleanPhoneNoteName_(payload.name).replace(/\.md$/i, '');
  if (!name) return phoneResult_(400, { error: 'Missing note name' });
  const vaultRoot = vaultRootIdPhone_(link);
  if (!vaultRoot) return phoneResult_(401, { error: 'Store folder missing' });
  const created = createFile_(vaultRoot, `${name}.md`, `# ${name}\n\n`, 'text/markdown');
  const current = readSpecialPhone_(link);
  const next = withBookmarkPhone_(current.data, created.id, true);
  const written = writeSpecialPhone_(link, current.file, next, current.data);
  return phoneResult_(200, {
    note: { id: created.id, name: created.name, bookmark: true, offline: false },
    notes: noteListPhone_(link, written)
  });
}

function phoneReadSpecialNote_(link, payload) {
  const id = cleanPhoneNoteId_(payload.id);
  if (!id) return phoneResult_(400, { error: 'Missing note id' });
  requireSpecialIdPhone_(link, id);
  const meta = getMetadata_(id);
  return phoneResult_(200, {
    note: { id, name: meta.name || 'Untitled.md', modifiedTime: meta.modifiedTime || '' },
    content: DriveApp.getFileById(id).getBlob().getDataAsString('UTF-8')
  });
}

function phoneSaveSpecialNote_(link, payload) {
  const id = cleanPhoneNoteId_(payload.id);
  if (!id || typeof payload.content !== 'string') return phoneResult_(400, { error: 'Missing note content' });
  const baseModifiedTime = String(payload.baseModifiedTime || '');
  if (!baseModifiedTime) return phoneResult_(400, { error: 'Missing note revision' });
  requireSpecialIdPhone_(link, id);
  const before = getMetadata_(id);
  if ((before.modifiedTime || '') !== baseModifiedTime) return phoneResult_(409, { error: 'The note changed elsewhere. Reopen it before saving.' });
  const updated = updateContent_(id, payload.content, 'text/markdown');
  return phoneResult_(200, { ok: true, modifiedTime: updated.modifiedTime || '' });
}

function phoneRenameSpecialNote_(link, payload) {
  const id = cleanPhoneNoteId_(payload.id);
  const name = cleanPhoneNoteName_(payload.name).replace(/\.md$/i, '');
  const baseModifiedTime = String(payload.baseModifiedTime || '');
  if (!id || !name) return phoneResult_(400, { error: 'Missing note name' });
  if (!baseModifiedTime) return phoneResult_(400, { error: 'Missing note revision' });
  requireSpecialIdPhone_(link, id);
  const meta = getMetadata_(id);
  if ((meta.modifiedTime || '') !== baseModifiedTime) return phoneResult_(409, { error: 'The note changed elsewhere. Reopen it before renaming.' });
  const match = String(meta.name || '').match(/\.[a-z0-9]+$/i);
  const ext = match ? match[0] : '.md';
  const renamed = renameItem_(id, `${name}${ext}`);
  const current = readSpecialPhone_(link);
  const base = parseSpecialNotesPhone_(serializeSpecialNotesPhone_(current.data));
  Object.keys(current.data.offlineDevices || {}).forEach((device) => {
    current.data.offlineDevices[device].notes.forEach((note) => {
      if (note.id === id) note.name = renamed.name || `${name}${ext}`;
    });
  });
  const written = writeSpecialPhone_(link, current.file, current.data, base);
  return phoneResult_(200, {
    note: { id, name: renamed.name || `${name}${ext}`, modifiedTime: renamed.modifiedTime || '' },
    notes: noteListPhone_(link, written)
  });
}

function phoneDeleteSpecialNote_(link, payload) {
  const id = cleanPhoneNoteId_(payload.id);
  if (!id) return phoneResult_(400, { error: 'Missing note id' });
  requireSpecialIdPhone_(link, id);
  trashItem_(id);
  const current = readSpecialPhone_(link);
  const next = withoutSpecialNotePhone_(current.data, id);
  const written = writeSpecialPhone_(link, current.file, next, current.data);
  return phoneResult_(200, { notes: noteListPhone_(link, written) });
}
