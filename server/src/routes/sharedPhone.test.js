import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { sealData } from 'iron-session';

process.env.GOOGLE_CLIENT_ID ||= 'client-id';
process.env.GOOGLE_CLIENT_SECRET ||= 'client-secret';
process.env.GOOGLE_REDIRECT_URI ||= 'http://localhost/callback';
process.env.SESSION_SECRET ||= 'test-session-secret-with-at-least-32-characters';
process.env.FRONTEND_URL ||= 'http://localhost:5173';

const { tasksRouter } = await import('./tasks.js');
const { specialNotesRouter } = await import('./specialNotes.js');
const { sparksRouter } = await import('./sparks.js');

function fakeResponse(body, status = 200, headers = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(text, { status, headers: { 'content-type': 'application/json', ...headers } });
}

test('linked-phone spark, task and special-note routes share and edit Drive data', async () => {
  const files = new Map([
    ['store-folder', { id: 'store-folder', name: '.store', parents: ['vault-root'], mimeType: 'application/vnd.google-apps.folder', trashed: false }]
  ]);
  files.set('spark-file', { id: 'spark-file', name: 'spark.txt', parents: ['store-folder'], content: 'older\t100\tideas\t\t\tOlder spark\nshared\t200\tinbox\t\t\tMain copy', modifiedTime: '1', trashed: false });
  files.set('inbox-file', { id: 'inbox-file', name: 'spark-inbox-2.txt', parents: ['store-folder'], content: 'newest\t300\tideas\t\t\t~u=1;t=mobile\tNewest spark\nshared\t200\tinbox\t\t\tDuplicate copy', modifiedTime: '2', trashed: false });
  let fileCounter = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === '127.0.0.1') return realFetch(url, options);
    if (parsed.origin === 'https://oauth2.googleapis.com' && parsed.pathname === '/token') {
      return fakeResponse({ access_token: 'access-token', expires_in: 3600 });
    }
    if (parsed.origin === 'https://www.googleapis.com') {
      if (parsed.pathname === '/upload/drive/v3/files' && options.method === 'POST') {
        const body = String(options.body);
        const meta = JSON.parse(body.match(/\r\n\r\n(\{.*?\})\r\n/s)?.[1] || '{}');
        const content = body.split(`Content-Type: ${meta.mimeType}\r\n\r\n`)[1]?.split('\r\n--')[0] || '';
        const id = `file-${String(++fileCounter).padStart(8, '0')}`;
        files.set(id, { id, ...meta, content, modifiedTime: '1', trashed: false });
        return fakeResponse({ id, name: meta.name, modifiedTime: '1', parents: meta.parents });
      }
      const uploadMatch = parsed.pathname.match(/^\/upload\/drive\/v3\/files\/([^/]+)$/);
      if (uploadMatch && options.method === 'PATCH') {
        const file = files.get(uploadMatch[1]);
        file.content = String(options.body);
        file.modifiedTime = String(Date.now());
        return fakeResponse({ id: file.id, name: file.name, modifiedTime: file.modifiedTime });
      }
      const fileMatch = parsed.pathname.match(/^\/drive\/v3\/files\/([^/]+)$/);
      if (fileMatch) {
        const file = files.get(fileMatch[1]);
        if (!file) return fakeResponse({ error: 'missing' }, 404);
        if (options.method === 'PATCH') {
          Object.assign(file, JSON.parse(String(options.body)));
          return fakeResponse({ id: file.id, name: file.name });
        }
        if (parsed.searchParams.get('alt') === 'media') return new Response(file.content || '');
        return fakeResponse({ id: file.id, name: file.name, modifiedTime: file.modifiedTime || '1', parents: file.parents });
      }
      if (parsed.pathname === '/drive/v3/files') {
        const q = parsed.searchParams.get('q') || '';
        const exact = q.match(/'([^']+)' in parents and name = '([^']+)'/);
        if (exact) {
          const found = [...files.values()].filter((file) => file.parents?.includes(exact[1]) && file.name === exact[2] && !file.trashed);
          return fakeResponse({ files: found.map((file) => ({ id: file.id, name: file.name, modifiedTime: file.modifiedTime || '1', parents: file.parents, mimeType: file.mimeType })) });
        }
        const parentOnly = q.match(/'([^']+)' in parents/);
        if (parentOnly) {
          const found = [...files.values()].filter((file) => file.parents?.includes(parentOnly[1]) && !file.trashed && file.mimeType !== 'application/vnd.google-apps.folder');
          return fakeResponse({ files: found.map((file) => ({ id: file.id, name: file.name, modifiedTime: file.modifiedTime || '1', parents: file.parents, mimeType: file.mimeType })) });
        }
      }
    }
    return fakeResponse({ error: `unmocked ${url}` }, 500);
  };

  const app = express();
  app.use(tasksRouter);
  app.use(specialNotesRouter);
  app.use(sparksRouter);
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const key = await sealData({ r: 'refresh-token', f: 'store-folder', s: 'spark-file' }, { password: process.env.SESSION_SECRET, ttl: 0 });
    const auth = { authorization: `Bearer ${key}`, 'content-type': 'application/json' };
    const call = async (path, method = 'GET', body) => {
      const res = await fetch(base + path, { method, headers: auth, body: body ? JSON.stringify(body) : undefined });
      const data = await res.json();
      assert.equal(res.status, 200, `${method} ${path}: ${JSON.stringify(data)}`);
      return data;
    };

    const recent = await call('/api/sparks/recent?limit=10');
    assert.deepEqual(recent.sparks.map((spark) => spark.id), ['newest', 'shared', 'older']);
    assert.equal(recent.sparks[0].text, 'Newest spark');
    assert.equal(recent.sparks[0].untriaged, true);
    assert.deepEqual(recent.sparks[0].tags, ['mobile']);

    assert.deepEqual((await call('/api/tasks')).tasks, []);
    const added = await call('/api/tasks/mutate', 'POST', { op: 'add', id: 'task-one', text: 'Ship tasks', tag: 'release' });
    assert.equal(added.tasks[0].text, 'Ship tasks');
    assert.equal(added.tasks[0].tag, 'release');

    assert.deepEqual((await call('/api/special-notes')).notes, []);
    const created = await call('/api/special-notes/create', 'POST', { name: 'Quest log' });
    assert.equal(created.note.name, 'Quest log.md');
    assert.equal(created.note.bookmark, true);
    const noteId = created.note.id;
    const opened = await call('/api/special-notes/content', 'POST', { id: noteId });
    assert.match(opened.content, /# Quest log/);
    const saved = await call('/api/special-notes/save', 'POST', { id: noteId, content: 'updated body', baseModifiedTime: opened.note.modifiedTime });
    assert.equal(saved.ok, true);
    assert.ok(saved.modifiedTime);
    const staleRename = await fetch(`${base}/api/special-notes/rename`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ id: noteId, name: 'Wrong race', baseModifiedTime: opened.note.modifiedTime })
    });
    assert.equal(staleRename.status, 409);
    assert.equal((await call('/api/special-notes/rename', 'POST', { id: noteId, name: 'Main quest', baseModifiedTime: saved.modifiedTime })).note.name, 'Main quest.md');
    const list = await call('/api/special-notes');
    assert.equal(list.notes[0].name, 'Main quest.md');
    assert.equal(list.notes[0].bookmark, true);
    const stale = await fetch(`${base}/api/special-notes/save`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ id: noteId, content: 'stale overwrite', baseModifiedTime: opened.note.modifiedTime })
    });
    assert.equal(stale.status, 409);
    await call('/api/special-notes/delete', 'POST', { id: noteId });
    assert.deepEqual((await call('/api/special-notes')).notes, []);

    // Bookmarked non-notes are never offered to the text editor, and ids
    // outside the linked vault cannot be opened through the shared metadata.
    files.set('image-000001', { id: 'image-000001', name: 'map.png', parents: ['vault-root'], content: 'png-bytes', modifiedTime: '1', trashed: false });
    files.set('outside-0001', { id: 'outside-0001', name: 'Outside.md', parents: ['outside-root'], content: 'secret', modifiedTime: '1', trashed: false });
    const storeFile = [...files.values()].find((file) => file.name === 'special-notes.json' && file.parents?.includes('store-folder'));
    storeFile.content = JSON.stringify({ version: 1, bookmarks: { 'image-000001': { on: true, updatedAt: 1 }, 'outside-0001': { on: true, updatedAt: 1 } }, offlineDevices: {} });
    assert.deepEqual((await call('/api/special-notes')).notes, []);
    const outside = await fetch(`${base}/api/special-notes/content`, { method: 'POST', headers: auth, body: JSON.stringify({ id: 'outside-0001' }) });
    assert.equal(outside.status, 401); // sparkFail maps the 404 membership failure to relinking

    files.set('plain-000001', { id: 'plain-000001', name: 'Plain', parents: ['vault-root'], content: 'plain body', modifiedTime: '1', trashed: false });
    storeFile.content = JSON.stringify({ version: 1, bookmarks: { 'plain-000001': { on: true, updatedAt: 1 } }, offlineDevices: {} });
    assert.equal((await call('/api/special-notes')).notes[0].name, 'Plain');
    assert.equal((await call('/api/special-notes/rename', 'POST', { id: 'plain-000001', name: 'Plan v2.0', baseModifiedTime: '1' })).note.name, 'Plan v2.0.md');
  } finally {
    globalThis.fetch = realFetch;
    server.close();
  }
});
