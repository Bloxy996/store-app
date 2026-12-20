import { redo, selectAll, undo } from '@codemirror/commands';
import { openSearchPanel } from '@codemirror/search';
import { StateField, Transaction } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, keymap } from '@codemirror/view';

import { columnChanges, columnRanges, scanDelimitedBlocks } from './delimitedBlocks.js';

function syncColumn(view, text) {
  const before = view.state.doc.toString();
  if (before === text) return;
  let from = 0;
  while (from < before.length && from < text.length && before[from] === text[from]) from++;
  let to = before.length;
  let end = text.length;
  while (to > from && end > from && before[to - 1] === text[end - 1]) {
    to--;
    end--;
  }
  view.update([view.state.update({ changes: { from, to, insert: text.slice(from, end) } })]);
}

function moveAcrossColumns(view, grid, index, outer, key) {
  const { doc, selection } = view.state;
  const cursor = selection.main;
  if (!cursor.empty || selection.ranges.length !== 1) return false;

  const forward = key === 'ArrowDown' || key === 'ArrowRight';
  const vertical = key === 'ArrowDown' || key === 'ArrowUp';
  const edge = forward ? doc.length : 0;
  const line = doc.lineAt(cursor.head);
  if (vertical) {
    if (line.number !== (forward ? doc.lines : 1)) return false;
    if (cursor.head !== edge && view.moveToLineBoundary(cursor, forward, true).head !== edge) return false;
  } else if (cursor.head !== edge) {
    return false;
  }

  const neighbor = grid.editors[index + (forward ? 1 : -1)];
  let target = neighbor;
  let targetLine;
  if (neighbor) {
    const neighborDoc = neighbor.state.doc;
    targetLine = neighborDoc.line(forward ? 1 : neighborDoc.lines);
  } else {
    target = outer;
    const outerDoc = outer.state.doc;
    const boundary = forward ? grid.columns.at(-1).to : grid.columns[0].from;
    const boundaryLine = outerDoc.lineAt(boundary).number;
    const outsideLine = boundaryLine + (forward ? 2 : -2);
    targetLine = outerDoc.line(Math.max(1, Math.min(outerDoc.lines, outsideLine)));
  }

  const anchor = vertical
    ? Math.min(targetLine.to, targetLine.from + cursor.head - line.from)
    : forward ? targetLine.from : targetLine.to;
  target.dispatch({ selection: { anchor }, scrollIntoView: true, userEvent: 'select' });
  target.focus();
  return true;
}

function runColumnHistory(command, outer, columns) {
  return command({
    state: outer.state,
    dispatch(tr) {
      const start = columns[0].from;
      const end = columns.at(-1).to;
      let inGrid = true;
      let changedAt;
      tr.changes.iterChangedRanges((from, to, newFrom) => {
        if (from < start || to > end) inGrid = false;
        changedAt ??= newFrom;
      });
      if (!inGrid || changedAt == null) {
        outer.dispatch(tr);
        return;
      }
      // Undo history restores the outer caret, which can be far from the grid.
      const scroll = tr.state.update({ effects: EditorView.scrollIntoView(changedAt) });
      outer.update([tr, scroll]);
    }
  });
}

function editableColumns(editorExtensions, onSelectionChange) {
  const grids = new WeakMap();

  // Nested views keep normal CodeMirror line geometry. The outer document
  // still owns every character, including all delimiters, and all undo history.
  class ColumnsWidget extends WidgetType {
    constructor(total, columns) {
      super();
      this.total = total;
      this.columns = columns;
    }

    toDOM(outer) {
      const dom = outer.dom.ownerDocument.createElement('div');
      dom.className = 'cm-column-grid';
      dom.style.setProperty('--col-count', this.total);
      const grid = { columns: this.columns, editors: [] };
      grids.set(dom, grid);
      grid.editors = this.columns.map(({ text }, index) => {
        const cell = dom.appendChild(dom.ownerDocument.createElement('div'));
        cell.className = 'cm-column-editor';
        return new EditorView({
          parent: cell,
          root: outer.root,
          doc: text,
          extensions: [
            keymap.of([
              ...['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].map((key) => ({
                key, run: (view) => moveAcrossColumns(view, grid, index, outer, key)
              })),
              { key: 'Mod-z', run: () => runColumnHistory(undo, outer, grid.columns) },
              { key: 'Mod-y', mac: 'Mod-Shift-z', run: () => runColumnHistory(redo, outer, grid.columns) },
              { key: 'Mod-f', run: () => openSearchPanel(outer) },
              { key: 'Mod-a', run: () => {
                selectAll(outer);
                outer.focus();
                return true;
              } },
              { key: 'Escape', run: (view) => {
                const { from } = grid.columns[index];
                const { anchor, head } = view.state.selection.main;
                outer.dispatch({ selection: { anchor: from + anchor, head: from + head }, scrollIntoView: true });
                outer.focus();
                return true;
              } }
            ]),
            editorExtensions(),
            EditorView.contentAttributes.of({ 'aria-label': `Column ${index + 1}` })
          ],
          dispatchTransactions(transactions, view) {
            view.update(transactions);
            for (const tr of transactions) {
              if (tr.docChanged) {
                const changes = columnChanges(grid.columns, index, tr);
                const resumeAt = grid.columns[index].from + tr.newSelection.main.head;
                const focused = view.hasFocus;
                outer.dispatch({ changes, userEvent: tr.annotation(Transaction.userEvent) });
                if (focused && !outer.contentDOM.contains(dom)) {
                  outer.dispatch({ selection: { anchor: resumeAt }, scrollIntoView: true });
                  outer.focus();
                }
              }
              if (tr.selection) {
                const { from, to, empty } = tr.newSelection.main;
                onSelectionChange?.(empty ? null : tr.newDoc.sliceString(from, to));
              }
            }
          }
        });
      });
      return dom;
    }

    updateDOM(dom) {
      const grid = grids.get(dom);
      if (grid.editors.length !== this.columns.length) return false;
      grid.columns = this.columns;
      dom.style.setProperty('--col-count', this.total);
      grid.editors.forEach((view, index) => syncColumn(view, this.columns[index].text));
      return true;
    }

    destroy(dom) {
      grids.get(dom).editors.forEach((view) => view.destroy());
    }
  }

  function scan(doc) {
    return scanDelimitedBlocks(doc).flatMap((block) => {
      if (!block.total || !block.heads.length) return [];
      const columns = columnRanges(doc, block);
      const from = columns[0].from;
      const to = columns.at(-1).to;
      return [Decoration.replace({ block: true, widget: new ColumnsWidget(block.total, columns) }).range(from, to)];
    });
  }

  function decorations(blocks, selection) {
    // A selection in the outer editor (keyboard navigation, find, or
    // selecting across columns) needs the original note lines in order.
    return Decoration.set(blocks.filter(({ from, to }) =>
      !selection.ranges.some((range) => range.from <= to && range.to >= from)
    ));
  }

  return StateField.define({
    create(state) {
      const blocks = scan(state.doc);
      return { blocks, decorations: decorations(blocks, state.selection) };
    },
    update(value, tr) {
      if (!tr.docChanged && !tr.selection) return value;
      const blocks = tr.docChanged ? scan(tr.newDoc) : value.blocks;
      return { blocks, decorations: decorations(blocks, tr.newSelection) };
    },
    provide: (field) => EditorView.decorations.from(field, (value) => value.decorations)
  });
}

export { editableColumns, moveAcrossColumns, runColumnHistory };
