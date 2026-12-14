// ---------------------------------------------------------------------------
// Flowchart document (.flow): JSON, one object per file, like .canvas/.vec.
//   { version: 1,
//     nodes: [{ id, x, y, w, h, shape, text, tone }],
//     edges: [{ id, from, to, label }] }
// x/y are the node's top-left in world units. `tone` names a fill from
// FLOW_TONES so the chart follows the light/dark theme.
// ---------------------------------------------------------------------------
const FLOW_SHAPES = ['rect', 'round', 'diamond', 'ellipse', 'note'];
const FLOW_SHAPE_LABELS = { rect: 'Step', round: 'Start / end', diamond: 'Decision', ellipse: 'State', note: 'Note' };
const FLOW_TONES = {
  plain: { fill: 'var(--bg-3)', stroke: 'var(--text-faint)' },
  accent: { fill: 'var(--accent-soft)', stroke: 'var(--accent)' },
  green: { fill: 'rgba(92, 168, 116, 0.22)', stroke: '#5ca874' },
  amber: { fill: 'rgba(204, 160, 72, 0.22)', stroke: '#cca048' },
  red: { fill: 'rgba(204, 96, 96, 0.22)', stroke: '#cc6060' }
};
const GRID = 10;
const snap = (v) => Math.round(v / GRID) * GRID;

function emptyFlow() {
  return { version: 1, nodes: [], edges: [] };
}

function parseFlow(text) {
  try {
    const raw = JSON.parse(text || '{}');
    const nodes = (Array.isArray(raw.nodes) ? raw.nodes : [])
      .filter((n) => n && n.id)
      .map((n) => ({
        id: String(n.id),
        x: Number(n.x) || 0,
        y: Number(n.y) || 0,
        w: Math.max(40, Number(n.w) || 140),
        h: Math.max(30, Number(n.h) || 60),
        shape: FLOW_SHAPES.includes(n.shape) ? n.shape : 'rect',
        text: String(n.text ?? ''),
        tone: FLOW_TONES[n.tone] ? n.tone : 'plain'
      }));
    const ids = new Set(nodes.map((n) => n.id));
    const edges = (Array.isArray(raw.edges) ? raw.edges : [])
      .filter((e) => e && e.id && ids.has(e.from) && ids.has(e.to) && e.from !== e.to)
      .map((e) => ({ id: String(e.id), from: e.from, to: e.to, label: String(e.label ?? '') }));
    return { version: 1, nodes, edges };
  } catch {
    return emptyFlow();
  }
}

// Where the line from a node's centre toward (tx, ty) leaves its outline.
function boundaryPoint(n, tx, ty) {
  const cx = n.x + n.w / 2;
  const cy = n.y + n.h / 2;
  const dx = tx - cx;
  const dy = ty - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const hw = n.w / 2;
  const hh = n.h / 2;
  let t;
  if (n.shape === 'ellipse') t = 1 / Math.hypot(dx / hw, dy / hh);
  else if (n.shape === 'diamond') t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
  else t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
  return { x: cx + dx * t, y: cy + dy * t };
}

const isPaired = (edge, edges) => edges.some((e) => e.from === edge.to && e.to === edge.from);

// `paired`: an arrow also runs the other way between the same two shapes.
// Each is then shifted to its own side so both stay visible and clickable.
function edgeGeometry(edge, nodesById, paired = false) {
  const a = nodesById.get(edge.from);
  const b = nodesById.get(edge.to);
  if (!a || !b) return null;
  const p1 = boundaryPoint(a, b.x + b.w / 2, b.y + b.h / 2);
  const p2 = boundaryPoint(b, a.x + a.w / 2, a.y + a.h / 2);
  const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  if (paired && len) {
    const ox = (-(p2.y - p1.y) / len) * 7;
    const oy = ((p2.x - p1.x) / len) * 7;
    p1.x += ox;
    p1.y += oy;
    p2.x += ox;
    p2.y += oy;
  }
  return { p1, p2, mid: { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 } };
}

// Half-width of an arrow label's background box (12px text).
const labelHalfWidth = (label) => label.length * 3.4 + 5;

// Shapes plus arrow labels, which can stick out past the shapes.
function flowBounds(doc) {
  if (!doc.nodes.length) return null;
  const box = {
    minX: Math.min(...doc.nodes.map((n) => n.x)),
    minY: Math.min(...doc.nodes.map((n) => n.y)),
    maxX: Math.max(...doc.nodes.map((n) => n.x + n.w)),
    maxY: Math.max(...doc.nodes.map((n) => n.y + n.h))
  };
  const nodesById = new Map(doc.nodes.map((n) => [n.id, n]));
  doc.edges.forEach((edge) => {
    const g = edge.label && edgeGeometry(edge, nodesById, isPaired(edge, doc.edges));
    if (!g) return;
    const half = labelHalfWidth(edge.label);
    box.minX = Math.min(box.minX, g.mid.x - half);
    box.maxX = Math.max(box.maxX, g.mid.x + half);
    box.minY = Math.min(box.minY, g.mid.y - 9);
    box.maxY = Math.max(box.maxY, g.mid.y + 9);
  });
  return box;
}

// SVG <text> has no wrapping; break on words using an average glyph width.
function wrapLabel(text, maxWidth, fontSize = 13) {
  const maxChars = Math.max(4, Math.floor(maxWidth / (fontSize * 0.56)));
  const out = [];
  String(text).split('\n').forEach((para) => {
    let line = '';
    para.split(/\s+/).forEach((word) => {
      if (!line) line = word;
      else if (`${line} ${word}`.length <= maxChars) line = `${line} ${word}`;
      else {
        out.push(line);
        line = word;
      }
    });
    out.push(line);
  });
  return out;
}

export { labelHalfWidth, isPaired, FLOW_SHAPES, FLOW_SHAPE_LABELS, FLOW_TONES, GRID, snap, emptyFlow, parseFlow, boundaryPoint, edgeGeometry, flowBounds, wrapLabel };
