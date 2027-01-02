import test from 'node:test';
import assert from 'node:assert/strict';

import { parseNoteTasks, taskCheckboxSpan, toggleMarkdownTask } from './noteTasks.js';

test('parseNoteTasks finds checkbox tasks in order and skips frontmatter and fenced code', () => {
  const text = [
    '---',
    'type: test',
    '---',
    '# Plan',
    '- [ ] first task',
    '  - [x] nested task',
    '```md',
    '- [ ] example only',
    '```',
    '* [X] last task'
  ].join('\n');
  assert.deepEqual(
    parseNoteTasks(text).map(({ lineIndex, checked, text: taskText, indent }) => ({ lineIndex, checked, text: taskText, indent })),
    [
      { lineIndex: 4, checked: false, text: 'first task', indent: 0 },
      { lineIndex: 5, checked: true, text: 'nested task', indent: 2 },
      { lineIndex: 9, checked: true, text: 'last task', indent: 0 }
    ]
  );
});

test('toggleMarkdownTask flips only the checkbox mark on the chosen line', () => {
  const text = '# Plan\n- [ ] first\n- [x] second\n';
  assert.equal(toggleMarkdownTask(text, 1), '# Plan\n- [x] first\n- [x] second\n');
  assert.equal(toggleMarkdownTask(text, 2), '# Plan\n- [ ] first\n- [ ] second\n');
  assert.equal(toggleMarkdownTask(text, 3), text);
  assert.equal(toggleMarkdownTask(text, 2, false), '# Plan\n- [ ] first\n- [ ] second\n');
  assert.equal(toggleMarkdownTask('- [ ]', 0), '- [x]');
  assert.equal(toggleMarkdownTask('- [ ]\r\n- [x] second\r\n', 0), '- [x]\r\n- [x] second\r\n');
});

test('taskCheckboxSpan gives the clickable marker range', () => {
  assert.deepEqual(taskCheckboxSpan('  - [ ] task'), { from: 4, to: 7, checked: false });
  assert.equal(taskCheckboxSpan('plain'), null);
});
