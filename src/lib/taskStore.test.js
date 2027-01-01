import test from 'node:test';
import assert from 'node:assert/strict';

import { applyTaskMutation, mergeTasks, parseTasksFile, serializeTasksFile, visibleTasks } from './taskStore.js';

test('task file round-trips text, one tag, check state and tombstones', () => {
  const tasks = applyTaskMutation([], { op: 'add', text: 'Buy milk', tag: '#errands', id: 'a' }, 10);
  const checked = applyTaskMutation(tasks, { op: 'toggle', id: 'a', done: true }, 20);
  const deleted = applyTaskMutation(checked, { op: 'delete', id: 'a' }, 30);
  const parsed = parseTasksFile(serializeTasksFile(deleted));
  assert.equal(parsed.length, 1);
  assert.deepEqual(parsed[0], { id: 'a', text: 'Buy milk', tag: 'errands', done: true, deleted: true, createdAt: 10, updatedAt: 30 });
  assert.equal(visibleTasks(parsed).length, 0);
});

test('task mutations keep only one clean tag and ignore blank adds', () => {
  assert.equal(applyTaskMutation([], { op: 'add', text: '  ' }).length, 0);
  const [task] = applyTaskMutation([], { op: 'add', text: 'One\ntwo', tag: '#home, errands', id: 'x' }, 1);
  assert.equal(task.text, 'One two');
  assert.equal(task.tag, 'home errands');
});

test('merge keeps independent adds from two devices', () => {
  const base = [];
  const mine = applyTaskMutation(base, { op: 'add', text: 'Mine', id: 'm' }, 10);
  const theirs = applyTaskMutation(base, { op: 'add', text: 'Theirs', id: 't' }, 11);
  assert.deepEqual(mergeTasks(base, mine, theirs).map((t) => t.id), ['m', 't']);
});

test('merge uses the newest row state for checks and deletes', () => {
  const base = applyTaskMutation([], { op: 'add', text: 'Task', id: 'a' }, 1);
  const checked = applyTaskMutation(base, { op: 'toggle', id: 'a', done: true }, 10);
  const deleted = applyTaskMutation(base, { op: 'delete', id: 'a' }, 20);
  assert.equal(mergeTasks(base, checked, deleted)[0].deleted, true);
  assert.equal(mergeTasks(base, deleted, checked)[0].deleted, true);
  const unchecked = applyTaskMutation(base, { op: 'toggle', id: 'a', done: false }, 30);
  assert.equal(mergeTasks(base, deleted, unchecked)[0].deleted, false);
  assert.equal(mergeTasks(base, deleted, unchecked)[0].done, false);
});

test('adding the same client-generated id twice is idempotent', () => {
  const one = applyTaskMutation([], { op: 'add', text: 'Once', id: 'same' }, 1);
  assert.equal(applyTaskMutation(one, { op: 'add', text: 'Once', id: 'same' }, 2).length, 1);
});
