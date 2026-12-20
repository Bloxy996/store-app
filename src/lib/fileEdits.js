// ---------------------------------------------------------------------------
// Changes to the structured file kinds made from outside their editors
// (Chat's commands). Pure: `editFile(kind, content, action)` returns the
// file's new content and a short message, or throws an Error whose message
// says why nothing was changed. `fileText(…, { ids: true })` (fileText.js)
// shows the ids these commands name.
// ---------------------------------------------------------------------------
import { CANVAS_COLORS, CANVAS_MIN_H, CANVAS_MIN_W, CANVAS_SHAPES, parseCanvasContent, serializeCanvasState } from '../features/canvas/canvasState.js';
import { uid } from './paneTree.js';
import { emptyTimeline, parseTimeline, wouldLoop } from '../features/timeline/timelineState.js';
import { DB_ATTACHMENT_TYPES, DB_COLUMN_TYPES, DB_OPTION_COLORS, dbId, dbMakeRow, parseDatabaseContent, serializeDatabaseState } from '../features/database/dbState.js';
import { DRUMS, INSTRUMENTS, MAX_BARS, STEPS_PER_BAR, SYNTH_WAVES, emptySong, parseSong } from '../features/song/songState.js';
import * as vector from '../features/vector/vectorState.js';

// The commands, by the kind of file each works on.
const BOARDS = ['canvas', 'flowchart'];
const EDIT_KINDS = {
  row: ['database'], 'delete-row': ['database'], column: ['database'], view: ['database'], 'delete-view': ['database'],
  card: BOARDS, 'delete-card': BOARDS, arrow: BOARDS, 'delete-arrow': BOARDS,
  event: ['timeline'], 'delete-event': ['timeline'], track: ['timeline'], 'delete-track': ['timeline'],
  'vec-canvas': ['vector'], 'vec-shape': ['vector'], 'vec-delete': ['vector'],
  song: ['song'], pattern: ['song'], 'delete-pattern': ['song'], clip: ['song'], 'delete-clip': ['song']
};
const KIND_WORDS = { database: 'a database', canvas: 'a board or flowchart', flowchart: 'a board or flowchart', timeline: 'a timeline', vector: 'a vector drawing', song: 'a song' };

const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
const list = (s) => String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const hasValue = (v) => v != null && String(v).trim() !== '';
const none = (v) => same(v, 'none');

function named(items, ref, word, optional = false) {
  const id = String(ref ?? '').trim();
  const direct = items.find((x) => x.id === id);
  if (direct) return direct;
  const matches = items.filter((x) => same(x.name, id));
  if (matches.length > 1) throw new Error(`Not changed: more than one ${word} is named "${ref}"; use the id`);
  if (!matches.length && !optional) throw new Error(`Not changed: no ${word} has the id or name "${ref}"`);
  return matches[0];
}

function number(v, field, min = -Infinity) {
  const n = Number(v);
  if (!hasValue(v) || !Number.isFinite(n) || n < min) throw new Error(`Not changed: ${field} needs ${min === -Infinity ? 'a number' : `a number ≥ ${min}`}`);
  return n;
}

function numbers(a, fields) {
  return Object.fromEntries(Object.entries(fields).filter(([key]) => hasValue(a[key])).map(([key, min]) => [key, number(a[key], key, min)]));
}

function choice(v, field, options) {
  const value = String(v).trim().toLowerCase();
  if (!options.includes(value)) throw new Error(`Not changed: ${field} must be ${options.join(', ')}`);
  return value;
}

function resolveFile(ref, context) {
  if (!context.resolveFile) throw new Error('Not changed: no vault file lookup is available');
  const file = context.resolveFile(ref.trim());
  if (!file?.id) throw new Error(`Not changed: file "${ref}" was not found or is ambiguous; use its full path`);
  return { id: file.id, name: file.name || ref.trim() };
}

