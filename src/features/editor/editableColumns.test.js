import assert from 'node:assert/strict';
import test from 'node:test';
import { history, redo, undo } from '@codemirror/commands';
import { EditorState } from '@codemirror/state';

import { columnChanges } from './delimitedBlocks.js';
import { editableColumns, moveAcrossColumns, runColumnHistory } from './editableColumns.js';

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

function navigationFixture(source = 'Before\n:::columns-2\nFirst\nLast\n:::column\nSecond\n:::\nAfter') {
  const { state, grids } = setup(source);
  const [grid] = grids(state);
  function editor(doc) {
    return {
      state: EditorState.create({ doc }),
      dispatch(spec) { this.state = this.state.update(spec).state; },
      focus() { this.focused = true; },
      moveToLineBoundary(cursor, forward) {
        const line = this.state.doc.lineAt(cursor.head);
        return { head: forward ? line.to : line.from };
      }
    };
  }
  grid.editors = grid.columns.map(({ text }) => editor(text));
  return { grid, outer: editor(state.doc), first: grid.editors[0], second: grid.editors[1] };
}

test('Right and Left cross between columns and exit onto the surrounding note lines', () => {
  const { grid, outer, first, second } = navigationFixture();
  first.dispatch({ selection: { anchor: first.state.doc.length } });
  assert.equal(moveAcrossColumns(first, grid, 0, outer, 'ArrowRight'), true);
  assert.equal(second.focused, true);
  assert.equal(second.state.selection.main.head, 0);
  assert.equal(moveAcrossColumns(second, grid, 1, outer, 'ArrowLeft'), true);
  assert.equal(first.state.selection.main.head, first.state.doc.length);

  second.dispatch({ selection: { anchor: second.state.doc.length } });
  assert.equal(moveAcrossColumns(second, grid, 1, outer, 'ArrowRight'), true);
  assert.equal(outer.focused, true);
  assert.equal(outer.state.selection.main.head, outer.state.doc.line(8).from);
  first.dispatch({ selection: { anchor: 0 } });
  assert.equal(moveAcrossColumns(first, grid, 0, outer, 'ArrowLeft'), true);
  assert.equal(outer.state.selection.main.head, outer.state.doc.line(1).to);
});

test('Down and Up cross on the last and first lines, retaining the horizontal offset', () => {
  const { grid, outer, first, second } = navigationFixture();
  first.dispatch({ selection: { anchor: first.state.doc.line(2).from + 2 } });
  assert.equal(moveAcrossColumns(first, grid, 0, outer, 'ArrowDown'), true);
  assert.equal(second.state.selection.main.head, 2);
  assert.equal(moveAcrossColumns(second, grid, 1, outer, 'ArrowUp'), true);
  assert.equal(first.state.selection.main.head, first.state.doc.line(2).from + 2);

  second.dispatch({ selection: { anchor: second.state.doc.line(2).from + 2 } });
  assert.equal(moveAcrossColumns(second, grid, 1, outer, 'ArrowDown'), true);
  assert.equal(outer.state.selection.main.head, outer.state.doc.line(8).from + 2);
  first.dispatch({ selection: { anchor: 2 } });
  assert.equal(moveAcrossColumns(first, grid, 0, outer, 'ArrowUp'), true);
  assert.equal(outer.state.selection.main.head, 2);
});

test('defers to normal arrow handling within a column, on wrapped lines and with a selection', () => {
  const { grid, outer, first } = navigationFixture();
  first.dispatch({ selection: { anchor: 2 } });
  assert.equal(moveAcrossColumns(first, grid, 0, outer, 'ArrowDown'), false);
  assert.equal(moveAcrossColumns(first, grid, 0, outer, 'ArrowRight'), false);
  first.dispatch({ selection: { anchor: first.state.doc.line(2).from } });
  first.moveToLineBoundary = () => ({ head: first.state.doc.length - 1 });
  assert.equal(moveAcrossColumns(first, grid, 0, outer, 'ArrowDown'), false);
  first.dispatch({ selection: { anchor: 0, head: first.state.doc.length } });
  assert.equal(moveAcrossColumns(first, grid, 0, outer, 'ArrowRight'), false);
});

test('lands on the outer delimiters when no surrounding note lines exist', () => {
  const { grid, outer, first, second } = navigationFixture(':::columns-2\nA\n:::column\nB\n:::');
  assert.equal(moveAcrossColumns(first, grid, 0, outer, 'ArrowUp'), true);
  assert.equal(outer.state.selection.main.head, 0);
  second.dispatch({ selection: { anchor: second.state.doc.length } });
  assert.equal(moveAcrossColumns(second, grid, 1, outer, 'ArrowDown'), true);
  assert.equal(outer.state.selection.main.head, outer.state.doc.line(5).from + 1);
});

test('undo and redo scroll to the column change rather than the outer caret', () => {
  const { grid, outer } = navigationFixture();
  const original = outer.state.doc.toString();
  outer.state = EditorState.create({ doc: original, extensions: history() });
  const changedAt = grid.columns[1].to - 2;
  outer.dispatch({ changes: { from: changedAt, insert: '!' } });
  outer.update = (transactions) => {
    assert.equal(transactions[0].newSelection.main.head, 0);
    assert.equal(transactions[1].effects[0].value.range.head, changedAt);
    outer.state = transactions[1].state;
  };

  assert.equal(runColumnHistory(undo, outer, grid.columns), true);
  assert.equal(outer.state.doc.toString(), original);
  assert.equal(runColumnHistory(redo, outer, grid.columns), true);
  assert.equal(outer.state.doc.toString(), original.slice(0, changedAt) + '!' + original.slice(changedAt));
});
