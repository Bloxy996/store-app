// Extra Google accounts used as storage spaces (multi-drive). The store and
// its one folder tree stay in the signed-in account; a folder can be
// assigned to another drive, which is given edit access to it, and new files
// under it are then created with that drive's token, so that account owns
// them and they count against its storage. Everything else (listing,
// reading, saving) keeps using the signed-in account.
//
// The assignment is a Drive property on the folder; the nearest assigned
// ancestor wins. Each linked drive has its own cookie (a single one would
// outgrow the browser's 4 KB limit).
import { getIronSession } from 'iron-session';

import * as drive from './driveClient.js';
import { refreshAccessToken } from './googleAuth.js';
import { sessionOptions } from './session.js';

const MAX_DRIVES = 4;
const MAIN = 'main'; // assignment back to the signed-in account

const slots = (req, res) =>
  Promise.all(Array.from({ length: MAX_DRIVES }, (_, i) => getIronSession(req, res, { ...sessionOptions, cookieName: `store_drive_${i}` })));

// [{ email, r }] for the drives linked in this browser.
async function linkedDrives(req, res) {
  if (!String(req.headers.cookie || '').includes('store_drive_')) return [];
  return (await slots(req, res)).filter((s) => s.refreshToken).map((s) => ({ email: s.email, r: s.refreshToken }));
}

const accessTokens = new Map(); // refresh token -> { token, expiresAt }

async function driveToken({ r }) {
  const cached = accessTokens.get(r);
  if (cached && Date.now() < cached.expiresAt) return cached.token;
  const { access_token, expires_in } = await refreshAccessToken(r);
  accessTokens.set(r, { token: access_token, expiresAt: Date.now() + Math.max(0, (expires_in || 3600) - 60) * 1000 });
  return access_token;
}

const folderCache = new Map(); // `token folderId` -> { at, value }
const FOLDER_TTL_MS = 60 * 1000;

async function assignedDrive(accessToken, folderId) {
  let id = folderId;
  for (let depth = 0; id && depth < 20; depth++) {
    const key = `${accessToken} ${id}`;
    let hit = folderCache.get(key);
    if (!hit || Date.now() - hit.at > FOLDER_TTL_MS) {
      const meta = await drive.getFolderAssignment(accessToken, id);
      hit = { at: Date.now(), value: { drive: meta.properties?.storeDrive, parent: meta.parents?.[0] } };
      if (folderCache.size > 2000) folderCache.clear();
      folderCache.set(key, hit);
    }
    if (hit.value.drive) return hit.value.drive;
    id = hit.value.parent;
  }
  return MAIN;
}

const forgetAssignments = () => folderCache.clear();

// The token a new file in this folder is created with. A drive that isn't
// linked here, or whose access was removed, leaves the file in the main one.
async function tokenForFolder(accessToken, drives, folderId) {
  if (!drives?.length) return accessToken;
  const email = await assignedDrive(accessToken, folderId);
  const target = drives.find((d) => d.email === email);
  if (!target) return accessToken;
  try {
    return await driveToken(target);
  } catch (err) {
    if (err.code === 'invalid_grant') return accessToken;
    throw err;
  }
}

// Drive lets only a file's owner trash or delete it: on a 403, try the
// linked drives.
async function asOwner(accessToken, drives, action) {
  try {
    return await action(accessToken);
  } catch (err) {
    if (err.status !== 403) throw err;
    for (const linked of drives || []) {
      try {
        return await action(await driveToken(linked));
      } catch (other) {
        if (other.status !== 403 && other.status !== 404 && other.code !== 'invalid_grant') throw other;
      }
    }
    throw err;
  }
}

export { MAX_DRIVES, MAIN, slots, linkedDrives, driveToken, forgetAssignments, tokenForFolder, asOwner };