function colorValue(value, field, allowNone = false) {
  const s = String(value).trim().toLowerCase();
  const index = ['red', 'orange', 'yellow', 'green', 'blue', 'purple'].indexOf(s);
  if (index !== -1) return CANVAS_COLORS[index];
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(s) || (allowNone && s === 'none')) return s;
  throw new Error(`Not changed: ${field} needs a hex color or a palette name${allowNone ? ', or none' : ''}`);
}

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
function cellValue(col, text, context) {
  if (DB_ATTACHMENT_TYPES.has(col.type)) return list(text).map((ref) => resolveFile(ref, context));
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

function editView(db, a) {
  const name = String(a.name ?? '').trim();
  if (!name) throw new Error('Not changed: a view needs its name or id');
  const old = named(db.views, name, 'view', a.type === 'view');
  if (a.type === 'delete-view') {
    if (db.views.length === 1) throw new Error('Not changed: a database needs at least one view');
    db.views = db.views.filter((v) => v !== old);
    if (db.activeViewId === old.id) db.activeViewId = db.views[0].id;
    return 'View deleted';
  }

  const type = a.kind ? choice(a.kind, 'view kind', ['table', 'board', 'gallery', 'calendar', 'chart', 'timeline']) : old?.type || 'table';
  if (old && type !== old.type) throw new Error('Not changed: add a new view to use a different kind');
  if (!old && a.to) throw new Error(`Not changed: no view is named "${name}"`);
  const view = old || { id: dbId('view'), name, type };
  if (a.to?.trim()) {
    if (db.views.some((v) => v !== old && same(v.name, a.to))) throw new Error(`Not changed: there is already a view "${a.to}"`);
    view.name = a.to.trim();
  }
  const first = (type) => db.columns.find((c) => c.type === type)?.id || null;
  if (!old) {
    if (type === 'board' || type === 'chart') view.groupByColumnId = first('select');
    if (type === 'gallery') view.coverColumnId = first('image');
    if (type === 'calendar') view.dateColumnId = first('date');
    if (type === 'chart') Object.assign(view, { valueColumnId: null, aggregateFn: 'count', chartStyle: 'bar' });
    if (type === 'timeline') {
      const dates = db.columns.filter((c) => c.type === 'date');
      view.startColumnId = dates[0]?.id || null;
      view.endColumnId = dates[1]?.id || null;
    }
  }
  const col = (ref, setting, types, views) => {
    if (!views.includes(type)) throw new Error(`Not changed: ${setting} is not a setting for a ${type} view`);
    if (none(ref)) return null;
    const found = named(db.columns, ref, 'column');
    if (!types.includes(found.type)) throw new Error(`Not changed: ${setting} needs a ${types.join(' or ')} column`);
    return found.id;
  };
  if (a.groupBy) view.groupByColumnId = col(a.groupBy, 'group-by', ['select'], ['board', 'chart']);
  if (a.cover) view.coverColumnId = col(a.cover, 'cover', ['image'], ['gallery']);
  if (a.date) view[type === 'timeline' ? 'startColumnId' : 'dateColumnId'] = col(a.date, 'date', ['date'], ['calendar', 'timeline']);
  if (a.start) view.startColumnId = col(a.start, 'start', ['date'], ['timeline']);
  if (a.end) view.endColumnId = col(a.end, 'end', ['date'], ['timeline']);
  if (view.startColumnId && view.startColumnId === view.endColumnId) throw new Error('Not changed: a timeline needs distinct start and end columns');
  if (a.value) view.valueColumnId = col(a.value, 'value', ['number_int', 'number_float'], ['chart']);
  if (a.aggregate || a.chart) {
    if (type !== 'chart') throw new Error('Not changed: aggregate and chart style are settings for chart views');
    if (a.aggregate) view.aggregateFn = choice(a.aggregate, 'aggregate', ['count', 'sum', 'average']);
    if (a.chart) view.chartStyle = choice(a.chart, 'chart style', ['bar', 'line', 'pie']);
  }
  const active = a.active ? choice(a.active, 'active', ['yes', 'no']) : '';
  if (!old) db.views.push(view);
  if (active === 'yes' || (!old && !active)) db.activeViewId = view.id;
  if (active === 'no' && db.activeViewId === view.id) {
    const other = db.views.find((v) => v !== view);
    if (!other) throw new Error('Not changed: the only view must remain active');
    db.activeViewId = other.id;
  }
  return old ? 'View changed' : 'View added';
}

function editDatabase(content, a, context) {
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
  } else if (a.type === 'view' || a.type === 'delete-view') {
    message = editView(db, a);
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
      return [col.id, cellValue(col, text, context)];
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

// ---- boards and flowcharts ---------------------------------------------------
const CARD_GAP = 60;
const overlaps = (a, b) => a.x < b.x + b.width + CARD_GAP / 2 && b.x < a.x + a.width + CARD_GAP / 2 && a.y < b.y + b.height + CARD_GAP / 2 && b.y < a.y + a.height + CARD_GAP / 2;

// Where a new card goes: right of the card it follows, else under the lowest card; moved down past anything in the way.
function placeCard(nodes, size, after) {
  const cards = nodes.filter((n) => n.type !== 'group');
  const spot = after
    ? { x: after.x + after.width + CARD_GAP * 2, y: after.y }
    : cards.length
      ? { x: Math.min(...cards.map((n) => n.x)), y: Math.max(...cards.map((n) => n.y + n.height)) + CARD_GAP }
      : { x: 0, y: 0 };
  const box = { ...spot, ...size };
  for (let hit = cards.find((n) => overlaps(box, n)); hit; hit = cards.find((n) => overlaps(box, n))) box.y = hit.y + hit.height + CARD_GAP;
  return { x: box.x, y: box.y };
}

// The sides two cards' arrow leaves and arrives on: the ones facing each other.
function facingSides(a, b) {
  const dx = b.x + b.width / 2 - (a.x + a.width / 2);
  const dy = b.y + b.height / 2 - (a.y + a.height / 2);
  const fromSide = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'right' : 'left') : dy >= 0 ? 'bottom' : 'top';
  return { fromSide, toSide: { right: 'left', left: 'right', top: 'bottom', bottom: 'top' }[fromSide] };
}

function editBoard(kind, content, a, context) {
  const board = parseCanvasContent(content);
  const textOf = (n) => (n.type === 'text' ? String(n.text || '').trim() : '');
  // A card by its id, or by its whole text when exactly one card has it (a card added earlier in the same reply has no known id).
  const card = (ref, what) => {
    const given = String(ref || '').trim();
    if (!given) throw new Error(`Not changed: the ${what} card is not named`);
    const byId = board.nodes.find((n) => n.id === given);
    if (byId) return byId;
    const byText = board.nodes.filter((n) => same(textOf(n), given));
    if (byText.length === 1) return byText[0];
    throw new Error(byText.length ? `Not changed: ${byText.length} cards read "${given.slice(0, 40)}"; name one by its id` : `Not changed: no card has the id or text "${given.slice(0, 40)}"`);
  };
  const shapeOf = () => {
    const shape = String(a.shape || '').trim().toLowerCase();
    if (shape && shape !== 'card' && !CANVAS_SHAPES.includes(shape)) throw new Error(`Not changed: "${shape}" is not a shape (card, ${CANVAS_SHAPES.join(', ')})`);
    return shape;
  };
  const link = (from, to, label) => {
    const sides = facingSides(from, to);
    // The return arrow of a pair that point at each other takes the other axis, so the two don't lie on one path (as flowToCanvas does).
    const back = board.edges.some((e) => e.fromNode === to.id && e.toNode === from.id);
    const side = sides.fromSide === 'left' || sides.fromSide === 'right' ? 'top' : 'right';
    return { id: uid('edge'), fromNode: from.id, toNode: to.id, ...(back ? { fromSide: side, toSide: side } : sides), ...(label ? { label } : {}) };
  };
  let message;
  if (a.type === 'card') {
    const text = a.body == null ? null : String(a.body).trim();
    const shape = shapeOf();
    const rect = numbers(a, { x: -Infinity, y: -Infinity, width: CANVAS_MIN_W, height: CANVAS_MIN_H });
    const color = hasValue(a.color) ? colorValue(a.color, 'color', true) : null;
    const file = a.file ? resolveFile(a.file, context).id : '';
    const url = String(a.url || '').trim();
    if (a.url) {
      try {
        if (!/^https?:\/\//i.test(url) || !new URL(url).hostname) throw new Error();
      } catch {
        throw new Error('Not changed: a link card needs a valid http:// or https:// URL');
      }
    }
    if (a.id) {
      const node = card(a.id, 'changed');
      if (((text || shape) && node.type !== 'text') || (file && node.type !== 'file') || (url && node.type !== 'link') || (a.label != null && node.type !== 'group')) throw new Error(`Not changed: those fields cannot be set on a ${node.type} card`);
      const next = { ...node, ...rect };
      if (color === 'none') delete next.color;
      else if (color) next.color = color;
      if (node.type === 'text' && text != null) next.text = text;
      if (shape === 'card') delete next.shape;
      else if (shape) next.shape = shape;
      if (file) next.file = file;
      if (url) next.url = url;
      if (a.label != null) next.label = a.label.trim();
      if (JSON.stringify(next) === JSON.stringify(node)) throw new Error('Not changed: the card is already so');
      board.nodes = board.nodes.map((n) => (n === node ? next : n));
      message = 'Card changed';
    } else {
      if ((file && url) || ((file || url) && (text || shape))) throw new Error('Not changed: a new card can hold only one of text, a file, or a URL');
      if (!text && !file && !url) throw new Error('Not changed: the new card needs text, a file or a URL');
      const after = a.after ? card(a.after, 'earlier') : null;
      // A flowchart's cards are shapes unless told otherwise; a board's are plain cards.
      const made = shape || (kind === 'flowchart' || board.nodes.some((n) => n.shape) ? 'rect' : 'card');
      const lines = (text || '').split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 28)), 0);
      const size = { width: rect.width ?? 220, height: rect.height ?? Math.min(400, Math.max(made === 'diamond' ? 110 : 70, 34 + lines * 22)) };
      const data = file ? { type: 'file', file } : url ? { type: 'link', url } : { type: 'text', text, ...(made === 'card' ? {} : { shape: made }) };
      const node = { id: uid('node'), ...placeCard(board.nodes, size, after), ...size, ...rect, ...data, ...(color && color !== 'none' ? { color } : {}) };
      board.nodes = [...board.nodes, node];
      if (after) board.edges = [...board.edges, link(after, node, String(a.label || '').trim())];
      message = after ? 'Card added, with an arrow to it' : 'Card added';
    }
  } else if (a.type === 'delete-card') {
    const node = card(a.id, 'deleted');
    board.nodes = board.nodes.filter((n) => n !== node);
    board.edges = board.edges.filter((e) => e.fromNode !== node.id && e.toNode !== node.id);
    message = 'Card deleted';
  } else {
    const from = card(a.from, 'starting');
    const to = card(a.to, 'ending');
    if (from === to) throw new Error('Not changed: an arrow needs two different cards');
    const existing = board.edges.find((e) => e.fromNode === from.id && e.toNode === to.id);
    if (a.type === 'delete-arrow') {
      if (!existing) throw new Error('Not changed: there is no arrow between those cards in that direction');
      board.edges = board.edges.filter((e) => e !== existing);
      message = 'Arrow removed';
    } else {
      const label = String(a.label || '').trim();
      if (!existing) board.edges = [...board.edges, link(from, to, label)];
      else if (label && label !== existing.label) board.edges = board.edges.map((e) => (e === existing ? { ...e, label } : e));
      else throw new Error('Not changed: that arrow is already there');
      message = existing ? 'Arrow label changed' : 'Arrow added';
    }
  }
  return { content: serializeCanvasState(board), message };
}

