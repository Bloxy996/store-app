import express, { Router } from 'express';

import { requireLinkKey, sparkFail } from './sparks.js';
import * as drive from '../driveClient.js';
import {
  SPECIAL_NOTES_FILE_NAME,
  bookmarkedIds,
  offlineMirrorNotes,
  parseSpecialNotesFile,
  serializeSpecialNotesFile,
  withBookmark,
  withoutSpecialNote
} from '../../../src/lib/specialNotesStore.js';

// Native Android access to the notes surfaced as special. Bookmarks are the
// shared part of `.store/special-notes.json`; offline-covered notes are
// mirrors published by each browser. Notes themselves stay ordinary Drive
// markdown files: these routes only list/read/rename/create/trash them.
const router = Router();
const cleanName = (name) => String(name || '').replace(/[\r\n\\/]+/g, ' ').trim().slice(0, 180);
const cleanId = (id) => (/^[\w-]{10,100}$/.test(String(id || '')) ? String(id) : '');

async function readSpecial(req) {
  const file = await drive.findChildFile(req.accessToken, req.link.f, SPECIAL_NOTES_FILE_NAME);
  if (!file) return { file: null, data: parseSpecialNotesFile('') };
  return { file, data: parseSpecialNotesFile(await drive.getFileContent(req.accessToken, file.id)) };
}

async function writeSpecial(req, file, data) {
  const body = serializeSpecialNotesFile(data);
  if (file) await drive.updateFileContent(req.accessToken, file.id, body, 'application/json');
  else await drive.createFile(req.accessToken, req.link.f, SPECIAL_NOTES_FILE_NAME, body, 'application/json');
}

async function noteList(req, data) {
  const byId = new Map();
  offlineMirrorNotes(data).forEach((note) => byId.set(note.id, { id: note.id, name: note.name, bookmark: false, offline: true }));
  await Promise.all(bookmarkedIds(data).map(async (id) => {
    try {
      const meta = await drive.getFileMetadata(req.accessToken, id);
      byId.set(id, { ...(byId.get(id) || { id }), id, name: meta.name || byId.get(id)?.name || 'Untitled.md', bookmark: true, offline: !!byId.get(id)?.offline });
    } catch {
      // A trashed/deleted note drops out of the phone list even if a stale
      // bookmark tombstone still exists.
    }
  }));
  return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
}

async function requireSpecialId(req, id) {
  const { data } = await readSpecial(req);
  const ids = new Set([...bookmarkedIds(data), ...offlineMirrorNotes(data).map((note) => note.id)]);
  if (!ids.has(id)) throw Object.assign(new Error('Not a special note'), { status: 404 });
}

router.get('/api/special-notes', requireLinkKey, async (req, res) => {
  try {
    const { data } = await readSpecial(req);
    res.json({ notes: await noteList(req, data) });
  } catch (err) {
    sparkFail(res, err, 'Special notes load failed');
  }
});

router.post('/api/special-notes/create', express.json({ limit: '32kb' }), requireLinkKey, async (req, res) => {
  const name = cleanName(req.body?.name).replace(/\.md$/i, '');
  if (!name) {
    res.status(400).json({ error: 'Missing note name' });
    return;
  }
  try {
    const storeMeta = await drive.getFileMetadata(req.accessToken, req.link.f);
    const vaultRoot = storeMeta.parents?.[0];
    if (!vaultRoot) throw Object.assign(new Error('Store folder missing'), { status: 404 });
    const created = await drive.createFile(req.accessToken, vaultRoot, `${name}.md`, `# ${name}\n\n`, 'text/markdown');
    const { file, data } = await readSpecial(req);
    const next = withBookmark(data, created.id, true);
    await writeSpecial(req, file, next);
    res.json({ note: { id: created.id, name: created.name, bookmark: true, offline: false }, notes: await noteList(req, next) });
  } catch (err) {
    sparkFail(res, err, 'Note create failed');
  }
});

router.post('/api/special-notes/content', express.json({ limit: '32kb' }), requireLinkKey, async (req, res) => {
  const id = cleanId(req.body?.id);
  if (!id) {
    res.status(400).json({ error: 'Missing note id' });
    return;
  }
  try {
    await requireSpecialId(req, id);
    const meta = await drive.getFileMetadata(req.accessToken, id);
    res.json({ note: { id, name: meta.name || 'Untitled.md' }, content: await drive.getFileContent(req.accessToken, id) });
  } catch (err) {
    sparkFail(res, err, 'Note load failed');
  }
});

router.post('/api/special-notes/save', express.json({ limit: '2mb' }), requireLinkKey, async (req, res) => {
  const id = cleanId(req.body?.id);
  if (!id || typeof req.body?.content !== 'string') {
    res.status(400).json({ error: 'Missing note content' });
    return;
  }
  try {
    await requireSpecialId(req, id);
    await drive.updateFileContent(req.accessToken, id, req.body.content, 'text/markdown');
    res.json({ ok: true });
  } catch (err) {
    sparkFail(res, err, 'Note save failed');
  }
});

router.post('/api/special-notes/rename', express.json({ limit: '32kb' }), requireLinkKey, async (req, res) => {
  const id = cleanId(req.body?.id);
  const name = cleanName(req.body?.name).replace(/\.md$/i, '');
  if (!id || !name) {
    res.status(400).json({ error: 'Missing note name' });
    return;
  }
  try {
    await requireSpecialId(req, id);
    const meta = await drive.getFileMetadata(req.accessToken, id);
    const ext = meta.name?.match(/\.(md|markdown|txt)$/i)?.[0] || '.md';
    const renamed = await drive.renameItem(req.accessToken, id, `${name}${ext}`);
    const { file, data } = await readSpecial(req);
    Object.values(data.offlineDevices || {}).forEach((device) => {
      const note = device.notes.find((n) => n.id === id);
      if (note) note.name = renamed.name || `${name}${ext}`;
    });
    await writeSpecial(req, file, data);
    res.json({ note: { id, name: renamed.name || `${name}${ext}` }, notes: await noteList(req, data) });
  } catch (err) {
    sparkFail(res, err, 'Note rename failed');
  }
});

router.post('/api/special-notes/delete', express.json({ limit: '32kb' }), requireLinkKey, async (req, res) => {
  const id = cleanId(req.body?.id);
  if (!id) {
    res.status(400).json({ error: 'Missing note id' });
    return;
  }
  try {
    await requireSpecialId(req, id);
    await drive.trashItem(req.accessToken, id);
    const { file, data } = await readSpecial(req);
    const next = withoutSpecialNote(data, id);
    await writeSpecial(req, file, next);
    res.json({ notes: await noteList(req, next) });
  } catch (err) {
    sparkFail(res, err, 'Note delete failed');
  }
});

export { router as specialNotesRouter };
