import { clamp } from '../../lib/mathUtils.js';

const GUIDE_RANGE = 1e6;
const DEFAULT_PERSPECTIVE = {
  enabled: false, mode: 2, horizon: 300, xs: [120, 1050], third: { x: 585, y: -440 },
  opacity: 0.4, density: 16, snap: true
};

function normalizePerspective(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const number = (value, fallback, min, max) => Number.isFinite(value) ? clamp(value, min, max) : fallback;
  const coordinate = (value, fallback) => number(value, fallback, -GUIDE_RANGE, GUIDE_RANGE);
  return {
    enabled: raw.enabled === true,
    mode: [1, 2, 3].includes(raw.mode) ? raw.mode : DEFAULT_PERSPECTIVE.mode,
    horizon: coordinate(raw.horizon, DEFAULT_PERSPECTIVE.horizon),
    xs: DEFAULT_PERSPECTIVE.xs.map((fallback, i) => coordinate(raw.xs?.[i], fallback)),
    third: {
      x: coordinate(raw.third?.x, DEFAULT_PERSPECTIVE.third.x),
      y: coordinate(raw.third?.y, DEFAULT_PERSPECTIVE.third.y)
    },
    opacity: number(raw.opacity, DEFAULT_PERSPECTIVE.opacity, 0.1, 1),
    density: Math.round(number(raw.density, DEFAULT_PERSPECTIVE.density, 4, 36)),
    snap: raw.snap !== false
  };
}

function vanishingPoints(guide) {
  if (guide.mode === 1) return [{ x: guide.xs[0], y: guide.horizon }];
  const points = guide.xs.map((x) => ({ x, y: guide.horizon }));
  return guide.mode === 3 ? [...points, guide.third] : points;
}

function guideRayDirections(guide, point) {
  const directions = vanishingPoints(guide).map((vp) => ({ x: vp.x - point.x, y: vp.y - point.y }));
  if (guide.mode === 1) directions.push({ x: 1, y: 0 }, { x: 0, y: 1 });
  if (guide.mode === 2) directions.push({ x: 0, y: 1 });
  return directions;
}

function snapPerspective(start, target, guide, tolerance) {
  if (!start || !guide?.enabled || !guide.snap) return null;
  const dx = target.x - start.x, dy = target.y - start.y;
  if (Math.hypot(dx, dy) < tolerance * 0.7) return null;
  let nearest = null;
  let best = tolerance;
  for (const dir of guideRayDirections(guide, start)) {
    const len = Math.hypot(dir.x, dir.y);
    if (len < 1e-8) continue;
    const error = Math.abs(dx * dir.y - dy * dir.x) / len;
    if (error > best) continue;
    best = error;
    const along = (dx * dir.x + dy * dir.y) / (len * len);
    nearest = { x: start.x + along * dir.x, y: start.y + along * dir.y };
  }
  return nearest;
}

function snapPerspectiveStroke(points, start, guide, tolerance) {
  if (points.length < 2) return null;
  const end = snapPerspective(start, points.at(-1), guide, tolerance);
  if (!end) return null;
  const dx = end.x - start.x, dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  if (length < tolerance) return null;
  return points.every((p) => {
    const along = clamp(((p.x - start.x) * dx + (p.y - start.y) * dy) / (length * length), 0, 1);
    return Math.hypot(p.x - start.x - along * dx, p.y - start.y - along * dy) <= tolerance;
  })
    ? [start, end] : null;
}

function movePerspectiveHandle(guide, handle, point) {
  const bound = (value) => clamp(value, -GUIDE_RANGE, GUIDE_RANGE);
  if (handle === 'horizon') return { ...guide, horizon: bound(point.y) };
  if (handle === 2) return { ...guide, third: { x: bound(point.x), y: bound(point.y) } };
  return { ...guide, xs: guide.xs.map((x, i) => i === handle ? bound(point.x) : x) };
}

export { DEFAULT_PERSPECTIVE, normalizePerspective, vanishingPoints, snapPerspective, snapPerspectiveStroke, movePerspectiveHandle };
