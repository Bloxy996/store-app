import assert from 'node:assert/strict';
import test from 'node:test';
import { addClaudeAccount, readClaudeAccounts, claudeAvailability, localResetInput } from './claudeUsage.js';

test('tracks distinct email addresses and reads only valid persisted rows', () => {
  const accounts = addClaudeAccount([], ' example@demo.test ');
  assert.deepEqual(accounts, [{ email: 'example@demo.test', notes: '', resetAt: null }]);
  assert.throws(() => addClaudeAccount(accounts, 'Example@demo.test'), /already tracked/);
  assert.throws(() => addClaudeAccount([], 'invalid'), /valid email/);
  assert.deepEqual(readClaudeAccounts(null), []);
  assert.throws(() => readClaudeAccounts('{}'), /Invalid/);
  assert.deepEqual(readClaudeAccounts(JSON.stringify([null, ...accounts, { ...accounts[0], email: 'EXAMPLE@demo.test' }])), accounts);
});

test('shows a countdown, known availability or no recorded reset', () => {
  assert.equal(claudeAvailability(null, 0), 'Not recorded');
  assert.equal(claudeAvailability(3_601_000, 0), 'Resets in 1h 1m');
  assert.match(claudeAvailability(100, 100), /^Available/);
  const date = new Date(2026, 3, 10, 18, 15);
  assert.equal(localResetInput(date.getTime()), '2026-04-10T18:15');
});
