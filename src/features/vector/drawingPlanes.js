import { clamp } from '../../lib/mathUtils.js';

const RAD = Math.PI / 180;
const WORLD_LIMIT = 20000;
const DEFAULT_PLANE_VIEW = { yaw: -32, pitch: 24, zoom: 1, target: { x: 0, y: 0, z: 0 }, projection: 'perspective' };
const ORIGIN = { x: 0, y: 0, z: 0 };
const AXES = ['x', 'y', 'z'];
const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const mul = (v, n) => ({ x: v.x * n, y: v.y * n, z: v.z * n });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const number = (raw, fallback, min, max) => Number.isFinite(raw) ? clamp(raw, min, max) : fallback;
const vector = (raw, min, max) => Object.fromEntries(AXES.map((axis) => [axis, number(raw?.[axis], 0, min, max)]));

function makeDrawingPlane(id, name = 'Plane', position = ORIGIN, rotation = ORIGIN) {
  return { id, name, position, rotation, scale: 1, width: 440, height: 320, visible: true, strokes: [] };
}

function normalizeDrawingPlanes(raw) {
  if (!Array.isArray(raw)) return [];
  const ids = new Set();
  return raw.flatMap((plane) => {
    if (!plane || typeof plane.id !== 'string' || !plane.id || ids.has(plane.id)) return [];
    ids.add(plane.id);
    return [{
      ...makeDrawingPlane(plane.id, typeof plane.name === 'string' && plane.name.trim() ? plane.name.trim().slice(0, 80) : 'Plane'),
      position: vector(plane.position, -WORLD_LIMIT, WORLD_LIMIT),
      rotation: vector(plane.rotation, -360, 360),
      scale: number(plane.scale, 1, 0.1, 10),
      width: number(plane.width, 440, 32, 2400),
      height: number(plane.height, 320, 32, 2400),
      visible: plane.visible !== false,
      strokes: Array.isArray(plane.strokes) ? plane.strokes.flatMap((stroke) => {
        if (!Array.isArray(stroke?.points)) return [];
        const points = stroke.points.filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y))
          .map((p) => ({ x: clamp(p.x, -WORLD_LIMIT, WORLD_LIMIT), y: clamp(p.y, -WORLD_LIMIT, WORLD_LIMIT) }));
        if (points.length < 2) return [];
        return [{
          points,
          color: /^#[\da-f]{6}([\da-f]{2})?$/i.test(stroke.color) ? stroke.color : '#e0e0e0',
          width: number(stroke.width, 3, 0.5, 40)
        }];
      }) : []
    }];
  });
}

function planeBasis(plane) {
  const [sx, sy, sz] = AXES.map((axis) => Math.sin(plane.rotation[axis] * RAD));
  const [cx, cy, cz] = AXES.map((axis) => Math.cos(plane.rotation[axis] * RAD));
  const u = { x: cz * cy, y: sz * cy, z: -sy };
  const v = { x: cz * sy * sx - sz * cx, y: sz * sy * sx + cz * cx, z: cy * sx };
  const n = { x: u.y * v.z - u.z * v.y, y: u.z * v.x - u.x * v.z, z: u.x * v.y - u.y * v.x };
  return { u, v, n };
}

function planeToWorld(plane, point, basis = planeBasis(plane)) {
  return add(plane.position, add(mul(basis.u, point.x * plane.scale), mul(basis.v, point.y * plane.scale)));
}

function cameraBasis(camera, size) {
  const yaw = camera.yaw * RAD, pitch = camera.pitch * RAD;
  const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
  const right = { x: cy, y: 0, z: sy };
  const down = { x: sy * sp, y: cp, z: -cy * sp };
  const normal = { x: -sy * cp, y: sp, z: cy * cp };
  const distance = camera.distance || 900;
  const scale = Math.min(size.width, size.height) / 700 * camera.zoom;
  return { right, down, normal, distance, scale };
}

