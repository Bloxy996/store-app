import crypto from 'node:crypto';

import express, { Router } from 'express';
import { sealData, unsealData } from 'iron-session';

import { config } from '../config.js';
import * as drive from '../driveClient.js';
import { linkedDrives, tokenForFolder } from '../drives.js';
import { ensureFreshAccessToken, refreshAccessToken } from '../googleAuth.js';
import { getSession } from '../session.js';
import { parseSparkFile, serializeSparkFile, sparkMediaKind } from '../../../src/lib/sparkStore.js';

// ---------------------------------------------------------------------------
// Sparks from the Android companion's native floating panel.
//
// The panel can't use the browser's session cookie, so the web app links
// the phone once: POST /api/sparks/link (cookie-authed) seals the refresh
// token, the `.store` folder id and spark.txt's id into a key the
// companion keeps. The key is
// encrypted with the session secret, like the cookie, so nothing is stored
// here; signing out in the web app revokes the refresh token and kills it.
//
// The companion never touches spark.txt: the web app rewrites that file
// whole on every save and would drop lines added behind its back. Each
// save becomes a new `.store/spark-inbox-*.txt` file instead (same line
// format). Nothing ever rewrites one, so no save can overwrite another;
// the web app folds them into spark.txt and trashes them (useSparks.js).
// A retried save may leave two files with the same sparks: the web app
// keeps one copy per spark id.
// ---------------------------------------------------------------------------
const router = Router();

const MAX_SPARKS_PER_CALL = 500;
const MAX_TEXT = 20000;
const MAX_FILES_PER_SPARK = 20;
const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;
// Same folder name as src/lib/sparkStore.js's SPARK_ATTACHMENTS_FOLDER_NAME.
const ATTACHMENTS_FOLDER = 'spark-attachments';
const attachmentFolders = new Map(); // `.store` folder id -> its attachments folder id

// Drive file ids of a spark's pictures or clips; anything else is dropped
// so nothing can break out of its field in the line.
const fileIds = (list) => (Array.isArray(list) ? list : []).filter((id) => typeof id === 'string' && /^[\w-]{10,100}$/.test(id)).slice(0, MAX_FILES_PER_SPARK);

// Access tokens per key, so a burst of saves refreshes once. Lost on a
// restart or a cold serverless start, which only costs one refresh.
const accessTokens = new Map(); // key hash -> { token, expiresAt }

const clean = (s, max) => String(s ?? '').replace(/[\t\n\r]+/g, ' ').trim().slice(0, max);

async function requireLinkKey(req, res, next) {
  const key = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '')?.[1];
  let link = null;
  try {
    if (key) link = await unsealData(key, { password: config.sessionSecret, ttl: 0 });
  } catch {
    link = null;
  }
  if (!link?.r || !link.f || !link.s) {
    res.status(401).json({ error: 'Not linked' });
    return;
  }
  try {
    const hash = crypto.createHash('sha256').update(key).digest('hex');
    let cached = accessTokens.get(hash);
    if (!cached || Date.now() >= cached.expiresAt) {
      const { access_token, expires_in } = await refreshAccessToken(link.r);
      cached = { token: access_token, expiresAt: Date.now() + Math.max(0, (expires_in || 3600) - 60) * 1000 };
      accessTokens.set(hash, cached);
    }
    req.accessToken = cached.token;
    req.link = link;
    next();
  } catch (err) {
    // invalid_grant: signed out or access removed, the phone must link again.
    if (err.code === 'invalid_grant') res.status(401).json({ error: 'Not linked' });
    else res.status(502).json({ error: 'Could not reach Google' });
  }
}

function fail(res, err, label) {
  // A deleted folder or spark file can't come back by retrying: link again.
  if (err.status === 404) {
    res.status(401).json({ error: 'Not linked' });
    return;
  }
  console.error(label, err);
  res.status(502).json({ error: label });
}

router.post('/api/sparks/link', express.json(), async (req, res) => {
  const session = await getSession(req, res);
  const { folderId, sparkFileId } = req.body || {};
  if (typeof folderId !== 'string' || typeof sparkFileId !== 'string' || !folderId || !sparkFileId) {
    res.status(400).json({ error: 'Missing file ids' });
    return;
  }
  try {
    const accessToken = await ensureFreshAccessToken(session);
    // Only files this account can actually read.
    await drive.getFileMetadata(accessToken, folderId);
    await drive.getFileMetadata(accessToken, sparkFileId);
    const key = await sealData({ r: session.refreshToken, f: folderId, s: sparkFileId, d: await linkedDrives(req, res) }, { password: config.sessionSecret, ttl: 0 });
    res.json({ key });
  } catch (err) {
    if (err.code === 'unauthenticated' || err.code === 'invalid_grant') res.status(401).json({ error: 'Not signed in' });
    else res.status(err.status || 502).json({ error: 'Could not link' });
  }
});