// ---- timelines ----------------------------------------------------------------
function editTimeline(content, a) {
  const doc = parseTimeline(content);
  const out = (message) => ({ content: JSON.stringify(doc, null, 1), message });
  // An event or track by its id, else by its title or name when only one has it.
  const find = (items, given, key, word) => {
    const byId = items.find((x) => x.id === String(given).trim());
    if (byId) return byId;
    const named = items.filter((x) => same(x[key], given));
    if (named.length > 1) throw new Error(`Not changed: ${named.length} ${word}s are called "${given}"; use the id`);
    if (!named.length) throw new Error(`Not changed: no ${word} has the id or ${key} "${given}"`);
    return named[0];
  };
  const event = (given) => find(doc.events, given, 'title', 'event');
  if (a.type === 'delete-track') {
    const track = named(doc.tracks, a.name, 'track');
    if (doc.tracks.length === 1) throw new Error('Not changed: a timeline needs at least one track');
    const gone = new Set(doc.events.filter((e) => e.track === track.id).map((e) => e.id));
    doc.tracks = doc.tracks.filter((t) => t !== track).map((t) => (gone.has(t.from) ? { ...t, from: '' } : t));
    doc.events = doc.events.filter((e) => !gone.has(e.id)).map((e) => ({ ...e, after: e.after.filter((id) => !gone.has(id)) }));
    return out(gone.size ? `Track and ${gone.size} event${gone.size === 1 ? '' : 's'} deleted` : 'Track deleted');
  }

  if (a.type === 'delete-event') {
    const gone = event(a.id);
    doc.events = doc.events.filter((e) => e !== gone);
    doc.events.forEach((e) => (e.after = e.after.filter((id) => id !== gone.id)));
    doc.tracks.forEach((t) => t.from === gone.id && (t.from = ''));
    return out('Event deleted');
  }

  if (a.type === 'track') {
    if (!a.name.trim()) throw new Error('Not changed: a track needs a name');
    const from = a.from ? (none(a.from) ? '' : event(a.from).id) : null;
    const old = doc.tracks.find((t) => t.id === a.name.trim()) || doc.tracks.find((t) => same(t.name, a.name));
    if (!old) {
      if (a.to) throw new Error(`Not changed: no track is called "${a.name}"`);
      doc.tracks.push({ id: uid('tr'), name: a.name.trim(), from: from || '' });
      return out(from ? 'Track added, branching off the event' : 'Track added');
    }
    if (!a.to && from == null) throw new Error(`Not changed: a track called "${old.name}" is already there`);
    if (from && doc.events.some((e) => e.track === old.id && (e.id === from || wouldLoop(doc, e.id, from)))) throw new Error('Not changed: the track would branch off an event that comes after its own events');
    if (a.to.trim()) old.name = a.to.trim();
    if (from != null) old.from = from;
    return out(a.to.trim() && from != null ? 'Track renamed and its branch changed' : a.to.trim() ? 'Track renamed' : 'Track branch changed');
  }

  // <event>: the body is the note; attributes left out are not changed.
  const track = a.track ? find(doc.tracks, a.track, 'name', 'track') : null;
  // "after" is one event, or several separated by commas.
  const afterOf = (given) => {
    try {
      return [event(given)];
    } catch (err) {
      if (!given.includes(',')) throw err;
      return list(given).map(event);
    }
  };
  const after = a.after && !none(a.after) ? afterOf(a.after) : null;
  if (!a.id) {
    if (!a.title.trim()) throw new Error('Not changed: an event needs a title');
    const made = { id: uid('ev'), track: (track || doc.tracks.find((t) => t.id === after?.[0].track) || doc.tracks[0]).id, title: a.title.trim(), when: none(a.when) ? '' : a.when.trim(), note: a.body, link: none(a.link) ? '' : a.link.trim(), after: [] };
    doc.events.push(made);
    // An "after" that contradicts the date just given is left out rather than drawn as a loop.
    const skipped = (after || []).filter((e) => (wouldLoop(doc, made.id, e.id) ? true : (made.after.push(e.id), false)));
    return out(skipped.length ? `Event added; not put after "${skipped.map((e) => e.title).join('", "')}", which its date puts later` : 'Event added');
  }
  const ev = event(a.id);
  const before = JSON.stringify(ev);
  if (a.title.trim()) ev.title = a.title.trim();
  if (a.when) ev.when = none(a.when) ? '' : a.when.trim();
  if (a.link) {
    ev.link = none(a.link) ? '' : a.link.trim();
    delete ev.file;
  }
  if (a.body) ev.note = none(a.body) ? '' : a.body;
  if (track) ev.track = track.id;
  if (a.after) {
    ev.after = [];
    (after || []).forEach((e) => {
      if (wouldLoop(doc, ev.id, e.id)) throw new Error(`Not changed: "${ev.title}" cannot come after "${e.title}", which already comes after it`);
      ev.after.push(e.id);
    });
  }
  if (JSON.stringify(ev) === before) throw new Error('Not changed: the event is already so');
  return out('Event changed');
}

