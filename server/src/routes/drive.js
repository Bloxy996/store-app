import express, { Router } from 'express';

import { config } from '../config.js';
import * as drive from '../driveClient.js';
import { ensureFreshAccessToken } from '../googleAuth.js';
import { getSession } from '../session.js';

const router = Router();

// Every route here needs a fresh access token; refreshing (and, on a dead
// refresh token, clearing the session) happens in one place instead of
// once per handler.
async function requireAuth(req, res, next) {
  const session = await getSession(req, res);
  try {
    req.accessToken = await ensureFreshAccessToken(session);
    req.session = session;
    next();
  } catch (err) {
    if (err.code === 'invalid_grant') await session.destroy();
    res.status(401).json({ error: 'Not signed in' });
  }
}

// Drive errors carry an HTTP status (see driveClient.js's driveError) —
// forward that instead of collapsing everything to a generic 500, so the
// frontend's existing driveError()-based handling (e.g. treating a 404 as
// "file was deleted elsewhere") keeps working unchanged.
function handleDriveError(res, err, label) {
  if (err.status) {
    res.status(err.status).json({ error: `${label} (${err.status})` });
    return;
  }
  console.error(label, err);
  res.status(502).json({ error: label });
}

router.get('/api/drive/folder-tree', requireAuth, async (req, res) => {
  try {
    const folders = await drive.listFolderTree(req.accessToken, req.query.root);
    res.json({ folders });
  } catch (err) {
    handleDriveError(res, err, 'Drive folder list failed');
  }
});

router.get('/api/drive/vault-content', requireAuth, async (req, res) => {
  try {
    const folderIds = String(req.query.folders || '').split(',').filter(Boolean);
    const files = await drive.listVaultContentInFolders(req.accessToken, folderIds);
    res.json({ files });
  } catch (err) {
    handleDriveError(res, err, 'Drive list failed');
  }
});

router.get('/api/drive/file/:id/content', requireAuth, async (req, res) => {
  try {
    const content = await drive.getFileContent(req.accessToken, req.params.id);
    res.type('text/plain').send(content);
  } catch (err) {
    handleDriveError(res, err, 'Drive fetch failed');
  }
});

router.get('/api/drive/file/:id/metadata', requireAuth, async (req, res) => {
  try {
    const metadata = await drive.getFileMetadata(req.accessToken, req.params.id);
    res.json(metadata);
  } catch (err) {
    handleDriveError(res, err, 'Drive metadata fetch failed');
  }
});

const BLOB_PART_BYTES = 4 * 1024 * 1024;

// Streamed straight through with the original content-type — used for
// images/video/audio, which can be arbitrarily large; buffering the whole
// thing into a JS string/base64 (like the Apps-Script proxy mode has to)
// would be wasteful here since this route can just pipe bytes. Also
// forwards conditional-GET caching (see driveClient.getFileRaw) so a
// revisit to an unchanged asset costs one small 304 round trip instead of
// a full re-download + re-decode on the frontend.
router.get('/api/drive/file/:id/blob', requireAuth, async (req, res) => {
  try {
    const range = req.get('Range');
    const upstream = await drive.getFileRaw(req.accessToken, req.params.id, range ? undefined : req.get('If-None-Match'), range);
    // The host (Vercel) refuses response bodies over about 4.5 MB. A file
    // larger than BLOB_PART_BYTES is answered with its size instead, and
    // the frontend then asks for it in Range parts (driveApi.js's
    // driveGetFileBlob).
    const length = Number(upstream.headers.get('content-length'));
    if (!range && upstream.status === 200 && length > BLOB_PART_BYTES) {
      await upstream.body?.cancel();
      res.status(413).json({ error: 'File too large for one response', size: length, partBytes: BLOB_PART_BYTES });
      return;
    }
    res.status(upstream.status);
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) res.set('Content-Range', contentRange);
    const etag = upstream.headers.get('etag');
    if (etag) res.set('ETag', etag);
    res.set('Cache-Control', 'private, no-cache');
    if (upstream.status === 304) {
      res.end();
      return;
    }
    const contentType = upstream.headers.get('content-type');
    if (contentType) res.type(contentType);
    const body = Buffer.from(await upstream.arrayBuffer());
    res.send(body);
  } catch (err) {
    handleDriveError(res, err, 'Drive fetch failed');
  }
});

