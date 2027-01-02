import express, { Router } from 'express';

import * as drive from '../driveClient.js';
import { MAIN, driveToken, linkedDrives, slots } from '../drives.js';
import { requireAuth } from './drive.js';

const router = Router();

const fail = (res, err, label) => {
  console.error(label, err);
  const status = err.status && err.status !== 401 ? err.status : 502;
  res.status(status).json({ error: `${label}${err.reason ? `: ${err.reason}` : ''}` });
};

// { drives: [{ email, ok }], assigned: { folderId: email | 'main' } }
router.get('/api/drives', requireAuth, async (req, res) => {
  try {
    const linked = await linkedDrives(req, res);
    const drives = await Promise.all(linked.map(async (d) => ({ email: d.email, ok: await driveToken(d).then(() => true, () => false) })));
    const folders = await drive.listAssignedFolders(req.accessToken);
    res.json({ drives, assigned: Object.fromEntries(folders.map((f) => [f.id, f.properties?.storeDrive])) });
  } catch (err) {
    fail(res, err, 'Could not load drives');
  }
});

// { folderId, drive: email | 'main' | null (same as the folder above) }
router.post('/api/drives/assign', requireAuth, express.json(), async (req, res) => {
  const { folderId, drive: to = null } = req.body || {};
  try {
    const linked = await linkedDrives(req, res);
    if (!folderId || (to && to !== MAIN && !linked.some((d) => d.email === to))) {
      res.status(400).json({ error: 'Unknown folder or drive' });
      return;
    }
    if (to && to !== MAIN) await drive.shareWith(req.accessToken, folderId, to);
    await drive.setFolderAssignment(req.accessToken, folderId, to);
    res.json({ ok: true });
  } catch (err) {
    fail(res, err, 'Could not assign the folder');
  }
});

// Hands one existing file to a drive (ownership transfer: same id, same
// folder, its storage counts there). { fileId, drive: email | 'main' }
router.post('/api/drives/transfer', requireAuth, express.json(), async (req, res) => {
  const { fileId, drive: to } = req.body || {};
  try {
    const linked = await linkedDrives(req, res);
    const accounts = [{ email: await drive.accountEmail(req.accessToken), token: () => req.accessToken, main: true }, ...linked.map((d) => ({ email: d.email, token: () => driveToken(d) }))];
    const target = accounts.find((a) => (to === MAIN ? a.main : a.email === to));
    const meta = await drive.getOwnership(req.accessToken, fileId);
    const owner = accounts.find((a) => a.email === meta.owners?.[0]?.emailAddress);
    if (!target || !owner) {
      res.status(400).json({ error: 'That file belongs to an account that is not linked' });
      return;
    }
    if (owner !== target) {
      await drive.transferOwnership(await owner.token(), await target.token(), fileId, target.email);
      // Drive may move a transferred file to the new owner's top level.
      const after = await drive.getOwnership(req.accessToken, fileId);
      const parent = meta.parents?.[0];
      if (parent && !after.parents?.includes(parent)) await drive.moveItem(await target.token(), fileId, parent, after.parents?.join(',') || '');
    }
    res.json({ moved: owner !== target });
  } catch (err) {
    fail(res, err, 'Could not move the file');
  }
});

// Unlinks a drive. Its files stay where they are, still owned by it.
router.delete('/api/drives/:email', requireAuth, async (req, res) => {
  try {
    for (const slot of await slots(req, res)) {
      if (slot.email !== req.params.email) continue;
      for (const f of await drive.listSharedFolders(req.accessToken, slot.email)) {
        await drive.unshare(req.accessToken, f.id, slot.email);
        if (f.properties?.storeDrive === slot.email) await drive.setFolderAssignment(req.accessToken, f.id, null);
        // Last, so a failed removal still finds the folder when retried.
        await drive.clearSharedMark(req.accessToken, f.id, slot.email);
      }
      slot.destroy();
    }
    res.json({ ok: true });
  } catch (err) {
    fail(res, err, 'Could not remove the drive');
  }
});

export { router as drivesRouter };
