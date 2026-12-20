// ---------------------------------------------------------------------------
// Changes to the structured file kinds made from outside their editors
// (Chat's commands). Pure: `editFile(kind, content, action)` returns the
// file's new content and a short message, or throws an Error whose message
// says why nothing was changed. `fileText(…, { ids: true })` (fileText.js)
// shows the ids these commands name.
// ---------------------------------------------------------------------------
import { DB_ATTACHMENT_TYPES, DB_COLUMN_TYPES, DB_OPTION_COLORS, dbId, dbMakeRow, parseDatabaseContent, serializeDatabaseState } from '../features/database/dbState.js';

// The commands, by the kind of file each works on.
const EDIT_KINDS = { row: ['database'], 'delete-row': ['database'], column: ['database'] };
const KIND_WORDS = { database: 'a database', canvas: 'a board or flowchart', flowchart: 'a board or flowchart', timeline: 'a timeline' };

const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
const list = (s) => String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean);

// "Column: value" lines -> [[column, value]]. A line with no known shape is refused, not guessed at.
function cellLines(body) {
  return String(body ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const at = line.indexOf(':');
      if (at < 1) throw new Error(`Not changed: "${line.slice(0, 40)}" is not a "Column: value" line`);
      return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
    });
}

// The option of a select column with this label, added to the column when it has none.
function optionId(col, label) {
  const found = (col.options || []).find((o) => same(o.label, label));
  if (found) return found.id;
  const made = { id: dbId('opt'), label: label.trim(), color: DB_OPTION_COLORS[(col.options || []).length % DB_OPTION_COLORS.length] };
  col.options = [...(col.options || []), made];
  return made.id;
}

// What a cell holds for the text a person would type. '' empties it.
function cellValue(col, text) {
  if (DB_ATTACHMENT_TYPES.has(col.type)) throw new Error(`Not changed: "${col.name}" holds files, which Chat cannot attach`);
  if (col.type === 'checkbox') return /^(yes|true|1|x|done|checked)$/i.test(text);
  if (col.type === 'multi_select') return list(text).map((label) => optionId(col, label));
  if (text === '') return null;
  if (col.type === 'select') return optionId(col, text);
  if (col.type === 'number_int' || col.type === 'number_float') {
    const n = Number(text.replace(/,/g, ''));
    if (!Number.isFinite(n)) throw new Error(`Not changed: "${col.name}" takes a number, not "${text}"`);
    return col.type === 'number_int' ? Math.round(n) : n;
  }
  if (col.type === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(text))) throw new Error(`Not changed: "${col.name}" takes a date as YYYY-MM-DD, not "${text}"`);
    return text;
  }
  // A link cell is drawn as a link: only a web address goes in one.
  if (col.type === 'url' && !/^https?:\/\//i.test(text)) throw new Error(`Not changed: "${col.name}" takes a web address starting with http:// or https://`);
  // "\n" written out is a line break in a multi-line cell.
  return col.type === 'text_multiline' ? text.replace(/\\n/g, '\n') : text;
}

