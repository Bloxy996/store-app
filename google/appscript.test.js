import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('./appscript.gs', import.meta.url), 'utf8');

function makeOutput(text) {
  return {
    text,
    mimeType: null,
    setMimeType(type) {
      this.mimeType = type;
      return this;
    }
  };
}

function makeBlob(content, type = 'text/plain') {
  const bytes = Array.from(Buffer.from(String(content), 'utf8'));
  return {
    content,
    type,
    getDataAsString: () => String(content),
    getBytes: () => bytes,
    getContentType: () => type
  };
}

function makeContext() {
  const state = {
    props: { STORE_SECRET: 'secret' },
    meta: {},
    driveAppFiles: {},
    listFiles: [],
    listHandler: null,
    created: [],
    updates: [],
    queries: [],
    fetches: [],
    fetchHandler: null
  };
  const context = {
    state,
    ContentService: {
      MimeType: { JSON: 'application/json', TEXT: 'text/plain' },
      createTextOutput: (text) => makeOutput(text)
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key) => state.props[key] ?? null,
        setProperty: (key, value) => {
          state.props[key] = value;
        },
        deleteProperty: (key) => {
          delete state.props[key];
        },
        getProperties: () => ({ ...state.props })
      })
    },
    DriveApp: {
      getRootFolder: () => ({}),
      getFileById: (id) => {
        if (!state.driveAppFiles[id]) throw new Error(`missing file ${id}`);
        return { getBlob: () => state.driveAppFiles[id] };
      }
    },
    Drive: {
      Files: {
        list: (args) => {
          state.queries.push(args);
          if (state.listHandler) return { files: state.listHandler(args) };
          const q = String(args?.q || '');
          const parentIds = [...q.matchAll(/'([^']+)' in parents/g)].map((m) => m[1]);
          const nameMatch = /name = '((?:\\'|[^'])*)'/.exec(q);
          const exactName = nameMatch?.[1].replace(/\'/g, "'");
          return {
            files: state.listFiles.filter((file) => {
              if (file.trashed) return false;
              if (exactName && file.name !== exactName) return false;
              if (parentIds.length && Array.isArray(file.parents) && !file.parents.some((parent) => parentIds.includes(parent))) return false;
              if (q.includes("mimeType = 'application/vnd.google-apps.folder'") && file.mimeType !== 'application/vnd.google-apps.folder') return false;
              if (q.includes("not mimeType contains 'vnd.google-apps'") && String(file.mimeType || '').startsWith('application/vnd.google-apps')) return false;
              return true;
            })
          };
        },
        get: (id) => {
          if (!state.meta[id]) throw new Error(`missing metadata ${id}`);
          return state.meta[id];
        },
        create: (resource, blob, args) => {
          const file = {
            id: `made${String(state.created.length + 1).padStart(6, '0')}`,
            name: resource.name,
            parents: resource.parents,
            mimeType: resource.mimeType,
            modifiedTime: 'now',
            content: blob?.content || '',
            args
          };
          state.created.push(file);
          state.meta[file.id] = file;
          state.driveAppFiles[file.id] = makeBlob(file.content, file.mimeType);
          state.listFiles.push(file);
          return file;
        },
        update: (resource, id, blob, args) => {
          const prior = state.meta[id] || { id };
          const file = { ...prior, ...resource, id, args };
          if (blob) {
            file.content = blob.content;
            state.driveAppFiles[id] = makeBlob(blob.content, blob.type);
          }
          file.modifiedTime = 'later';
          state.updates.push(file);
          state.meta[id] = file;
          return { id, name: file.name, modifiedTime: 'later', ...resource };
        }
      },
      Drives: {
        list: () => ({ drives: [] })
      }
    },
    UrlFetchApp: {
      fetch: (url, options) => {
        state.fetches.push({ url, options });
        const result = state.fetchHandler?.(url, options) || {};
        return {
          getResponseCode: () => result.code || 200,
          getAllHeaders: () => result.headers || {},
          getBlob: () => result.blob || makeBlob('', 'application/octet-stream')
        };
      }
    },
    ScriptApp: {
      getOAuthToken: () => 'oauth-token'
    },
    Utilities: {
      Charset: { UTF_8: 'UTF-8' },
      DigestAlgorithm: { SHA_256: 'SHA-256' },
      computeDigest: (_algorithm, text) => Array.from(crypto.createHash('sha256').update(text).digest()).map((b) => (b > 127 ? b - 256 : b)),
      base64Encode: (bytes) => Buffer.from(bytes).toString('base64'),
      newBlob: (content, type) => makeBlob(content, type),
      getUuid: () => crypto.randomUUID()
    }
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  return { context, state };
}

function post(context, body) {
  const out = context.doPost({ postData: { contents: JSON.stringify(body) } });
  return JSON.parse(out.text);
}

function get(context, parameter) {
  const out = context.doGet({ parameter });
  return JSON.parse(out.text);
}

const id = (prefix) => `${prefix}${'x'.repeat(Math.max(0, 10 - prefix.length))}`;

test('proxy creates typed editor files without forcing a markdown extension', () => {
  const { context, state } = makeContext();
  const out = post(context, { secret: 'secret', action: 'createFile', folderId: id('folder'), name: 'Board.canvas', content: '{}', mimeType: 'application/json' });
  assert.equal(out.name, 'Board.canvas');
  assert.equal(out.mimeType, 'application/json');
  assert.equal(state.created[0].content, '{}');
});

test('proxy moves and permanently deletes through Drive actions', () => {
  const { context, state } = makeContext();
  const moved = post(context, { secret: 'secret', action: 'move', id: id('file'), newParentId: id('new'), oldParentId: id('old') });
  assert.equal(moved.id, id('file'));
  assert.equal(state.updates[0].args.addParents, id('new'));
  assert.equal(state.updates[0].args.removeParents, id('old'));

  const deleted = post(context, { secret: 'secret', action: 'delete', id: id('file') });
  assert.equal(deleted.deleted, true);
  assert.equal(state.fetches.at(-1).options.method, 'delete');
});

test('vault listing includes every non-Google-native file and its size', () => {
  const { context, state } = makeContext();
  state.listFiles = [{ id: id('song'), name: 'Tune.song', mimeType: 'application/json', size: '20' }];
  const out = get(context, { secret: 'secret', action: 'listStoreFiles', folders: id('folder') });
  assert.equal(out.files[0].name, 'Tune.song');
  assert.match(state.queries[0].q, /not mimeType contains 'vnd\.google-apps'/);
  assert.match(state.queries[0].fields, /size/);
});

test('binary downloads use ranged Drive requests and resumable upload sessions hide the OAuth token', () => {
  const { context, state } = makeContext();
  state.fetchHandler = () => ({
    headers: { 'Content-Range': 'bytes 0-3/10' },
    blob: {
      getBytes: () => [1, 2, 3, 4],
      getContentType: () => 'video/mp4'
    }
  });
  const part = get(context, { secret: 'secret', action: 'getBlobRange', id: id('media'), start: 0, end: 3 });
  assert.equal(part.base64, Buffer.from([1, 2, 3, 4]).toString('base64'));
  assert.equal(part.size, 10);
  assert.equal(state.fetches[0].options.headers.Range, 'bytes=0-3');
  assert.equal(state.fetches[0].options.headers.Authorization, 'Bearer oauth-token');

  state.fetchHandler = () => ({ headers: { Location: 'https://upload.example/session' } });
  const upload = post(context, { secret: 'secret', action: 'startUpload', folderId: id('folder'), name: 'clip.mp4', mimeType: 'video/mp4', size: 100, origin: 'https://store.example' });
  assert.equal(upload.url, 'https://upload.example/session');
  const start = state.fetches.at(-1);
  assert.equal(start.options.headers['X-Upload-Content-Length'], '100');
  assert.equal(start.options.headers.Origin, 'https://store.example');
  assert.equal(start.options.followRedirects, false);
});

test('phone keys need no master secret and append media sparks as inbox files', () => {
  const { context, state } = makeContext();
  const folderId = id('folder');
  const sparkId = id('spark');
  state.meta[folderId] = { id: folderId, name: '.store', parents: [id('root')] };
  state.meta[sparkId] = { id: sparkId, name: 'spark.txt', parents: [folderId] };
  state.driveAppFiles[sparkId] = makeBlob('', 'text/plain');

  const linked = post(context, { secret: 'secret', action: 'createPhoneLink', folderId, sparkFileId: sparkId });
  assert.match(linked.key, /^as1[a-f0-9]{40}$/);

  const denied = post(context, { action: 'phone', key: 'wrong', path: '/api/sparks/categories' });
  assert.equal(denied.status, 401);

  const spark = {
    id: 'spark-one',
    createdAt: 10,
    category: 'inbox/media',
    text: 'caption',
    tags: ['tag'],
    imageFileIds: [id('image')],
    audioFileIds: [id('audio')],
    videoFileIds: [id('video')]
  };
  const appended = post(context, {
    action: 'phone',
    key: linked.key,
    method: 'POST',
    path: '/api/sparks/append',
    body: JSON.stringify({ sparks: [spark] })
  });
  assert.equal(appended.status, 200);
  assert.equal(appended.body.saved, 1);
  const inbox = state.created.find((file) => file.name.startsWith('spark-inbox-'));
  assert.ok(inbox);
  assert.match(inbox.content, /spark-one\t10\tinbox\/media\t\timagexxxxx/);
  assert.match(inbox.content, /~u=1;t=tag;a=audioxxxxx;v=videoxxxxx/);

  const recent = post(context, { action: 'phone', key: linked.key, method: 'GET', path: '/api/sparks/recent?limit=8' });
  assert.equal(recent.status, 200);
  assert.equal(recent.body.sparks[0].id, 'spark-one');
  assert.equal(recent.body.sparks[0].mediaKind, 'video');
  assert.equal(recent.body.sparks[0].mediaCount, 3);
  assert.equal(recent.body.sparks[0].mediaFileIds, undefined);
});

test('phone task mutations create the shared task file without the master secret', () => {
  const { context, state } = makeContext();
  const folderId = id('folder');
  const sparkId = id('spark');
  state.meta[folderId] = { id: folderId, name: '.store', parents: [id('root')] };
  state.meta[sparkId] = { id: sparkId, name: 'spark.txt', parents: [folderId] };
  const linked = post(context, { secret: 'secret', action: 'createPhoneLink', folderId, sparkFileId: sparkId });
  state.listFiles = [];

  const changed = post(context, {
    action: 'phone',
    key: linked.key,
    method: 'POST',
    path: '/api/tasks/mutate',
    body: JSON.stringify({ op: 'add', text: 'water plants', tag: '#home' })
  });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.tasks.length, 1);
  assert.equal(changed.body.tasks[0].text, 'water plants');
  assert.equal(changed.body.tasks[0].tag, 'home');
  assert.equal(state.created.find((file) => file.name === 'tasks.json').mimeType, 'application/json');
});