function vectorPoints(given) {
  return String(given ?? '').split(';').map((pair) => {
    const xy = pair.split(',');
    if (xy.length !== 2) throw new Error('Not changed: points must be x,y pairs separated by semicolons');
    return { x: number(xy[0], 'point x'), y: number(xy[1], 'point y') };
  });
}

function rectangle(x, y, w, h) {
  return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
}

const VECTOR_DELETE = { vertices: vector.deleteVertices, edges: vector.deleteEdges, circles: vector.deleteCircles, texts: vector.deleteTexts, fills: vector.deleteFills };

function editVector(content, a) {
  let doc = vector.parseVectorContent(content);
  const out = (message) => ({ content: vector.serializeVectorState(doc), message });
  if (a.type === 'vec-canvas') {
    Object.assign(doc.canvas, numbers(a, { width: 1, height: 1 }));
    if (a.background) doc.canvas.background = colorValue(a.background, 'background');
    if (a.title != null) doc.title = a.title.trim();
    return out('Drawing canvas changed');
  }
  const collection = a.id && Object.keys(VECTOR_DELETE).find((k) => doc[k].some((item) => item.id === a.id));
  if (a.id && !collection) throw new Error(`Not changed: no vector element has the id "${a.id}"`);
  if (a.type === 'vec-delete') {
    if (!collection) throw new Error('Not changed: name the vector element to delete by id');
    doc = VECTOR_DELETE[collection](doc, new Set([a.id]));
    return out('Vector element deleted');
  }
  const style = numbers(a, { thickness: 0 });
  if (a.color) style.color = colorValue(a.color, 'color');
  const fill = a.fill ? colorValue(a.fill, 'fill', true) : null;
  const position = numbers(a, { x: -Infinity, y: -Infinity, width: 1, height: 1, r: 0.5 });
  const textStyle = () => ({
    ...(style.color ? { color: style.color } : {}),
    ...numbers(a, { fontSize: 1 }),
    ...(a.align ? { align: choice(a.align, 'align', ['left', 'center', 'right']) } : {}),
    ...(a.valign ? { valign: choice(a.valign, 'valign', ['top', 'middle', 'bottom']) } : {})
  });
  if (collection) {
    const before = vector.serializeVectorState(doc);
    const old = doc[collection].find((item) => item.id === a.id);
    if (collection === 'circles') {
      const { x = old.cx, y = old.cy, r = old.r } = position;
      doc = vector.moveCircles(doc, new Map([[a.id, { cx: x, cy: y }]]));
      doc = vector.resizeCircle(doc, a.id, r);
      doc = vector.setCircleStyle(doc, a.id, { style, ...(fill ? { fill } : {}) });
    } else if (collection === 'edges') {
      if (a.points) {
        const pts = vectorPoints(a.points);
        if (pts.length !== 2 || (pts[0].x === pts[1].x && pts[0].y === pts[1].y)) throw new Error('Not changed: an edge needs two distinct points');
        doc = vector.moveVertices(doc, new Map([[old.v1, pts[0]], [old.v2, pts[1]]]));
      }
      doc = vector.setEdgeStyle(doc, a.id, style);
    } else if (collection === 'vertices') {
      doc = vector.moveVertex(doc, a.id, position.x ?? old.x, position.y ?? old.y);
    } else if (collection === 'texts') {
      const quad = vector.resolveTextQuad(doc.vertices, old);
      if (quad && Object.keys(position).length) {
        const corners = [old.v1, old.v2, old.v3, old.v4];
        const [{ x, y }, right, , down] = quad;
        const box = vector.textLayoutBox(quad);
        const sx = (position.width ?? box.width) / box.width, sy = (position.height ?? box.height) / box.height;
        const wx = right.x - x, wy = right.y - y;
        const hx = down.x - x, hy = down.y - y;
        const det = wx * hy - wy * hx;
        const resizing = sx !== 1 || sy !== 1;
        if (resizing && !det) throw new Error('Not changed: cannot resize a collapsed text box');
        doc = vector.moveVertices(doc, new Map(corners.map((id, i) => {
          const dx = quad[i].x - x, dy = quad[i].y - y;
          const u = resizing ? ((dx * hy - dy * hx) / det) * (sx - 1) : 0;
          const v = resizing ? ((wx * dy - wy * dx) / det) * (sy - 1) : 0;
          return [id, { x: (position.x ?? x) + dx + u * wx + v * hx, y: (position.y ?? y) + dy + u * wy + v * hy }];
        })));
      }
      doc = vector.setTextStyle(doc, a.id, textStyle());
      if (a.body != null) doc = vector.setTextContent(doc, a.id, a.body);
    } else if (fill === 'none') {
      doc = vector.deleteFills(doc, new Set([a.id]));
    } else if (fill || style.color) {
      doc = vector.setFillColor(doc, a.id, fill || style.color);
    }
    if (vector.serializeVectorState(doc) === before) throw new Error('Not changed: the vector element is already so');
    return out('Vector element changed');
  }
  const kind = choice(a.kind, 'shape kind', ['line', 'polyline', 'polygon', 'rect', 'circle', 'text']);
  const { x = 0, y = 0, width, height, r = vector.DEFAULT_CIRCLE_RADIUS } = position;
  if (kind === 'circle') {
    doc = vector.addCircle(doc, x, y, r, style, fill);
  } else if (kind === 'text') {
    doc = vector.addText(doc, rectangle(x, y, width ?? vector.DEFAULT_TEXT_WIDTH, height ?? vector.DEFAULT_TEXT_HEIGHT), a.body, textStyle());
  } else {
    const closed = kind === 'rect' || kind === 'polygon';
    if (!closed && fill && fill !== 'none') throw new Error('Not changed: an open line cannot have a fill');
    const pts = kind === 'rect' ? rectangle(x, y, width ?? 100, height ?? 100) : vectorPoints(a.points);
    if (closed && pts.length > 3 && pts[0].x === pts.at(-1).x && pts[0].y === pts.at(-1).y) pts.pop();
    if (pts.length < (closed ? 3 : 2) || (kind === 'line' && pts.length !== 2) || new Set(pts.map((p) => `${p.x},${p.y}`)).size !== pts.length) {
      throw new Error(`Not changed: a ${kind} needs ${kind === 'line' ? 'exactly two' : closed ? 'at least three' : 'at least two'} distinct points`);
    }
    const ids = pts.map((point) => {
      doc = vector.addVertex(doc, point.x, point.y);
      return doc._newVertexId;
    });
    for (let i = 1; i < ids.length; i++) doc = vector.addEdge(doc, ids[i - 1], ids[i], style).state;
    if (closed) {
      doc = vector.addEdge(doc, ids.at(-1), ids[0], style).state;
      if (fill && fill !== 'none') doc.fills.push({ id: uid('f'), color: fill, layerId: doc.layers[0].id, boundary: { outer: ids.map((id) => ({ type: 'vertex', id })), holes: [] } });
    }
  }
  return out('Vector shape added');
}