// { sparks: [{ id, createdAt, category, text, tags, … }] } -> one new inbox file.
router.post('/api/sparks/append', express.json({ limit: '2mb' }), requireLinkKey, async (req, res) => {
  const incoming = Array.isArray(req.body?.sparks) ? req.body.sparks.slice(0, MAX_SPARKS_PER_CALL) : [];
  try {
    const have = new Set();
    const sparks = [];
    incoming.forEach((s) => {
      const id = clean(s?.id, 64);
      const text = clean(s?.text, MAX_TEXT);
      // An image, audio or video spark: its text is the caption and may be empty.
      const images = fileIds(s?.imageFileIds);
      const audio = fileIds(s?.audioFileIds);
      const video = fileIds(s?.videoFileIds);
      if (!id || (!text && !images.length && !audio.length && !video.length) || have.has(id)) return;
      have.add(id);
      sparks.push({
        id, text, createdAt: Number(s.createdAt) || Date.now(), category: clean(s.category, 200),
        imageFileIds: images, audioFileIds: audio, videoFileIds: video, untriaged: true,
        tags: Array.isArray(s.tags) ? s.tags.filter((tag) => typeof tag === 'string') : []
      });
    });
    if (sparks.length) {
      const name = `spark-inbox-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.txt`;
      await drive.createFile(req.accessToken, req.link.f, name, `${serializeSparkFile(sparks)}\n`, 'text/plain');
    }
    res.json({ ok: true, saved: sparks.length });
  } catch (err) {
    fail(res, err, 'Spark save failed');
  }
});

// A picture or clip for a spark: opens a Drive upload into
// `.store/spark-attachments/` and returns its one-time URL. The phone sends
// the bytes straight to Drive (a request body here is capped at about
// 4.5 MB on Vercel) and gets the new file's id back from Drive, which it
// then names in /api/sparks/append.
router.post('/api/sparks/upload-session', express.json(), requireLinkKey, async (req, res) => {
  const name = clean(req.body?.name, 200).replace(/[\\/]/g, '_');
  const mimeType = clean(req.body?.mimeType, 100);
  const size = Number(req.body?.size);
  if (!name || !/^(image|audio|video)\/[\w.+-]+$/.test(mimeType) || !Number.isInteger(size) || size <= 0 || size > MAX_UPLOAD_BYTES) {
    res.status(400).json({ error: 'Needs a name, an image, audio or video type, and a size' });
    return;
  }
  try {
    let folder = attachmentFolders.get(req.link.f);
    if (!folder) {
      folder = await drive.ensureChildFolder(req.accessToken, req.link.f, ATTACHMENTS_FOLDER);
      attachmentFolders.set(req.link.f, folder);
    }
    res.json({ url: await drive.startUpload(await tokenForFolder(req.accessToken, req.link.d, folder), folder, name, mimeType, size) });
  } catch (err) {
    attachmentFolders.delete(req.link.f);
    fail(res, err, 'Spark upload failed');
  }
});

// The categories in use, most recently used first, for the panel's picker.
router.get('/api/sparks/categories', requireLinkKey, async (req, res) => {
  try {
    // Sparks still waiting in inbox files are not counted; the companion
    // keeps its own recently used categories on top.
    const sparks = await drive.getFileContent(req.accessToken, req.link.s);
    const latest = new Map();
    sparks.split('\n').forEach((line) => {
      const [, createdAt, category] = line.split('\t');
      if (category) latest.set(category, Math.max(latest.get(category) || 0, Number(createdAt) || 0));
    });
    res.json({ categories: Array.from(latest.entries()).sort((a, b) => b[1] - a[1]).map(([c]) => c) });
  } catch (err) {
    fail(res, err, 'Spark categories failed');
  }
});

// Newest sparks for the Android home-screen widget. This reads spark.txt
// together with the newest inbox files so a capture is visible before the
// web app has folded it into the main list. Attachment ids stay server-side:
// the widget only needs their kind and count.
router.get('/api/sparks/recent', requireLinkKey, async (req, res) => {
  const limit = Math.max(1, Math.min(30, Number(req.query.limit) || 12));
  try {
    const files = await drive.listVaultContentInFolders(req.accessToken, [req.link.f]);
    const inboxIds = files
      .filter((f) => f.name?.startsWith('spark-inbox-') && f.name.endsWith('.txt'))
      .sort((a, b) => (b.modifiedTime || '').localeCompare(a.modifiedTime || ''))
      .slice(0, 20)
      .map((f) => f.id);
    const bodies = await Promise.all([
      drive.getFileContent(req.accessToken, req.link.s),
      ...inboxIds.map((id) => drive.getFileContent(req.accessToken, id))
    ]);
    const seen = new Set();
    const sparks = bodies
      .flatMap((body) => parseSparkFile(body))
      .filter((spark) => spark.id && !seen.has(spark.id) && seen.add(spark.id))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit)
      .map((spark) => ({
        id: spark.id,
        createdAt: spark.createdAt,
        category: spark.category,
        text: spark.text,
        tags: spark.tags || [],
        untriaged: !!spark.untriaged,
        mediaKind: sparkMediaKind(spark),
        mediaCount: (spark.imageFileIds?.length || 0) + (spark.audioFileIds?.length || 0) + (spark.videoFileIds?.length || 0)
      }));
    res.json({ sparks });
  } catch (err) {
    fail(res, err, 'Recent sparks failed');
  }
});

export { router as sparksRouter, requireLinkKey, fail as sparkFail };
