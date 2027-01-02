import express, { Router } from 'express';

import { requireLinkKey, sparkFail } from './sparks.js';
import * as drive from '../driveClient.js';
import { asOwner, tokenForFolder } from '../drives.js';
import {
  SPECIAL_NOTES_FILE_NAME,
  bookmarkedIds,
  offlineMirrorNotes,
  mergeSpecialNotes,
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
const isNoteName = (name) => {
  const ext = String(name || '').match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  return ext === undefined || ext === 'md' || ext === 'markdown' || ext === 'txt';
};

async function readSpecial(req) {
  const file = await drive.findChildFile(req.accessToken, req.link.f, SPECIAL_NOTES_FILE_NAME);
  if (!file) return { file: null, data: parseSpecialNotesFile('') };
  return { file, data: parseSpecialNotesFile(await drive.getFileContent(req.accessToken, file.id)) };
}

async function writeSpecial(req, file, data, base = null) {
  if (!file) {
    const appeared = await drive.findChildFile(req.accessToken, req.link.f, SPECIAL_NOTES_FILE_NAME);
    if (!appeared) {
      await drive.createFile(req.accessToken, req.link.f, SPECIAL_NOTES_FILE_NAME, serializeSpecialNotesFile(data), 'application/json');
      return data;
    }
    file = appeared;
  }
  let next = data;
  if (base) {
    const raw = await drive.getFileContent(req.accessToken, file.id);
    const remote = parseSpecialNotesFile(raw);
    if (raw !== serializeSpecialNotesFile(base)) next = mergeSpecialNotes(base, data, remote);
  }
  await drive.updateFileContent(req.accessToken, file.id, serializeSpecialNotesFile(next), 'application/json');
  return next;
}

async function vaultRootId(req) {
  const storeMeta = await drive.getFileMetadata(req.accessToken, req.link.f);
  return storeMeta.parents?.[0] || '';
}

// A file id in shared JSON is only data written by another editor, not proof
// that it belongs to this vault. Walk its Drive parents before letting the
// bearer key read or write it.
async function isWithinVault(req, id) {
  const root = await vaultRootId(req);
  if (!root) return false;
  const queue = [id];
  const seen = new Set();
  while (queue.length && seen.size < 50) {
    const current = queue.shift();
    if (!current || seen.has(current)) continue;
    seen.add(current);
    if (current === root) return true;
    const meta = await drive.getFileMetadata(req.accessToken, current);
    const parents = Array.isArray(meta.parents) ? meta.parents : [];
    if (parents.includes(root)) return true;
    queue.push(...parents);
  }
  return false;
}

async function noteList(req, data) {
  const byId = new Map();
  await Promise.all(offlineMirrorNotes(data).filter((note) => isNoteName(note.name)).map(async (note) => {
    try {
      if (await isWithinVault(req, note.id)) byId.set(note.id, { id: note.id, name: note.name, bookmark: false, offline: true });
    } catch {
      // Missing/trashed mirror rows drop out with the note.
    }
  }));
  await Promise.all(bookmarkedIds(data).map(async (id) => {
    try {
      const meta = await drive.getFileMetadata(req.accessToken, id);
      if (!isNoteName(meta.name) || !(await isWithinVault(req, id))) return;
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
  const meta = await drive.getFileMetadata(req.accessToken, id);
  if (!isNoteName(meta.name) || !(await isWithinVault(req, id))) throw Object.assign(new Error('Not a special note'), { status: 404 });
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
    const vaultRoot = await vaultRootId(req);
    if (!vaultRoot) throw Object.assign(new Error('Store folder missing'), { status: 404 });
    const created = await drive.createFile(await tokenForFolder(req.accessToken, req.link.d, vaultRoot), vaultRoot, `${name}.md`, `# ${name}\n\n`, 'text/markdown');
    const { file, data } = await readSpecial(req);
    const next = withBookmark(data, created.id, true);
    const written = await writeSpecial(req, file, next, data);
    res.json({ note: { id: created.id, name: created.name, bookmark: true, offline: false }, notes: await noteList(req, written) });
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
    res.json({ note: { id, name: meta.name || 'Untitled.md', modifiedTime: meta.modifiedTime || '' }, content: await drive.getFileContent(req.accessToken, id) });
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
  const baseModifiedTime = String(req.body?.baseModifiedTime || '');
  if (!baseModifiedTime) {
    res.status(400).json({ error: 'Missing note revision' });
    return;
  }
  try {
    await requireSpecialId(req, id);
    const before = await drive.getFileMetadata(req.accessToken, id);
    if ((before.modifiedTime || '') !== baseModifiedTime) {
      res.status(409).json({ error: 'The note changed elsewhere. Reopen it before saving.' });
      return;
    }
    const updated = await drive.updateFileContent(req.accessToken, id, req.body.content, 'text/markdown');
    res.json({ ok: true, modifiedTime: updated.modifiedTime || '' });
  } catch (err) {
    sparkFail(res, err, 'Note save failed');
  }
});

router.post('/api/special-notes/rename', express.json({ limit: '32kb' }), requireLinkKey, async (req, res) => {
  const id = cleanId(req.body?.id);
  const name = cleanName(req.body?.name).replace(/\.md$/i, '');
  const baseModifiedTime = String(req.body?.baseModifiedTime || '');
  if (!id || !name) {
    res.status(400).json({ error: 'Missing note name' });
    return;
  }
  if (!baseModifiedTime) {
    res.status(400).json({ error: 'Missing note revision' });
    return;
  }
  try {
    await requireSpecialId(req, id);
    const meta = await drive.getFileMetadata(req.accessToken, id);
    if ((meta.modifiedTime || '') !== baseModifiedTime) {
      res.status(409).json({ error: 'The note changed elsewhere. Reopen it before renaming.' });
      return;
    }
    const ext = meta.name?.match(/\.[a-z0-9]+$/i)?.[0] || '.md';
    const renamed = await drive.renameItem(req.accessToken, id, `${name}${ext}`);
    const { file, data } = await readSpecial(req);
    const base = parseSpecialNotesFile(serializeSpecialNotesFile(data));
    Object.values(data.offlineDevices || {}).forEach((device) => {
      const note = device.notes.find((n) => n.id === id);
      if (note) note.name = renamed.name || `${name}${ext}`;
    });
    const written = await writeSpecial(req, file, data, base);
    res.json({ note: { id, name: renamed.name || `${name}${ext}`, modifiedTime: renamed.modifiedTime || '' }, notes: await noteList(req, written) });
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
    await asOwner(req.accessToken, req.link.d, (token) => drive.trashItem(token, id));
    const { file, data } = await readSpecial(req);
    const next = withoutSpecialNote(data, id);
    const written = await writeSpecial(req, file, next, data);
    res.json({ notes: await noteList(req, written) });
  } catch (err) {
    sparkFail(res, err, 'Note delete failed');
  }
});

export { router as specialNotesRouter };
