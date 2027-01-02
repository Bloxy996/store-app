import assert from 'node:assert/strict';
import test from 'node:test';

Object.assign(process.env, { GOOGLE_CLIENT_ID: 'i', GOOGLE_CLIENT_SECRET: 's', GOOGLE_REDIRECT_URI: 'http://x/cb', SESSION_SECRET: 'x'.repeat(32), FRONTEND_URL: 'http://x' });
const { tokenForFolder, asOwner, forgetAssignments } = await import('./drives.js');

const folders = { root: { properties: { storeDrive: 'b@x' } }, kid: { parents: ['root'] }, own: { parents: ['root'], properties: { storeDrive: 'main' } } };
const drives = [{ email: 'b@x', r: 'refresh-b' }];
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });

test('new files use the token of the nearest assigned drive', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) =>
    String(url).includes('oauth2') ? reply({ access_token: 'token-b', expires_in: 3600 }) : reply(folders[new URL(url).pathname.split('/').pop()])
  );
  forgetAssignments();
  assert.equal(await tokenForFolder('main-token', drives, 'kid'), 'token-b');
  assert.equal(await tokenForFolder('main-token', drives, 'own'), 'main-token');
  assert.equal(await tokenForFolder('main-token', [], 'kid'), 'main-token');

  // Only the owner may trash a file: a 403 is retried with the linked drive.
  const used = [];
  await asOwner('main-token', drives, async (token) => {
    used.push(token);
    if (token === 'main-token') throw Object.assign(new Error('no'), { status: 403 });
  });
  assert.deepEqual(used, ['main-token', 'token-b']);
});
