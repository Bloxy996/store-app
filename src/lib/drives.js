// Multi-drive (server/src/drives.js): calls for the Store settings.
import { BACKEND_URL } from './vaultConfig.js';

async function call(path, method = 'GET', body) {
  const res = await fetch(`${BACKEND_URL}${path}`, {
    method,
    credentials: 'include',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body && JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Drive request failed (${res.status})`);
  return data;
}

const loadDrives = () => call('/api/drives');
const assignDrive = (folderId, drive) => call('/api/drives/assign', 'POST', { folderId, drive });
const transferFile = (fileId, drive) => call('/api/drives/transfer', 'POST', { fileId, drive });
const removeDrive = (email) => call(`/api/drives/${encodeURIComponent(email)}`, 'DELETE');
const addDriveUrl = (returnTo) => `${BACKEND_URL}/auth/add-drive?returnTo=${encodeURIComponent(returnTo)}`;

export { loadDrives, assignDrive, transferFile, removeDrive, addDriveUrl };