test('phone special notes create, read, save, rename and delete vault notes', () => {
  const { context, state } = makeContext();
  const rootId = id('root');
  const folderId = id('folder');
  const sparkId = id('spark');
  state.meta[rootId] = { id: rootId, name: 'Vault', parents: [] };
  state.meta[folderId] = { id: folderId, name: '.store', parents: [rootId] };
  state.meta[sparkId] = { id: sparkId, name: 'spark.txt', parents: [folderId] };
  const linked = post(context, { secret: 'secret', action: 'createPhoneLink', folderId, sparkFileId: sparkId });
  const phone = (path, payload) => post(context, {
    action: 'phone',
    key: linked.key,
    method: 'POST',
    path,
    body: JSON.stringify(payload)
  });

  const created = phone('/api/special-notes/create', { name: 'Plane notes' });
  assert.equal(created.status, 200);
  assert.equal(created.body.note.name, 'Plane notes.md');
  assert.equal(created.body.notes.length, 1);
  const noteId = created.body.note.id;
  assert.equal(state.meta[noteId].parents[0], rootId);

  const read = phone('/api/special-notes/content', { id: noteId });
  assert.equal(read.status, 200);
  assert.equal(read.body.content, '# Plane notes\n\n');

  const saved = phone('/api/special-notes/save', { id: noteId, content: '# Plane notes\n\nBody', baseModifiedTime: read.body.note.modifiedTime });
  assert.equal(saved.status, 200);
  assert.equal(state.driveAppFiles[noteId].getDataAsString(), '# Plane notes\n\nBody');

  const stale = phone('/api/special-notes/save', { id: noteId, content: 'conflict', baseModifiedTime: 'before' });
  assert.equal(stale.status, 409);

  const renamed = phone('/api/special-notes/rename', { id: noteId, name: 'Wing notes', baseModifiedTime: saved.body.modifiedTime });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.note.name, 'Wing notes.md');

  const deleted = phone('/api/special-notes/delete', { id: noteId });
  assert.equal(deleted.status, 200);
  assert.equal(deleted.body.notes.length, 0);
  assert.equal(state.meta[noteId].trashed, true);

  const denied = phone('/api/special-notes/content', { id: noteId });
  assert.equal(denied.status, 401);
});

test('proxy checks outside links without exposing private network addresses', () => {
  const { context, state } = makeContext();
  state.fetchHandler = (url) => {
    if (url === 'https://example.com/start') return { code: 301, headers: { Location: '/next' } };
    if (url === 'https://example.com/next') return { code: 200 };
    if (url === 'https://missing.example/') return { code: 404 };
    return { code: 500 };
  };
  const out = post(context, {
    secret: 'secret',
    action: 'checkLinks',
    urls: ['https://example.com/start', 'https://missing.example/', 'http://127.0.0.1/admin', 'notaurl']
  });
  assert.deepEqual(out.results.map((r) => r.state), ['ok', 'gone', 'unknown', 'unknown']);
  assert.equal(state.fetches.some((f) => f.url.includes('127.0.0.1')), false);
});
