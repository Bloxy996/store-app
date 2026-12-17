// ---------------------------------------------------------------------------
// Plain text of the structured file kinds, for things that read a file
// rather than draw it (Chat). One function per kind, each tolerant of a
// malformed file (the kind's own parser returns an empty document).
// Songs and drawings have no useful text and are not here.
// ---------------------------------------------------------------------------
import { parseDatabaseContent } from '../features/database/dbState.js';
import { parseCanvasContent } from '../features/canvas/canvasState.js';
import { parseFlow } from '../features/flowchart/flowState.js';
import { parseTimeline } from '../features/timeline/timelineState.js';

const READABLE_KINDS = { database: 'database', canvas: 'board', flowchart: 'flowchart', timeline: 'timeline' };
const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// One block per row: "column: value" lines. Select values become their labels.
function databaseText(content) {
  const db = parseDatabaseContent(content);
  const show = (col, v) => {
    if (v === null || v === undefined || v === '' || v === false) return '';
    const label = (id) => (col.options || []).find((o) => o.id === id)?.label ?? '';
    if (col.type === 'select') return label(v);
    if (col.type === 'multi_select') return (Array.isArray(v) ? v : []).map(label).filter(Boolean).join(', ');
    if (v === true) return 'yes';
    return typeof v === 'object' ? one(JSON.stringify(v)) : one(v);
  };
  return db.rows
    .map((row) =>
      db.columns
        .map((col) => [col.name, show(col, row.values?.[col.id])])
        .filter(([, v]) => v)
        .map(([name, v]) => `${name}: ${v}`)
        .join('\n')
    )
    .filter(Boolean)
    .join('\n\n');
}

// Each card's text, then the arrows between cards. `nameOf(fileId)` names a file card.
function canvasText(content, nameOf) {
  const { nodes, edges } = parseCanvasContent(content);
  const text = (n) => (n.type === 'text' ? String(n.text || '').trim() : n.type === 'file' ? `File: ${nameOf(n.file) || 'a file'}` : n.type === 'link' ? `Link: ${n.url || ''}` : n.label ? `Group: ${n.label}` : '');
  const short = new Map(nodes.map((n) => [n.id, one(text(n)).slice(0, 80)]));
  const cards = nodes.map(text).filter(Boolean);
  const arrows = edges.filter((e) => short.get(e.fromNode) && short.get(e.toNode)).map((e) => `"${short.get(e.fromNode)}" leads to "${short.get(e.toNode)}"${e.label ? ` (${one(e.label)})` : ''}`);
  return [...cards, arrows.join('\n')].filter(Boolean).join('\n\n');
}

function flowText(content) {
  const { nodes, edges } = parseFlow(content);
  const short = new Map(nodes.map((n) => [n.id, one(n.text).slice(0, 80)]));
  const boxes = nodes.map((n) => one(n.text)).filter(Boolean);
  const arrows = edges.filter((e) => short.get(e.from) && short.get(e.to)).map((e) => `"${short.get(e.from)}" leads to "${short.get(e.to)}"${e.label ? ` (${one(e.label)})` : ''}`);
  return [boxes.join('\n'), arrows.join('\n')].filter(Boolean).join('\n\n');
}

// One block per track, events in file order, each with its date, note and what it follows.
function timelineText(content) {
  const { tracks, events } = parseTimeline(content);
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

function fileText(kind, content, nameOf = () => '') {
  if (kind === 'database') return databaseText(content);
  if (kind === 'canvas') return canvasText(content, nameOf);
  if (kind === 'flowchart') return flowText(content);
  if (kind === 'timeline') return timelineText(content);
  return '';
}

export { READABLE_KINDS, fileText };