function projectPoint(point, camera, size, basis = cameraBasis(camera, size)) {
  const offset = sub(point, camera.target);
  const depth = dot(offset, basis.normal);
  const distance = basis.distance - depth;
  if (camera.projection === 'perspective' && distance < 5) return null;
  const factor = basis.scale * (camera.projection === 'perspective' ? basis.distance / distance : 1);
  return { x: size.width / 2 + dot(offset, basis.right) * factor, y: size.height / 2 + dot(offset, basis.down) * factor, depth, factor };
}

function screenRay(point, camera, size, basis = cameraBasis(camera, size)) {
  const lateral = add(mul(basis.right, (point.x - size.width / 2) / basis.scale), mul(basis.down, (point.y - size.height / 2) / basis.scale));
  const eye = add(camera.target, mul(basis.normal, basis.distance));
  if (camera.projection === 'orthographic') return { origin: add(camera.target, lateral), direction: mul(basis.normal, -1), bidirectional: true };
  return { origin: eye, direction: sub(lateral, mul(basis.normal, basis.distance)) };
}

function pointOnPlane(ray, plane, basis = planeBasis(plane)) {
  const den = dot(ray.direction, basis.n);
  if (Math.abs(den) < 1e-7 * Math.hypot(ray.direction.x, ray.direction.y, ray.direction.z)) return null;
  const t = dot(sub(plane.position, ray.origin), basis.n) / den;
  if (t < 0 && !ray.bidirectional) return null;
  const offset = sub(add(ray.origin, mul(ray.direction, t)), plane.position);
  return { x: dot(offset, basis.u) / plane.scale, y: dot(offset, basis.v) / plane.scale };
}

function panCamera(camera, size, dx, dy) {
  const { right, down, scale } = cameraBasis(camera, size);
  return { ...camera, target: sub(camera.target, add(mul(right, dx / scale), mul(down, dy / scale))) };
}

function orbitPlanes(camera, dx, dy) {
  return { ...camera, yaw: ((camera.yaw + dx + 180) % 360 + 360) % 360 - 180, pitch: clamp(camera.pitch + dy, -89, 89) };
}

function planeCorners(plane) {
  const x = plane.width / 2, y = plane.height / 2;
  return [{ x: -x, y: -y }, { x, y: -y }, { x, y }, { x: -x, y }];
}

function pointInPlane(plane, point) {
  return Math.abs(point.x) <= plane.width / 2 && Math.abs(point.y) <= plane.height / 2;
}

function pickDrawingPlane(planes, screen, camera, size) {
  const ray = screenRay(screen, camera, size);
  let nearest = null;
  let best = Infinity;
  for (const plane of planes) {
    if (!plane.visible) continue;
    const point = pointOnPlane(ray, plane);
    if (!point || !pointInPlane(plane, point)) continue;
    const offset = sub(planeToWorld(plane, point), ray.origin);
    const depth = dot(offset, ray.direction);
    if (depth < best) {
      best = depth;
      nearest = plane;
    }
  }
  return nearest;
}

function fitDrawingCamera(camera, planes) {
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const plane of planes) {
    if (!plane.visible) continue;
    for (const point of planeCorners(plane).map((p) => planeToWorld(plane, p))) {
      for (const axis of AXES) {
        min[axis] = Math.min(min[axis], point[axis]);
        max[axis] = Math.max(max[axis], point[axis]);
      }
    }
  }
  if (!Number.isFinite(min.x)) return { ...DEFAULT_PLANE_VIEW, projection: camera.projection };
  const target = mul(add(min, max), 0.5);
  const extent = sub(max, min);
  const diameter = Math.max(32, Math.hypot(extent.x, extent.y, extent.z));
  return { ...camera, target, distance: Math.max(900, diameter * 1.8), zoom: 540 / diameter };
}

export {
  AXES, DEFAULT_PLANE_VIEW, WORLD_LIMIT, makeDrawingPlane, normalizeDrawingPlanes,
  planeBasis, planeToWorld, cameraBasis, projectPoint, screenRay, pointOnPlane, panCamera, orbitPlanes,
  planeCorners, pointInPlane, pickDrawingPlane, fitDrawingCamera
};
