

// ============================================================================
// CANVAS BOARD — an Obsidian-style infinite canvas, stored as JSON inside a
// ".canvas" file. Same "just JSON through the debounced Drive-save pipeline"
// approach as the Database section above (see the file-format note at
// CANVAS_EXTENSIONS near the top of this file). Schema:
//
//   { nodes: [
//       { id, type:'text',  x,y,width,height, color, text, shape },  // shape: CANVAS_SHAPES; absent = a plain card, text top-left
//       { id, type:'file',  x,y,width,height, color, file: <driveFileId> },
//       { id, type:'link',  x,y,width,height, color, url },
//       { id, type:'group', x,y,width,height, color, label }
//     ],
//     edges: [ { id, fromNode, fromSide, toNode, toSide, color, label } ] }
//
// Performance notes (see also the mobile/perf pass elsewhere in this file):
//  - Node drag/resize never calls `onChange` per pixel. Live movement is
//    tracked in a `liveOverrides` Map, batched to one state update per
//    animation frame (see scheduleLiveOverrides), and only merged into the
//    real (persisted) state — one single onChange/save — on pointer-up.
//  - A plain click (pointerdown+up with no real movement) never touches
//    state at all, so opening a canvas and clicking around doesn't spam
//    Drive with saves.
// ============================================================================
const CANVAS_MIN_W = 120;

const CANVAS_MIN_H = 60;

const CANVAS_COLORS = ['#e0555a', '#e0a63d', '#d8c34a', '#6fcf97', '#4fb0c6', '#9b7fd1'];

const CANVAS_ZOOM_MIN = 0.1;

const CANVAS_ZOOM_MAX = 3;

const CANVAS_MOVE_THRESHOLD = 3; // world px before a pointerdown counts as a drag, not a click

// Optional grid snap (off by default — see CanvasView's `snapEnabled` state
// and the toolbar toggle; nothing snaps unless the user turns it on).
const CANVAS_GRID_SIZE = 20;

function canvasSnap(value, enabled) {
  return enabled ? Math.round(value / CANVAS_GRID_SIZE) * CANVAS_GRID_SIZE : value;
}


// Shapes a text card can take, so a flowchart is a board of shaped cards.
const CANVAS_SHAPES = ['rect', 'round', 'diamond', 'ellipse', 'note'];
const CANVAS_SHAPE_LABELS = { card: 'Card (text from the top left)', rect: 'Box', round: 'Rounded (start / end)', diamond: 'Diamond (decision)', ellipse: 'Oval (state)', note: 'Note' };

// The older flowchart document (.flow, see features/flowchart/flowState.js)
// as a board: shapes become shaped text cards, tones become card colours,
// arrows leave and arrive on the sides facing each other.
const FLOW_TONE_COLORS = { accent: 'var(--accent)', green: '#5ca874', amber: '#cca048', red: '#cc6060' };
function isFlowDocument(p) {
  const nodes = Array.isArray(p?.nodes) ? p.nodes : [];
  return nodes.length > 0 ? nodes.every((n) => n && !n.type) : p?.version === 1 && Array.isArray(p?.edges) && !('tracks' in p);
}
function flowToCanvas(p) {
  const nodes = (p.nodes || [])
    .filter((n) => n && n.id)
    .map((n) => ({
      id: String(n.id),
      type: 'text',
      x: Number(n.x) || 0,
      y: Number(n.y) || 0,
      width: Math.max(40, Number(n.w) || 140),
      height: Math.max(30, Number(n.h) || 60),
      text: String(n.text ?? ''),
      shape: CANVAS_SHAPES.includes(n.shape) ? n.shape : 'rect', // an explicit 'rect' keeps the text centred like the other shapes
      ...(FLOW_TONE_COLORS[n.tone] ? { color: FLOW_TONE_COLORS[n.tone] } : {})
    }));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const seen = new Set();
  const edges = (Array.isArray(p.edges) ? p.edges : [])
    .filter((e) => e && e.id && byId.has(e.from) && byId.has(e.to) && e.from !== e.to)
    .map((e) => {
      const a = canvasNodeRect(byId.get(e.from));
      const b = canvasNodeRect(byId.get(e.to));
      const across = Math.abs(b.cx - a.cx) >= Math.abs(b.cy - a.cy);
      let fromSide = across ? (b.cx >= a.cx ? 'right' : 'left') : b.cy >= a.cy ? 'bottom' : 'top';
      let toSide = canvasOppositeSide(fromSide);
      // The return arrow of a pair that point at each other takes the other axis, so the two don't lie on one path.
      const key = `${e.from}>${e.to}`;
      if (seen.has(`${e.to}>${e.from}`) || seen.has(key)) fromSide = toSide = across ? 'bottom' : 'right';
      seen.add(key);
      return { id: String(e.id), fromNode: e.from, fromSide, toNode: e.to, toSide, ...(e.label ? { label: String(e.label) } : {}) };
    });
  return { nodes, edges };
}

function makeDefaultCanvasState() {
  return { nodes: [], edges: [] };
}