function songNotes(body, instrument, steps) {
  return String(body).split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const parts = line.split(/\s+/);
    if (parts.length < 3 || parts.length > 4) throw new Error(`Not changed: "${line}" is not step len pitch [vel]`);
    const [at, length, value, velocity] = parts;
    const step = number(at, 'step', 1) - 1;
    const len = number(length, 'length', 1);
    if (!Number.isInteger(step) || !Number.isInteger(len) || step + len > steps) throw new Error(`Not changed: "${line}" lies outside the pattern or uses a fractional step`);
    const key = value.match(/^([A-Ga-g])([#b]?)(-?\d+)$/);
    const pitch = instrument === 'drums' ? choice(value, 'drum', DRUMS.map((d) => d.id))
      : key ? (Number(key[3]) + 1) * 12 + { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[key[1].toUpperCase()] + (key[2] === '#' ? 1 : key[2] === 'b' ? -1 : 0)
        : number(value, 'MIDI pitch', 0);
    if (typeof pitch === 'number' && (!Number.isInteger(pitch) || pitch < 0 || pitch > 127)) throw new Error('Not changed: MIDI pitch must be a whole number from 0 to 127');
    return { step, len, pitch, vel: velocity == null ? 0.8 : number(velocity, 'velocity', 0.05) };
  });
}

function editSong(content, a) {
  const doc = parseSong(content);
  const out = (message) => ({ content: JSON.stringify(parseSong(JSON.stringify(doc)), null, 1), message });
  if (a.type === 'song') {
    const patch = numbers(a, { bpm: 40, lanes: 1 });
    if (patch.lanes != null) patch.lanes = Math.max(patch.lanes, ...doc.clips.map((c) => c.lane + 1));
    Object.assign(doc, patch);
    Object.assign(doc.synth, numbers(a, { attack: 0.001, release: 0.02, cutoff: 100, detune: 0 }));
    if (a.wave) doc.synth.wave = choice(a.wave, 'wave', SYNTH_WAVES);
    return out('Song settings changed');
  }
  const pattern = a.type === 'pattern' || a.type === 'delete-pattern';
  const entries = pattern ? doc.patterns : doc.clips;
  const word = pattern ? 'pattern' : 'clip';
  const old = a.id ? entries.find((entry) => entry.id === a.id) : null;
  if ((a.id || a.type.startsWith('delete-')) && !old) throw new Error(`Not changed: no ${word} has the id "${a.id || ''}"`);
  if (a.type.startsWith('delete-')) {
    if (pattern) {
      doc.patterns = entries.filter((p) => p !== old);
      doc.clips = doc.clips.filter((c) => c.patternId !== old.id);
    } else doc.clips = entries.filter((c) => c !== old);
    return out(pattern ? 'Pattern and its clips deleted' : 'Clip deleted');
  }
  if (pattern) {
    const instrument = a.instrument ? choice(a.instrument, 'instrument', INSTRUMENTS) : old?.instrument || 'piano';
    const bars = hasValue(a.bars) ? Math.min(MAX_BARS, Math.round(number(a.bars, 'bars', 1))) : old?.bars || 1;
    const steps = bars * STEPS_PER_BAR;
    const notes = a.body != null ? songNotes(a.body, instrument, steps) : (old?.notes || []).filter((n) => n.step < steps);
    if (notes.some((n) => (typeof n.pitch === 'string') !== (instrument === 'drums'))) throw new Error('Not changed: supply replacement notes to switch between drums and a pitched instrument');
    const next = { id: old?.id || uid('pat'), name: a.name?.trim() || old?.name || 'Pattern', instrument, bars, notes };
    if (old) Object.assign(old, next);
    else entries.push(next);
  } else {
    const next = { id: uid('clip'), lane: 0, bar: 0, repeat: 1, volume: 0.8, reverb: 0, transpose: 0, ...old };
    if (a.pattern) {
      next.patternId = named(doc.patterns, a.pattern, 'pattern').id;
      delete next.segmentId;
      delete next.snapshot;
    }
    if (!next.patternId && !next.segmentId) throw new Error('Not changed: a clip needs a pattern id or name');
    for (const key of ['lane', 'bar']) {
      if (!hasValue(a[key])) continue;
      const at = number(a[key], key, 1);
      if (!Number.isInteger(at) || at > (key === 'lane' ? doc.lanes : 10000)) throw new Error(`Not changed: ${key} is outside the arrangement`);
      next[key] = at - 1;
    }
    Object.assign(next, numbers(a, { repeat: 1, volume: 0, reverb: 0, transpose: -24 }));
    if (old) entries[entries.indexOf(old)] = next;
    else entries.push(next);
  }
  return out(`${pattern ? 'Pattern' : 'Clip'} ${old ? 'changed' : 'added'}`);
}

function editFile(kind, content, action, context = {}) {
  const kinds = EDIT_KINDS[action.type] || [];
  if (!kinds.includes(kind)) throw new Error(`Not changed: <${action.type}> works on ${KIND_WORDS[kinds[0]] || 'another kind of file'}`);
  if (kind === 'database') return editDatabase(content, action, context);
  if (kind === 'timeline') return editTimeline(content, action);
  if (kind === 'vector') return editVector(content, action);
  if (kind === 'song') return editSong(content, action);
  return editBoard(kind, content, action, context);
}

// What a new, empty file of this kind holds; null for a kind that is not made this way.
function emptyFile(kind, title) {
  if (kind === 'canvas') return serializeCanvasState({ nodes: [], edges: [] });
  if (kind === 'timeline') return JSON.stringify(emptyTimeline(), null, 1);
  if (kind === 'vector') return vector.serializeVectorState(vector.makeDefaultVectorState(title));
  if (kind === 'song') return JSON.stringify(emptySong(), null, 1);
  if (kind !== 'database') return null;
  const col = dbId('col');
  const view = dbId('view');
  return serializeDatabaseState({ version: 1, title, columns: [{ id: col, name: 'Name', type: 'text' }], rows: [], views: [{ id: view, name: 'Table', type: 'table' }], activeViewId: view });
}

// One line of a proposal: { verb, path, detail }.
function editRow(a) {
  const fields = (keys) => keys.filter((k) => hasValue(a[k])).map((k) => `${k}: ${a[k]}`);
  const describe = (verb, keys = [], ref = a.id) => ({
    verb,
    path: ref ? `${a.path} · ${ref}` : a.path,
    detail: [...fields(keys), a.id && a.body === '' ? (a.type === 'pattern' ? 'Clear notes' : 'Clear text') : a.body].filter(Boolean).join('\n')
  });
  if (a.type === 'row') return { verb: a.id ? 'Change row' : 'Add row', path: a.id ? `${a.path} · ${a.id}` : a.path, detail: a.body };
  if (a.type === 'delete-row') return { verb: 'Delete row', path: `${a.path} · ${a.id}`, detail: '' };
  const cut = (t) => (String(t).length > 40 ? `${String(t).slice(0, 40)}…` : String(t));
  if (a.type === 'card') return describe(a.id ? 'Change card' : 'Add card', ['shape', 'after', 'label', 'x', 'y', 'width', 'height', 'color', 'file', 'url'], a.id && cut(a.id));
  if (a.type === 'delete-card') return { verb: 'Delete card', path: `${a.path} · ${cut(a.id)}`, detail: '' };
  if (a.type === 'arrow' || a.type === 'delete-arrow') return { verb: a.type === 'arrow' ? 'Arrow' : 'Remove arrow', path: a.path, detail: `${a.from} → ${a.to}${a.label ? ` (${a.label})` : ''}` };
  if (a.type === 'event') return { verb: a.id ? 'Change event' : 'Add event', path: a.id ? `${a.path} · ${cut(a.id)}` : a.path, detail: [a.title, a.when && `when: ${a.when}`, a.after && `after: ${a.after}`, a.track && `track: ${a.track}`, a.link && `link: ${a.link}`, a.body].filter(Boolean).join('\n') };
  if (a.type === 'delete-event') return { verb: 'Delete event', path: `${a.path} · ${cut(a.id)}`, detail: '' };
  if (a.type === 'track') return { verb: 'Track', path: `${a.path} · ${a.name}`, detail: [a.from && `branches off: ${a.from}`, a.to && `rename to: ${a.to}`].filter(Boolean).join('\n') };
  if (a.type === 'delete-track') return { ...describe('Delete track', [], a.name), detail: 'Also deletes its events' };
  if (a.type === 'view') return describe('Database view', ['kind', 'groupBy', 'cover', 'date', 'start', 'end', 'value', 'aggregate', 'chart', 'to', 'active'], a.name);
  if (a.type === 'delete-view') return describe('Delete view', [], a.name);
  if (a.type === 'vec-canvas') return describe('Drawing canvas', ['width', 'height', 'background', 'title']);
  if (a.type === 'vec-shape') return describe(a.id ? 'Change vector element' : 'Add vector shape', ['kind', 'x', 'y', 'width', 'height', 'r', 'points', 'color', 'thickness', 'fill', 'fontSize', 'align', 'valign']);
  if (a.type === 'vec-delete') return describe('Delete vector element');
  if (a.type === 'song') return describe('Song settings', ['bpm', 'lanes', 'wave', 'attack', 'release', 'cutoff', 'detune']);
  if (a.type === 'pattern') return describe(a.id ? 'Change pattern' : 'Add pattern', ['name', 'instrument', 'bars']);
  if (a.type === 'delete-pattern') return { ...describe('Delete pattern'), detail: 'Also deletes its clips' };
  if (a.type === 'clip') return describe(a.id ? 'Change clip' : 'Add clip', ['pattern', 'lane', 'bar', 'repeat', 'volume', 'reverb', 'transpose']);
  if (a.type === 'delete-clip') return describe('Delete clip');
  return {
    verb: 'Column',
    path: `${a.path} · ${a.name}`,
    detail: [a.kind && `type: ${a.kind}`, a.options && `options: ${a.options}`, a.to && `rename to: ${a.to}`].filter(Boolean).join('\n')
  };
}

const isFileEdit = (type) => Object.hasOwn(EDIT_KINDS, type);

export { editFile, emptyFile, editRow, isFileEdit };
