import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

import { claimResetAlert, scheduleResetAlerts, showResetAlert } from './claudeUsageAlerts.js';

function alertClock(accounts) {
  let clock = 100;
  let timer;
  let enabled = true;
  const delivered = [];
  const scheduler = scheduleResetAlerts({
    read: () => accounts,
    enabled: () => enabled,
    deliver: (...args) => delivered.push(args),
    now: () => clock,
    schedule: (callback, delay) => (timer = { at: clock + delay, callback }),
    cancel: (handle) => { if (timer === handle) timer = null; }
  });
  return {
    ...scheduler,
    delivered,
    setEnabled: (value) => { enabled = value; scheduler.refresh(); },
    next: () => timer?.at,
    jump: (time) => { clock = time; },
    advance: (time) => { clock = time; if (timer?.at <= clock) timer.callback(); }
  };
}

test('the app schedules the next account-wide reset and delivers each once after a late wake', () => {
  const clock = alertClock([
    { email: 'FIRST@example.com', sessionEnds: 300, sessionLimited: true, weeklyEnds: 500 },
    { email: 'second@example.com', weeklyEnds: 400 },
    { email: 'fable@example.com', fableEnds: 200 },
    { email: 'old@example.com', weeklyEnds: 90 }
  ]);
  clock.refresh();
  assert.equal(clock.next(), 400);
  clock.advance(520);
  clock.refresh();
  assert.deepEqual(clock.delivered, [['first@example.com', 500], ['second@example.com', 400]]);
  assert.equal(clock.next(), undefined);
});

test('tracker edits, opt-out and app teardown reschedule or cancel the outstanding timer', () => {
  const row = { email: 'edit@example.com', weeklyEnds: 800 };
  const clock = alertClock([row]);
  clock.refresh();
  row.weeklyEnds = 500;
  clock.reschedule();
  assert.equal(clock.next(), 500);
  clock.setEnabled(false);
  clock.advance(510);
  clock.setEnabled(true);
  assert.equal(clock.next(), undefined);
  assert.deepEqual(clock.delivered, []);
  row.weeklyEnds = 600;
  clock.reschedule();
  clock.stop();
  clock.advance(610);
  assert.deepEqual(clock.delivered, []);
});

test('importing expired resets does not alert and future imported resets still do', () => {
  const accounts = [];
  const clock = alertClock(accounts);
  clock.refresh();
  clock.jump(250);
  accounts.push({ email: 'expired@example.com', weeklyEnds: 200 }, { email: 'future@example.com', weeklyEnds: 400 });
  clock.reschedule();
  assert.deepEqual(clock.delivered, []);
  assert.equal(clock.next(), 400);
  clock.advance(400);
  assert.deepEqual(clock.delivered, [['future@example.com', 400]]);
});

test('clearing a weekly limit cannot alert for an already-expired session', () => {
  const row = { email: 'edit@example.com', weeklyEnds: 800, sessionEnds: 300, sessionLimited: true };
  const clock = alertClock([row]);
  clock.refresh();
  clock.jump(400);
  row.weeklyEnds = null;
  clock.reschedule();
  assert.equal(clock.next(), undefined);
  clock.advance(800);
  assert.deepEqual(clock.delivered, []);
});

test('two Store windows can claim a given account reset only once', async () => {
  const values = new Map();
  const storage = { getItem: (key) => values.get(key), setItem: (key, val) => values.set(key, val) };
  let queue = Promise.resolve();
  const locks = { request: (_, callback) => (queue = queue.then(callback)) };
  const claim = (key, time, eligible) => claimResetAlert(key, time, storage, locks, eligible);
  assert.deepEqual(await Promise.all([claim('example', 500), claim('example', 500)]), [true, false]);
  assert.equal(await claim('another', 500), true);
  assert.equal(await claim('example', 600, () => false), false);
  assert.equal(await claim('example', 600), true);
  assert.equal(claimResetAlert('example', 600, storage), false);
});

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
