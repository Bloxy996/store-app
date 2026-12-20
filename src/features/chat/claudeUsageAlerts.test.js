import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

import { showResetAlert } from './claudeUsageAlerts.js';

test('delivery prefers the active service worker over a page notification', async () => {
  const calls = [];
  const worker = {
    getRegistration: async () => ({ active: {} }),
    ready: Promise.resolve({ showNotification: async (...args) => calls.push(args) })
  };
  await showResetAlert('example', worker, class { constructor() { assert.fail('Used page notification'); } });
  assert.equal(calls[0][0], 'Claude usage available');
  assert.equal(calls[0][1].tag, 'store-claude-example');
});

test('delivery falls back when the worker is missing, inactive, or fails', async () => {
  const calls = [];
  class NotificationClass { constructor(title) { calls.push(title); } }
  await showResetAlert('example', undefined, NotificationClass);
  await showResetAlert('example', { getRegistration: async () => ({ active: null }) }, NotificationClass);
  await showResetAlert('example', {
    getRegistration: async () => ({ active: {} }),
    ready: Promise.resolve({ showNotification: async () => { throw new Error('Worker could not notify'); } })
  }, NotificationClass);
  assert.deepEqual(calls, Array(3).fill('Claude usage available'));
});

test('delivery rejects for the tracker to report if neither mechanism works', async () => {
  await assert.rejects(showResetAlert('example', undefined, class {
    constructor() { throw new Error('Page could not notify'); }
  }), /Page could not notify/);
});

const workerScript = readFileSync(new URL('../../../public/reset-alert-sw.js', import.meta.url), 'utf8');

async function clickResetNotification(tag, urls, focusSucceeds = true) {
  const calls = [];
  let listener;
  const scope = 'https://example.com/store-app/';
  runInNewContext(workerScript, { URL, self: {
    registration: { scope },
    clients: {
      matchAll: async () => urls.map((url) => ({
        url,
        focus: async () => {
          calls.push(['focus', url]);
          if (!focusSucceeds) throw new Error('Window closed');
          return {};
        }
      })),
      openWindow: async (url) => calls.push(['open', url])
    },
    addEventListener: (type, handle) => {
      assert.equal(type, 'notificationclick');
      listener = handle;
    }
  } });
  let done;
  listener({
    notification: { tag, close: () => calls.push(['close']) },
    waitUntil: (promise) => { done = promise; }
  });
  await done;
  return calls;
}

test('a reset notification click focuses an existing scoped app window', async () => {
  const app = 'https://example.com/store-app/?edit=1';
  assert.deepEqual(await clickResetNotification('store-claude-example', ['https://example.com/other/', app]), [['close'], ['focus', app]]);
});

test('a reset notification click otherwise opens the app at its deployment base', async () => {
  const app = 'https://example.com/store-app/';
  assert.deepEqual(await clickResetNotification('store-claude-example', ['https://example.com/other/']), [['close'], ['open', app]]);
  assert.deepEqual(await clickResetNotification('store-claude-example', [app], false), [['close'], ['focus', app], ['open', app]]);
});

test('a reset notification never focuses the Sparks capture sheet', async () => {
  const app = 'https://example.com/store-app/';
  const sheet = `${app}?shared=1&embed=spark`;
  assert.deepEqual(await clickResetNotification('store-claude-example', [sheet, app]), [['close'], ['focus', app]]);
  assert.deepEqual(await clickResetNotification('store-claude-example', [sheet]), [['close'], ['open', app]]);
});

test('the reset notification listener ignores unrelated alerts', async () => {
  assert.deepEqual(await clickResetNotification('other-feature', []), []);
});
