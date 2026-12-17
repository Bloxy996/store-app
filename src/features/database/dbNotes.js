import { evalNode, evalSourceNode, parseQueryExpr } from '../../lib/queryEngine.js';
import { DB_ATTACHMENT_TYPES } from './dbState.js';

// ============================================================================
// A database whose rows are notes. `state.source = { from, where }` (the
// FROM / WHERE of a query block, lib/queryEngine.js) picks the notes; each
// one is a row whose id is the note's file id. The first column is the
// note's name; every other column reads the note property named like the
// column. Nothing here is saved in the .base file: the rows are derived on
// every render, and an edit is written to the note itself.
// ============================================================================

// Options a note uses that the column does not list get an id of this form,
// so a select cell can show them without the file being rewritten.
const NOTE_OPTION = 'note:';
const NOTE_OPTION_COLOR = '#b0b0b0';

function plain(v) {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map(plain).filter(Boolean).join(', ');
  if (typeof v === 'object') return v.raw || v.display || v.target || '';
  return String(v);
}

function labels(v) {
  return (Array.isArray(v) ? v : [v]).map(plain).filter(Boolean);
}

// { pages } matching the source, or { error } when FROM / WHERE do not parse.
function sourcePages(source, pagesIndex, fileIds) {
  let from = null;
  let where = null;
  try {
    from = source.from?.trim() ? parseQueryExpr(source.from) : null;
    where = source.where?.trim() ? parseQueryExpr(source.where) : null;
  } catch {
    return { pages: [], error: 'Could not read the filter.' };
  }
  try {
    const pages = pagesIndex.pages
      .filter((p) => (!fileIds || fileIds.has(p.file.id)) && (!from || evalSourceNode(from, p)) && (!where || evalNode(where, p)))
      .sort((a, b) => a.file.name.localeCompare(b.file.name));
    return { pages, error: null };
  } catch {
    return { pages: [], error: 'Could not read the filter.' };
  }
}

// The columns and rows to draw: `{ columns, rows }` in the shape every
// database view takes.
function notesAsRows(columns, pages) {
  const cols = columns.map((c, i) => (i === 0 ? { ...c, type: 'text', readOnly: true } : { ...c, options: c.options ? [...c.options] : c.options }));
  const optionId = (col, label) => {
    const hit = (col.options || []).find((o) => o.label.toLowerCase() === label.toLowerCase());
    if (hit) return hit.id;
    const opt = { id: NOTE_OPTION + label, label, color: NOTE_OPTION_COLOR };
    col.options = [...(col.options || []), opt];
    return opt.id;
  };
  const rows = pages.map((page) => {
    const values = {};
    cols.forEach((col, i) => {
      const v = i === 0 ? page.file.name : page[col.name.trim().toLowerCase()];
      if (i === 0) values[col.id] = v;
      else if (DB_ATTACHMENT_TYPES.has(col.type)) values[col.id] = [];
      else if (col.type === 'checkbox') values[col.id] = v === true;
      else if (col.type === 'number_int' || col.type === 'number_float') values[col.id] = typeof v === 'number' ? v : null;
      else if (col.type === 'date') values[col.id] = plain(v).slice(0, 10) || null;
      else if (col.type === 'select') values[col.id] = labels(v)[0] ? optionId(col, labels(v)[0]) : null;
      else if (col.type === 'multi_select') values[col.id] = labels(v).map((l) => optionId(col, l));
      else values[col.id] = plain(v) || null;
    });
    return { id: page.file.id, values };
  });
  return { columns: cols, rows };
}

// A cell's value as the text of the note property.
function cellAsProperty(col, value) {
  const label = (id) => (col.options || []).find((o) => o.id === id)?.label || '';
  if (col.type === 'select') return label(value);
  if (col.type === 'multi_select') {
    const list = (value || []).map(label).filter(Boolean);
    return list.length ? `[${list.join(', ')}]` : '';
  }
  if (col.type === 'checkbox') return value ? 'true' : 'false';
  return value == null ? '' : String(value);
}

export { sourcePages, notesAsRows, cellAsProperty };
