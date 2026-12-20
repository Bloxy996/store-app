import assert from 'node:assert/strict';
import { test } from 'node:test';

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