// Tolerant parse: malformed/foreign JSON just yields a fresh empty canvas
// rather than crashing the pane, same convention as parseDatabaseContent.
function parseCanvasContent(content) {
  if (!content || !content.trim()) return makeDefaultCanvasState();
  try {
    const p = JSON.parse(content);
    if (isFlowDocument(p)) return flowToCanvas(p);
    const nodes = Array.isArray(p?.nodes)
      ? p.nodes.filter((n) => n && n.id && n.type).map((n) => ({
          width: CANVAS_MIN_W,
          height: CANVAS_MIN_H,
          x: 0,
          y: 0,
          ...n
        }))
      : [];
    const edges = Array.isArray(p?.edges) ? p.edges.filter((e) => e && e.id && e.fromNode && e.toNode) : [];
    return { nodes, edges };
  } catch {
    return makeDefaultCanvasState();
  }
}


function serializeCanvasState(state) {
  return JSON.stringify({ nodes: state.nodes, edges: state.edges }, null, 2);
}


function canvasNodeRect(node) {
  return {
    left: node.x,
    top: node.y,
    right: node.x + node.width,
    bottom: node.y + node.height,
    cx: node.x + node.width / 2,
    cy: node.y + node.height / 2
  };
}


function canvasSideAnchor(node, side) {
  const r = canvasNodeRect(node);
  if (side === 'top') return { x: r.cx, y: r.top };
  if (side === 'bottom') return { x: r.cx, y: r.bottom };
  if (side === 'left') return { x: r.left, y: r.cy };
  return { x: r.right, y: r.cy };
}


function canvasOppositeSide(side) {
  return side === 'top' ? 'bottom' : side === 'bottom' ? 'top' : side === 'left' ? 'right' : 'left';
}


// Whichever side of `node` is closest to world point `pt` — used when an
// edge is dropped onto a node's body rather than one of its 4 dots.
function canvasNearestSide(node, pt) {
  const r = canvasNodeRect(node);
  const d = { top: Math.abs(pt.y - r.top), bottom: Math.abs(pt.y - r.bottom), left: Math.abs(pt.x - r.left), right: Math.abs(pt.x - r.right) };
  return Object.keys(d).reduce((a, b) => (d[a] <= d[b] ? a : b));
}


function canvasHitTest(nodes, pt, excludeId) {
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    if (n.id === excludeId || n.type === 'group') continue;
    if (pt.x >= n.x && pt.x <= n.x + n.width && pt.y >= n.y && pt.y <= n.y + n.height) return n;
  }
  return null;
}


// World-unit distance from a point to a node's rect (0 if the point is
// already inside it). Used to find "nearby" cards while dragging a
// connection, so their 4 dots can be surfaced as drop targets even before
// the pointer is exactly over the card (see canvasNodesNear).
function canvasDistToRect(node, pt) {
  const r = canvasNodeRect(node);
  const dx = Math.max(r.left - pt.x, 0, pt.x - r.right);
  const dy = Math.max(r.top - pt.y, 0, pt.y - r.bottom);
  return Math.hypot(dx, dy);
}


// Ids of every non-group node within `dist` world px of `pt`, excluding
// `excludeId` (the card the connection is being dragged from). Caller
// passes a distance already divided by zoom so the "nearby" radius stays
// visually constant on screen regardless of zoom level.
function canvasNodesNear(nodes, pt, excludeId, dist) {
  const ids = new Set();
  for (const n of nodes) {
    if (n.id === excludeId || n.type === 'group') continue;
    if (canvasDistToRect(n, pt) <= dist) ids.add(n.id);
  }
  return ids;
}


// A gently-curved connector (Obsidian-style): control points are pulled
// straight out from each anchor along its side's normal, so the curve
// always leaves/arrives perpendicular to the card it's attached to.
function canvasEdgePath(from, fromSide, to, toSide) {
  const pull = Math.max(30, Math.min(140, Math.hypot(to.x - from.x, to.y - from.y) / 2));
  const off = (side) => (side === 'top' ? { x: 0, y: -pull } : side === 'bottom' ? { x: 0, y: pull } : side === 'left' ? { x: -pull, y: 0 } : { x: pull, y: 0 });
  const o1 = off(fromSide);
  const o2 = off(toSide);
  return `M ${from.x} ${from.y} C ${from.x + o1.x} ${from.y + o1.y}, ${to.x + o2.x} ${to.y + o2.y}, ${to.x} ${to.y}`;
}

// Screen-px radius (divided by zoom before use) for the "nearby card" dot
// reveal while dragging a connection — see canvasNodesNear.
const CANVAS_CONNECT_NEAR_PX = 70;

export { CANVAS_SHAPES, CANVAS_SHAPE_LABELS, CANVAS_MIN_W, CANVAS_MIN_H, CANVAS_COLORS, CANVAS_ZOOM_MIN, CANVAS_ZOOM_MAX, CANVAS_MOVE_THRESHOLD, CANVAS_CONNECT_NEAR_PX, CANVAS_GRID_SIZE, makeDefaultCanvasState, parseCanvasContent, serializeCanvasState, canvasNodeRect, canvasSideAnchor, canvasOppositeSide, canvasNearestSide, canvasHitTest, canvasNodesNear, canvasEdgePath, canvasSnap };