function editDatabase(content, a) {
  const db = parseDatabaseContent(content);
  // Copies: a refused command must leave nothing half-changed.
  db.columns = db.columns.map((c) => ({ ...c }));
  const column = (name) => db.columns.find((c) => same(c.name, name));
  let message;
  if (a.type === 'column') {
    const name = String(a.name || '').trim();
    if (!name) throw new Error('Not changed: the column has no name');
    const type = String(a.kind || '').trim().toLowerCase();
    if (type && !DB_COLUMN_TYPES[type]) throw new Error(`Not changed: "${type}" is not a column type (${Object.keys(DB_COLUMN_TYPES).join(', ')})`);
    let col = column(name);
    const done = [];
    if (!col) {
      col = { id: dbId('col'), name, type: type || 'text', ...(type === 'select' || type === 'multi_select' ? { options: [] } : {}) };
      db.columns.push(col);
      db.rows = db.rows.map((r) => ({ ...r, values: { ...r.values, [col.id]: dbMakeRow([col]).values[col.id] } }));
      done.push('Column added');
    } else if (type && type !== col.type) throw new Error(`Not changed: "${col.name}" is a ${col.type} column; Chat cannot change a column's type`);
    const options = list(a.options);
    if (options.length) {
      if (col.type !== 'select' && col.type !== 'multi_select') throw new Error(`Not changed: "${col.name}" is not a select column, so it has no options`);
      const before = (col.options || []).length;
      options.forEach((label) => optionId(col, label));
      if (col.options.length > before) done.push(`${col.options.length - before} option${col.options.length - before === 1 ? '' : 's'} added`);
    }
    const to = String(a.to || '').trim();
    if (to && to !== col.name) {
      if (db.columns.some((c) => c !== col && same(c.name, to))) throw new Error(`Not changed: there is already a column "${to}"`);
      col.name = to;
      done.push(`Renamed to ${to}`);
    }
    message = done.join(', ') || 'Already so';
  } else if (db.source) {
    throw new Error('Not changed: the rows of this database are notes; change the note\'s properties instead');
  } else if (a.type === 'delete-row') {
    if (!db.rows.some((r) => r.id === a.id)) throw new Error(`Not changed: no row has the id "${a.id}"`);
    db.rows = db.rows.filter((r) => r.id !== a.id);
    message = 'Row deleted';
  } else {
    const cells = cellLines(a.body).map(([name, text]) => {
      const col = column(name);
      if (!col) throw new Error(`Not changed: there is no column "${name}" (${db.columns.map((c) => c.name).join(', ')})`);
      return [col.id, cellValue(col, text)];
    });
    if (!cells.length) throw new Error('Not changed: no "Column: value" lines were given');
    if (a.id) {
      if (!db.rows.some((r) => r.id === a.id)) throw new Error(`Not changed: no row has the id "${a.id}"`);
      db.rows = db.rows.map((r) => (r.id === a.id ? { ...r, values: { ...r.values, ...Object.fromEntries(cells) } } : r));
      message = 'Row changed';
    } else {
      const row = dbMakeRow(db.columns);
      db.rows = [...db.rows, { ...row, values: { ...row.values, ...Object.fromEntries(cells) } }];
      message = 'Row added';
    }
  }
  return { content: serializeDatabaseState(db), message };
}

function editFile(kind, content, action) {
  const kinds = EDIT_KINDS[action.type] || [];
  if (!kinds.includes(kind)) throw new Error(`Not changed: <${action.type}> works on ${KIND_WORDS[kinds[0]] || 'another kind of file'}`);
  return editDatabase(content, action);
}

// What a new, empty file of this kind holds; null for a kind that is not made this way.
function emptyFile(kind, title) {
  if (kind !== 'database') return null;
  const col = dbId('col');
  const view = dbId('view');
  return serializeDatabaseState({ version: 1, title, columns: [{ id: col, name: 'Name', type: 'text' }], rows: [], views: [{ id: view, name: 'Table', type: 'table' }], activeViewId: view });
}

// One line of a proposal: { verb, path, detail }.
function editRow(a) {
  if (a.type === 'row') return { verb: a.id ? 'Change row' : 'Add row', path: a.id ? `${a.path} · ${a.id}` : a.path, detail: a.body };
  if (a.type === 'delete-row') return { verb: 'Delete row', path: `${a.path} · ${a.id}`, detail: '' };
  return {
    verb: 'Column',
    path: `${a.path} · ${a.name}`,
    detail: [a.kind && `type: ${a.kind}`, a.options && `options: ${a.options}`, a.to && `rename to: ${a.to}`].filter(Boolean).join('\n')
  };
}

const isFileEdit = (type) => Object.hasOwn(EDIT_KINDS, type);

export { editFile, emptyFile, editRow, isFileEdit };
