import assert from 'node:assert/strict';
import test from 'node:test';
import { EditorState } from '@codemirror/state';

import { columnChanges } from './delimitedBlocks.js';
import { editableColumns } from './editableColumns.js';

function setup(doc) {
  const field = editableColumns(() => []);
  const state = EditorState.create({ doc, extensions: [field] });
  function grids(state) {
    const out = [];
    state.field(field).decorations.between(0, state.doc.length, (from, to, { widget }) => {
      out.push({ from, to, total: widget.total, columns: widget.columns });
    });
    return out;
  }
  return { state, grids };
}

for (const total of [2, 3, 4]) {
  test(`lays out a ${total}-column block without altering Markdown or its delimiters`, () => {
    const source = '# Note\n:::columns-' + total + '\n' +
      ['**First**\n\nSecond line', ...Array.from({ length: total - 1 }, (_, n) => `:::column\n_## ${n}_`)].join('\n') + '\n:::\nAfter';
    const { state, grids } = setup(source);
    const [grid] = grids(state);
    assert.equal(grid.total, total);
    assert.equal(grid.columns.length, total);
    assert.equal(state.sliceDoc(grid.from, grid.to), grid.columns.map(({ text }) => text).join('\n'));
    assert.equal(grid.columns[0].text, '**First**\n\nSecond line');
    assert.equal(grid.columns[1].text, ':::column\n_## 0_');
    assert.equal(state.doc.toString(), source);
  });
}

test('updates column ranges when the source changes, including empty columns', () => {
  const { state, grids } = setup(':::columns-2\n:::column\n**End**\n:::');
  const [grid] = grids(state);
  assert.equal(grid.columns[0].text, '');
  const last = EditorState.create({ doc: grid.columns[1].text });
  const lastEdit = last.update({ changes: { from: last.doc.length, insert: '\nNew line' } });
  const updated = state.update({ changes: columnChanges(grid.columns, 1, lastEdit) }).state;
  assert.equal(grids(updated)[0].columns[1].text, ':::column\n**End**\nNew line');
  assert.equal(updated.doc.toString(), ':::columns-2\n:::column\n**End**\nNew line\n:::');

  const firstEdit = EditorState.create().update({ changes: { from: 0, insert: 'First' } });
  const filled = updated.update({ changes: columnChanges(grids(updated)[0].columns, 0, firstEdit) }).state;
  assert.equal(filled.doc.toString(), ':::columns-2\nFirst\n:::column\n**End**\nNew line\n:::');
  assert.equal(grids(filled)[0].columns[0].text, 'First');
});

test('uses source order for a selection intersecting the block and restores the grid afterward', () => {
  const { state, grids } = setup('Before\n:::columns-2\nA\n:::column\nB\n:::\nAfter');
  const [grid] = grids(state);
  assert.deepEqual(grids(state.update({ selection: { anchor: grid.from } }).state), []);
  const crossing = state.update({ selection: { anchor: 0, head: state.doc.length } }).state;
  assert.deepEqual(grids(crossing), []);
  assert.deepEqual(grids(crossing.update({ selection: { anchor: 0 } }).state), [grid]);
});

test('does not promote tabs, fenced examples, frontmatter or unfinished columns to grids', () => {
  const columns = ':::columns-2\nA\n:::column\nB\n:::';
  const { state, grids } = setup(`---\n${columns}\n---\n\n\x60\x60\x60\n${columns}\n\x60\x60\x60\n\n:::tabs\n:::tab A\nA\n:::\n\n${columns.slice(0, -3)}`);
  assert.deepEqual(grids(state), []);
});
