// ---------------------------------------------------------------------------
// Plain text of the structured file kinds, for things that read a file
// rather than draw it (Chat). One function per kind, each tolerant of a
// malformed file (the kind's own parser returns an empty document).
// Songs and drawings have no useful text and are not here.
// ---------------------------------------------------------------------------
import { parseDatabaseContent } from '../features/database/dbState.js';
import { parseCanvasContent } from '../features/canvas/canvasState.js';
import { parseTimeline } from '../features/timeline/timelineState.js';

const READABLE_KINDS = { database: 'database', canvas: 'board', flowchart: 'flowchart', timeline: 'timeline' };
const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// One block per row: "column: value" lines. Select values become their labels.
// With `ids`, the columns come first and each row carries its id, as the edit commands (fileEdits.js) need them.
function databaseText(content, ids) {
  const db = parseDatabaseContent(content);
  const about = (col) => `${col.name} (${col.type}${col.options?.length ? `: ${col.options.map((o) => o.label).join(', ')}` : ''})`;
  const head = ids ? [`Columns: ${db.columns.map(about).join('; ')}${db.source ? '\nIts rows are notes: change a note\'s properties, not the rows.' : ''}`] : [];
  const show = (col, v) => {
    if (v === null || v === undefined || v === '' || v === false) return '';
    const label = (id) => (col.options || []).find((o) => o.id === id)?.label ?? '';
    if (col.type === 'select') return label(v);
    if (col.type === 'multi_select') return (Array.isArray(v) ? v : []).map(label).filter(Boolean).join(', ');
    if (v === true) return 'yes';
    return typeof v === 'object' ? one(JSON.stringify(v)) : one(v);
  };
  const rows = db.rows
    .map((row) => {
      const cells = db.columns
        .map((col) => [col.name, show(col, row.values?.[col.id])])
        .filter(([, v]) => v)
        .map(([name, v]) => `${name}: ${v}`)
        .join('\n');
      return ids ? `Row ${row.id}${cells ? `\n${cells}` : ' (empty)'}` : cells;
    })
    .filter(Boolean);
  return [...head, ...rows].join('\n\n');
}

// Each card's text, then the arrows between cards. `nameOf(fileId)` names a file card.
// With `ids`, each card and arrow carries the ids the edit commands (fileEdits.js) need.
function canvasText(content, nameOf, ids) {
  const { nodes, edges } = parseCanvasContent(content);
  const text = (n) => (n.type === 'text' ? String(n.text || '').trim() : n.type === 'file' ? `File: ${nameOf(n.file) || 'a file'}` : n.type === 'link' ? `Link: ${n.url || ''}` : n.label ? `Group: ${n.label}` : '');
  const short = new Map(nodes.map((n) => [n.id, one(text(n)).slice(0, 80)]));
  if (ids) {
    const cards = nodes.map((n) => `Card ${n.id}${n.shape ? ` (${n.shape})` : ''}\n${text(n) || '(empty)'}`);
    const arrows = edges.filter((e) => short.has(e.fromNode) && short.has(e.toNode)).map((e) => `Arrow from ${e.fromNode} to ${e.toNode}${e.label ? ` (${one(e.label)})` : ''}`);
    return [...cards, arrows.join('\n')].filter(Boolean).join('\n\n');
  }
  const cards = nodes.map(text).filter(Boolean);
  const arrows = edges.filter((e) => short.get(e.fromNode) && short.get(e.toNode)).map((e) => `"${short.get(e.fromNode)}" leads to "${short.get(e.toNode)}"${e.label ? ` (${one(e.label)})` : ''}`);
  return [...cards, arrows.join('\n')].filter(Boolean).join('\n\n');
}

// One block per track, events in file order, each with its date, note and what it follows.
function timelineText(content, ids) {
  const { tracks, events } = parseTimeline(content);
  if (ids) {
    return tracks
      .map((t) => {
        const head = `Track ${t.id}: ${t.name}${t.from ? ` (branches off ${t.from})` : ''}`;
        const own = events.filter((e) => e.track === t.id).map((e) => `Event ${e.id}: ${e.title || 'untitled event'}${e.when ? `\n  when: ${e.when}` : ''}${e.after.length ? `\n  after: ${e.after.join(', ')}` : ''}${e.link ? `\n  link: ${e.link}` : ''}${e.note ? `\n  note: ${one(e.note)}` : ''}`);
        return [head, ...own].join('\n');
      })
      .join('\n\n');
  }
  const title = new Map(events.map((e) => [e.id, e.title || 'untitled event']));
  return tracks
    .map((t) => {
      const own = events.filter((e) => e.track === t.id);
      if (!own.length) return '';
      const head = `Track: ${t.name}${t.from ? ` (branches off "${title.get(t.from)}")` : ''}`;
      const lines = own.map((e) => `- ${e.when ? `${e.when}: ` : ''}${e.title || 'untitled event'}${e.after.length ? ` (after ${e.after.map((a) => `"${title.get(a)}"`).join(', ')})` : ''}${e.note ? `. ${one(e.note)}` : ''}`);
      return [head, ...lines].join('\n');
    })
    .filter(Boolean)
    .join('\n\n');
}

// A long cell or note is one line here; readers that cut text into passages
// drop the tail of an overlong line, so those are broken at spaces.
const LINE_MAX = 600;
function wrapLongLines(text) {
  return text
    .split('\n')
    .map((line) => {
      const parts = [];
      let rest = line;
      while (rest.length > LINE_MAX) {
        const at = rest.lastIndexOf(' ', LINE_MAX);
        const cut = at > 0 ? at : LINE_MAX;
        parts.push(rest.slice(0, cut));
        rest = rest.slice(cut).trimStart();
      }
      parts.push(rest);
      return parts.join('\n');
    })
    .join('\n');
}

function fileText(kind, content, nameOf = () => '', { ids = false } = {}) {
  const text = kind === 'database' ? databaseText(content, ids) : kind === 'canvas' || kind === 'flowchart' ? canvasText(content, nameOf, ids) : kind === 'timeline' ? timelineText(content, ids) : '';
  return wrapLongLines(text);
}

export { READABLE_KINDS, fileText };
