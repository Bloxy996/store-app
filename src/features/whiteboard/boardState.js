// ---------------------------------------------------------------------------
// Whiteboard document (.board): JSON, one object per file.
//   { version: 1, items: [
//       { id, type: 'stroke', tool: 'pen' | 'highlighter', color, size, points: [[x, y], ...] },
//       { id, type: 'text', x, y, text, color, size },
//       { id, type: 'image', x, y, w, h, fileId } ] }
// `color` is a key of BOARD_COLORS; 'ink' follows the theme's text colour
// so a board drawn in dark mode stays readable in light mode.
// ---------------------------------------------------------------------------
const BOARD_COLORS = {
  ink: 'var(--text-normal)',
  grey: '#8a8a8a',
  red: '#d06060',
  amber: '#d0a040',
  green: '#5ca874',
  violet: '#8875e0'
};
const round1 = (v) => Math.round(v * 10) / 10;

function parseBoard(text) {
  try {
    const raw = JSON.parse(text || '{}');
    const items = (Array.isArray(raw.items) ? raw.items : [])
      .map((it) => {
        if (!it || !it.id) return null;
        const color = BOARD_COLORS[it.color] ? it.color : 'ink';
        if (it.type === 'stroke' && Array.isArray(it.points) && it.points.length) {
          const points = it.points.filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
          if (!points.length) return null;
          return { id: String(it.id), type: 'stroke', tool: it.tool === 'highlighter' ? 'highlighter' : 'pen', color, size: Math.min(60, Math.max(1, Number(it.size) || 3)), points };
        }
        if (it.type === 'text') return { id: String(it.id), type: 'text', x: Number(it.x) || 0, y: Number(it.y) || 0, text: String(it.text ?? ''), color, size: Math.min(96, Math.max(8, Number(it.size) || 18)) };
        if (it.type === 'image' && it.fileId) return { id: String(it.id), type: 'image', x: Number(it.x) || 0, y: Number(it.y) || 0, w: Math.max(20, Number(it.w) || 240), h: Math.max(20, Number(it.h) || 180), fileId: String(it.fileId) };
        return null;
      })
      .filter(Boolean);
    return { version: 1, items };
  } catch {
    return { version: 1, items: [] };
  }
}

// Smooth path through the points (quadratic curves between midpoints).
function strokePath(points) {
  if (points.length === 1) return `M${points[0][0]} ${points[0][1]}l0.01 0`;
  let d = `M${points[0][0]} ${points[0][1]}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    d += `Q${x} ${y} ${round1((x + nx) / 2)} ${round1((y + ny) / 2)}`;
  }
  const last = points[points.length - 1];
  return `${d}L${last[0]} ${last[1]}`;
}

function textSize(it) {
  const lines = it.text.split('\n');
  return { w: Math.max(...lines.map((l) => l.length), 1) * it.size * 0.56, h: lines.length * it.size * 1.25 };
}

function itemBounds(it) {
  if (it.type === 'stroke') {
    const pad = it.size / 2;
    return {
      minX: Math.min(...it.points.map((p) => p[0])) - pad,
      minY: Math.min(...it.points.map((p) => p[1])) - pad,
      maxX: Math.max(...it.points.map((p) => p[0])) + pad,
      maxY: Math.max(...it.points.map((p) => p[1])) + pad
    };
  }
  if (it.type === 'text') {
    const { w, h } = textSize(it);
    return { minX: it.x, minY: it.y, maxX: it.x + w, maxY: it.y + h };
  }
  return { minX: it.x, minY: it.y, maxX: it.x + it.w, maxY: it.y + it.h };
}

function boardBounds(doc) {
  if (!doc.items.length) return null;
  const boxes = doc.items.map(itemBounds);
  return { minX: Math.min(...boxes.map((b) => b.minX)), minY: Math.min(...boxes.map((b) => b.minY)), maxX: Math.max(...boxes.map((b) => b.maxX)), maxY: Math.max(...boxes.map((b) => b.maxY)) };
}

function distToSegment(px, py, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / len2)) : 0;
  return Math.hypot(px - (a[0] + dx * t), py - (a[1] + dy * t));
}

// Topmost item within `radius` of the point (strokes test the line itself).
function hitItem(doc, x, y, radius) {
  for (let i = doc.items.length - 1; i >= 0; i -= 1) {
    const it = doc.items[i];
    const b = itemBounds(it);
    if (x < b.minX - radius || x > b.maxX + radius || y < b.minY - radius || y > b.maxY + radius) continue;
    if (it.type !== 'stroke') return it;
    const reach = radius + it.size / 2;
    if (it.points.length === 1 ? Math.hypot(x - it.points[0][0], y - it.points[0][1]) <= reach : it.points.some((p, j) => j > 0 && distToSegment(x, y, it.points[j - 1], p) <= reach)) return it;
  }
  return null;
}

function moveItem(it, dx, dy) {
  if (it.type === 'stroke') return { ...it, points: it.points.map(([x, y]) => [round1(x + dx), round1(y + dy)]) };
  return { ...it, x: round1(it.x + dx), y: round1(it.y + dy) };
}

export { BOARD_COLORS, round1, parseBoard, strokePath, textSize, itemBounds, boardBounds, hitItem, moveItem };
