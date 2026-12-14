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

function insideNode(n, x, y) {
  const dx = Math.abs(x - (n.x + n.w / 2)) / (n.w / 2);
  const dy = Math.abs(y - (n.y + n.h / 2)) / (n.h / 2);
  if (n.shape === 'ellipse') return dx * dx + dy * dy <= 1;
  if (n.shape === 'diamond') return dx + dy <= 1;
  return dx <= 1 && dy <= 1;
}

const isPaired = (edge, edges) => edges.some((e) => e.from === edge.to && e.to === edge.from);

// `paired`: an arrow also runs the other way between the same two shapes.
// Each is then shifted to its own side so both stay visible and clickable.
function edgeGeometry(edge, nodesById, paired = false) {
  const a = nodesById.get(edge.from);
  const b = nodesById.get(edge.to);
  if (!a || !b) return null;
  const ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
  const bc = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  const dist = Math.hypot(bc.x - ac.x, bc.y - ac.y);
  if (!paired || !dist) {
    const p1 = boundaryPoint(a, bc.x, bc.y);
    const p2 = boundaryPoint(b, ac.x, ac.y);
    return { p1, p2, mid: { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 } };
  }
  // Paired: run along a parallel line 7px to one side, and find where that
  // line leaves each shape so both ends still touch the outlines.
  const ox = (-(bc.y - ac.y) / dist) * 7;
  const oy = ((bc.x - ac.x) / dist) * 7;
  const s = { x: ac.x + ox, y: ac.y + oy };
  const e = { x: bc.x + ox, y: bc.y + oy };
  const exit = (node, from, to) => {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 20; i++) {
      const t = (lo + hi) / 2;
      if (insideNode(node, from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t)) lo = t;
      else hi = t;
    }
    return { x: from.x + (to.x - from.x) * lo, y: from.y + (to.y - from.y) * lo };
  };
  const p1 = exit(a, s, e);
  const p2 = exit(b, e, s);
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
