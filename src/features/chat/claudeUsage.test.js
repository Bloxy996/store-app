import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  SESSION_MS, countdown, localInputValue, mergeUsage, parseLocalInput, parseResetNotice, parseUsage,
  serializeUsage, sortAccounts, startSession, usageState, withNewAccount
} from './claudeUsage.js';

const now = new Date(2026, 11, 21, 14).getTime(); // Monday, 2 pm, local time
const local = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const [account] = withNewAccount([], { email: ' me@example.com ', plan: 'Free' });

test('an active five-hour session is available and cannot be restarted early', () => {
  const started = startSession(account, now);
  assert.equal(started.sessionEnds, now + SESSION_MS);
  assert.equal(usageState(started, now).availableAt, null);
  assert.equal(startSession(started, now + 1000), started);
  assert.equal(startSession(started, now + SESSION_MS).sessionEnds, now + SESSION_MS * 2);
});

test('when both limits are hit, availability is the later reset; expired resets do not roll over', () => {
  const limited = { ...account, sessionLimited: true, sessionEnds: local(21, 16), weeklyEnds: local(24, 12) };
  assert.equal(startSession(limited, local(22, 14)), limited);
  assert.equal(usageState(limited, now).availableAt, local(24, 12));
  assert.equal(usageState(limited, local(21, 16)).session, null);
  assert.deepEqual(usageState(limited, local(24, 12)), { session: null, weekly: null, fable: null, availableAt: null });
  assert.deepEqual(usageState({ ...account, fableEnds: local(24, 12) }, now), { session: null, weekly: null, fable: local(24, 12), availableAt: null });
});

test('available accounts come first, then accounts with the soonest reset', () => {
  const soon = { ...account, email: 'z@example.com', sessionLimited: true, sessionEnds: local(21, 16) };
  const later = { ...account, email: 'a@example.com', weeklyEnds: local(24, 12) };
  assert.deepEqual(sortAccounts([later, soon, account], now), [account, soon, later]);
});

test('parses the official wording and a common shorter notice into editable local reset times', () => {
  assert.deepEqual(parseResetNotice('5-hour limit reached - resets 3:00 PM', now), { kind: 'session', time: local(21, 15) });
  assert.deepEqual(parseResetNotice("You've reached your weekly limit. It resets Thursday at 9:30 a.m.", now), { kind: 'weekly', time: local(24, 9, 30) });
  assert.deepEqual(parseResetNotice('Fable weekly limit reached. Resets Thursday at 1 PM.', now), { kind: 'fable', time: local(24, 13) });
  assert.deepEqual(parseResetNotice('Out of messages until 1:30 PM', now), { kind: null, time: local(22, 13, 30) });
  assert.deepEqual(parseResetNotice('Session resets on Monday at 12 PM', now), { kind: 'session', time: local(28, 12) });
  assert.deepEqual(parseResetNotice('Limit resets tomorrow at 14:05', now), { kind: null, time: local(22, 14, 5) });
  assert.deepEqual(parseResetNotice('Until 2026-12-22 14:05', now), { kind: null, time: local(22, 14, 5) });
});

test('does not infer blocks from advisory notices or guess ambiguous dates and time zones', () => {
  for (const notice of [
    'Approaching weekly limit, resets Thursday at 3 PM',
    '5-hour limit resets 3:00 PM - continuing with usage credits',
    'Now using credits. Your plan limit resets Thursday at 10 AM',
    'Resets Thursday at 3 PM (CET)', 'Until 13/12 10:00',
    'Resets at 12:99 PM', 'Until today at 1:00 PM', 'Until 2026-12-22T14:05+01:99'
  ]) assert.equal(parseResetNotice(notice, now), null, notice);
});