router.patch(
  '/api/drive/file/:id/content',
  requireAuth,
  express.text({ type: '*/*', limit: '25mb' }),
  async (req, res) => {
    try {
      const result = await drive.updateFileContent(req.accessToken, req.params.id, req.body);
      res.json(result);
    } catch (err) {
      handleDriveError(res, err, 'Drive save failed');
    }
  }
);

router.post('/api/drive/file', requireAuth, express.json(), async (req, res) => {
  try {
    const { folderId, name, content = '', mimeType = 'text/markdown' } = req.body || {};
    const result = await drive.createFile(req.accessToken, folderId, name, content, mimeType);
    res.json(result);
  } catch (err) {
    handleDriveError(res, err, 'Drive create failed');
  }
});

// For files too large to send through this server: returns a one-time
// Drive upload URL the browser sends the bytes to (driveClient.js's
// startUpload). The Origin is one the CORS list already allows.
router.post('/api/drive/file/upload-session', requireAuth, express.json(), async (req, res) => {
  try {
    const { folderId, name, mimeType, size } = req.body || {};
    if (!folderId || !name || !Number.isFinite(size)) {
      res.status(400).json({ error: 'Missing folderId, name or size' });
      return;
    }
    const asked = req.get('Origin');
    const origin = config.frontendUrls.includes(asked) ? asked : config.frontendUrls[0];
    const url = await drive.startUpload(req.accessToken, folderId, name, mimeType, size, origin);
    res.json({ url });
  } catch (err) {
    handleDriveError(res, err, 'Drive upload failed');
  }
});

// Binary bytes go in the raw request body; metadata rides along as
// headers, since a multipart/form-data parser is more machinery than this
// one route needs.
router.post(
  '/api/drive/file/upload',
  requireAuth,
  express.raw({ type: '*/*', limit: '200mb' }),
  async (req, res) => {
    try {
      const folderId = req.get('X-Folder-Id');
      const name = req.get('X-File-Name');
      const mimeType = req.get('X-Mime-Type') || req.get('Content-Type');
      if (!folderId || !name) {
        res.status(400).json({ error: 'Missing X-Folder-Id or X-File-Name header' });
        return;
      }
      const result = await drive.uploadBinary(req.accessToken, folderId, decodeURIComponent(name), mimeType, req.body);
      res.json(result);
    } catch (err) {
      handleDriveError(res, err, 'Drive upload failed');
    }
  }
);

router.post('/api/drive/folder', requireAuth, express.json(), async (req, res) => {
  try {
    const { parentId, name } = req.body || {};
    const result = await drive.createFolder(req.accessToken, parentId, name);
    res.json(result);
  } catch (err) {
    handleDriveError(res, err, 'Drive folder create failed');
  }
});

router.patch('/api/drive/item/:id/rename', requireAuth, express.json(), async (req, res) => {
  try {
    const { name } = req.body || {};
    const result = await drive.renameItem(req.accessToken, req.params.id, name);
    res.json(result);
  } catch (err) {
    handleDriveError(res, err, 'Drive rename failed');
  }
});

router.patch('/api/drive/item/:id/move', requireAuth, express.json(), async (req, res) => {
  try {
    const { newParentId, oldParentId } = req.body || {};
    const result = await drive.moveItem(req.accessToken, req.params.id, newParentId, oldParentId);
    res.json(result);
  } catch (err) {
    handleDriveError(res, err, 'Drive move failed');
  }
});

router.patch('/api/drive/item/:id/trash', requireAuth, async (req, res) => {
  try {
    const result = await drive.trashItem(req.accessToken, req.params.id);
    res.json(result);
  } catch (err) {
    handleDriveError(res, err, 'Drive delete failed');
  }
});

router.patch('/api/drive/item/:id/untrash', requireAuth, async (req, res) => {
  try {
    const result = await drive.untrashItem(req.accessToken, req.params.id);
    res.json(result);
  } catch (err) {
    handleDriveError(res, err, 'Drive restore failed');
  }
});

export { router as driveRouter, requireAuth };
