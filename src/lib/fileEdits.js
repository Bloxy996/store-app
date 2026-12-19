// ---------------------------------------------------------------------------
// Changes to the structured file kinds made from outside their editors
// (Chat's commands). Pure: `editFile(kind, content, action)` returns the
// file's new content and a short message, or throws an Error whose message
// says why nothing was changed. `fileText(…, { ids: true })` (fileText.js)
// shows the ids these commands name.
// ---------------------------------------------------------------------------
import { CANVAS_SHAPES, parseCanvasContent, serializeCanvasState } from '../features/canvas/canvasState.js';
import { uid } from './paneTree.js';
import { emptyTimeline, parseTimeline, wouldLoop } from '../features/timeline/timelineState.js';
import { DB_ATTACHMENT_TYPES, DB_COLUMN_TYPES, DB_OPTION_COLORS, dbId, dbMakeRow, parseDatabaseContent, serializeDatabaseState } from '../features/database/dbState.js';

// The commands, by the kind of file each works on.
const BOARDS = ['canvas', 'flowchart'];
const EDIT_KINDS = { row: ['database'], 'delete-row': ['database'], column: ['database'], card: BOARDS, 'delete-card': BOARDS, arrow: BOARDS, 'delete-arrow': BOARDS, event: ['timeline'], 'delete-event': ['timeline'], track: ['timeline'] };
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

function editBoard(kind, content, a) {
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
    const text = String(a.body || '').trim();
    const shape = shapeOf();
    if (a.id) {
      const node = card(a.id, 'changed');
      if (node.type !== 'text') throw new Error('Not changed: that card holds a file, a link or a group, not text');
      if (!text && !shape) throw new Error('Not changed: no text was given');
      board.nodes = board.nodes.map((n) => {
        if (n !== node) return n;
        const { shape: _old, ...rest } = n;
        const next = shape ? (shape === 'card' ? rest : { ...rest, shape }) : n;
        return text ? { ...next, text } : next;
      });
      message = 'Card changed';
    } else {
      if (!text) throw new Error('Not changed: the new card has no text');
      const after = a.after ? card(a.after, 'earlier') : null;
      // A flowchart's cards are shapes unless told otherwise; a board's are plain cards.
      const made = shape || (kind === 'flowchart' || board.nodes.some((n) => n.shape) ? 'rect' : 'card');
      const lines = text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 28)), 0);
      const size = { width: 220, height: Math.min(400, Math.max(made === 'diamond' ? 110 : 70, 34 + lines * 22)) };
      const node = { id: uid('node'), type: 'text', ...placeCard(board.nodes, size, after), ...size, text, ...(made === 'card' ? {} : { shape: made }) };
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
  const none = (v) => same(v, 'none');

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

function editFile(kind, content, action) {
  const kinds = EDIT_KINDS[action.type] || [];
  if (!kinds.includes(kind)) throw new Error(`Not changed: <${action.type}> works on ${KIND_WORDS[kinds[0]] || 'another kind of file'}`);
  return kind === 'database' ? editDatabase(content, action) : kind === 'timeline' ? editTimeline(content, action) : editBoard(kind, content, action);
}

// What a new, empty file of this kind holds; null for a kind that is not made this way.
function emptyFile(kind, title) {
  if (kind === 'canvas') return serializeCanvasState({ nodes: [], edges: [] });
  if (kind === 'timeline') return JSON.stringify(emptyTimeline(), null, 1);
  if (kind !== 'database') return null;
  const col = dbId('col');
  const view = dbId('view');
  return serializeDatabaseState({ version: 1, title, columns: [{ id: col, name: 'Name', type: 'text' }], rows: [], views: [{ id: view, name: 'Table', type: 'table' }], activeViewId: view });
}

// One line of a proposal: { verb, path, detail }.
function editRow(a) {
  if (a.type === 'row') return { verb: a.id ? 'Change row' : 'Add row', path: a.id ? `${a.path} · ${a.id}` : a.path, detail: a.body };
  if (a.type === 'delete-row') return { verb: 'Delete row', path: `${a.path} · ${a.id}`, detail: '' };
  const cut = (t) => (String(t).length > 40 ? `${String(t).slice(0, 40)}…` : String(t));
  if (a.type === 'card') return { verb: a.id ? 'Change card' : 'Add card', path: a.id ? `${a.path} · ${cut(a.id)}` : a.path, detail: [a.body, a.shape && `shape: ${a.shape}`, a.after && `after: ${a.after}${a.label ? ` (${a.label})` : ''}`].filter(Boolean).join('\n') };
  if (a.type === 'delete-card') return { verb: 'Delete card', path: `${a.path} · ${cut(a.id)}`, detail: '' };
  if (a.type === 'arrow' || a.type === 'delete-arrow') return { verb: a.type === 'arrow' ? 'Arrow' : 'Remove arrow', path: a.path, detail: `${a.from} → ${a.to}${a.label ? ` (${a.label})` : ''}` };
  if (a.type === 'event') return { verb: a.id ? 'Change event' : 'Add event', path: a.id ? `${a.path} · ${cut(a.id)}` : a.path, detail: [a.title, a.when && `when: ${a.when}`, a.after && `after: ${a.after}`, a.track && `track: ${a.track}`, a.link && `link: ${a.link}`, a.body].filter(Boolean).join('\n') };
  if (a.type === 'delete-event') return { verb: 'Delete event', path: `${a.path} · ${cut(a.id)}`, detail: '' };
  if (a.type === 'track') return { verb: 'Track', path: `${a.path} · ${a.name}`, detail: [a.from && `branches off: ${a.from}`, a.to && `rename to: ${a.to}`].filter(Boolean).join('\n') };
  return {
    verb: 'Column',
    path: `${a.path} · ${a.name}`,
    detail: [a.kind && `type: ${a.kind}`, a.options && `options: ${a.options}`, a.to && `rename to: ${a.to}`].filter(Boolean).join('\n')
  };
}

const isFileEdit = (type) => Object.hasOwn(EDIT_KINDS, type);

export { editFile, emptyFile, editRow, isFileEdit };