test('parses explicit zones and offsets independently of the browser time zone', () => {
  const clockTime = Date.parse('2026-12-21T21:00Z');
  for (const [notice, expected] of [
    ['Until 2026-12-22T14:05Z', '2026-12-22T14:05Z'],
    ['Until 2026-12-22T14:05+0530', '2026-12-22T08:35Z'],
    ['Until 2026-12-22T14:05-03:30', '2026-12-22T17:35Z'],
    ['Until 2026-12-22 14:05 GMT+02:00', '2026-12-22T12:05Z'],
    ['Until 2026-12-22 14:05 GMT-05:00', '2026-12-22T19:05Z'],
    ['Until 2026-12-22 14:05 (GMT−05:00)', '2026-12-22T19:05Z'],
    ['Until 2026-12-22 14:05 UTC+5:30', '2026-12-22T08:35Z'],
    ['Until today at 22:00 UTC', '2026-12-21T22:00Z'],
    ['Until 22:00Z', '2026-12-21T22:00Z'],
    ['Until today at 10 p.m. (GMT)', '2026-12-21T22:00Z'],
    ['Until Thursday at 3 PM (PST)', '2026-12-24T23:00Z'],
    ['Until Thursday at 3 PM PDT', '2026-12-24T22:00Z'],
    ['Until Thursday at 3 PM PT', '2026-12-24T23:00Z'],
    ['Until Thursday at 3 PM EST', '2026-12-24T20:00Z'],
    ['Until Thursday at 3 PM EDT', '2026-12-24T19:00Z'],
    ['Until Thursday at 3 PM ET', '2026-12-24T20:00Z'],
    ['Until Thursday at 3 PM CT', '2026-12-24T21:00Z'],
    ['Until Thursday at 3 PM MT', '2026-12-24T22:00Z']
  ]) assert.deepEqual(parseResetNotice(notice, clockTime), { time: Date.parse(expected), kind: null }, notice);
});

test('uses the calendar and daylight saving rules of the stated regional zone', () => {
  const summer = Date.parse('2026-07-07T04:30Z'); // Monday in Pacific time, Tuesday in Eastern time.
  assert.equal(parseResetNotice('Until today at 10 PM PT', summer)?.time, Date.parse('2026-07-07T05:00Z'));
  assert.equal(parseResetNotice('Until tomorrow at 12 PM ET', summer)?.time, Date.parse('2026-07-08T16:00Z'));
  const fall = Date.parse('2026-11-01T05:45Z');
  assert.equal(parseResetNotice('Until today at 1:30 AM ET', fall)?.time, Date.parse('2026-11-01T06:30Z'));
  const spring = Date.parse('2026-03-08T05:30Z');
  assert.equal(parseResetNotice('Until today at 2:30 AM ET', spring), null);
});

test('round trips a dated reset and displays a nonzero countdown until expiry', () => {
  assert.equal(parseLocalInput(localInputValue(now)), now);
  assert.equal(parseLocalInput('2026-02-31T10:10'), null);
  assert.equal(countdown(1), '1s');
  assert.equal(countdown(90_000), '1m 30s');
  assert.equal(countdown(86_400_000), '1d 0h 0m');
});

test('validates accounts and merges JSON backups without replacing tracked emails', () => {
  assert.equal(account.email, 'me@example.com');
  assert.throws(() => withNewAccount([account], { email: 'ME@example.com', plan: 'Max' }), /already tracked/);
  assert.throws(() => withNewAccount([], { email: '@example.com', plan: 'Free' }), /valid email/);
  assert.throws(() => parseUsage(serializeUsage([account, account])), /duplicate/);
  assert.throws(() => parseUsage('{"version":2,"accounts":[]}'), /not a supported/i);
  const incoming = { ...account, email: 'new@example.com', notes: 'Drafting', plan: 'Pro' };
  const decoded = parseUsage(serializeUsage([{ ...account, email: 'ME@example.com', notes: 'Overwritten' }, incoming]));
  assert.deepEqual(mergeUsage([account], decoded), [account, incoming]);
});
