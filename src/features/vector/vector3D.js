import { resolveBoundaryPolygon } from './vectorTopology.js';
import { activeFrameIndex, frameCount, frameDrawing, loopsToPathData } from './vectorState.js';

const CAMERA_PRESETS = {
  angle: { yaw: -35, pitch: 25 },
  front: { yaw: 0, pitch: 0 },
  side: { yaw: -90, pitch: 0 }
};

const DEFAULT_CAMERA = { ...CAMERA_PRESETS.angle, projection: 'perspective', zoom: 1, x: 0, y: 0 };
const RADIANS = Math.PI / 180;

function orbitCamera(camera, dx, dy) {
  const yaw = ((camera.yaw + dx + 180) % 360 + 360) % 360 - 180;
  return { ...camera, yaw, pitch: Math.max(-85, Math.min(85, camera.pitch + dy)) };
}

function shadeColor(color, light) {
  const match = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(color);
  if (!match) return color;
  const rgb = match[1].match(/../g).map((channel) => Math.round(parseInt(channel, 16) * light).toString(16).padStart(2, '0'));
  return `#${rgb.join('')}${match[2] || ''}`;
}

function hasInk(color) {
  return color && color !== 'none' && color !== 'transparent' && !/^#[0-9a-f]{6}00$/i.test(color);
}

function signedArea(loop) {
  return loop.reduce((sum, a, i) => {
    const b = loop[(i + 1) % loop.length];
    return sum + a.x * b.y - b.x * a.y;
  }, 0);
}

function buildVectorFrame(doc) {
  const vertices = new Map(doc.vertices.map((v) => [v.id, v]));
  const layers = new Map(doc.layers.filter((l) => l.visible).map((l) => [l.id, { ...l, profiles: [], strokes: [] }]));
  const validPoint = (p) => Number.isFinite(p?.x) && Number.isFinite(p?.y);
  const addProfile = (layer, loops, fill, style) => {
    if (!loops[0] || loops[0].length < 3 || !loops[0].every(validPoint)) return;
    layer.profiles.push({ loops: loops.filter((loop) => loop.length >= 3 && loop.every(validPoint)), fill, style });
  };
  for (const f of doc.fills) {
    const layer = layers.get(f.layerId);
    if (!layer || !hasInk(f.color)) continue;
    const region = resolveBoundaryPolygon(doc.vertices, doc.edges, f.boundary);
    if (region) addProfile(layer, [region.outer, ...region.holes], f.color);
  }
  for (const c of doc.circles) {
    const layer = layers.get(c.layerId);
    if (!layer || (!hasInk(c.fill) && !(c.style.thickness > 0 && hasInk(c.style.color)))) continue;
    const loop = Array.from({ length: 64 }, (_, i) => {
      const angle = i * Math.PI / 32;
      return { x: c.cx + c.r * Math.cos(angle), y: c.cy + c.r * Math.sin(angle) };
    });
    addProfile(layer, [loop], c.fill, c.style);
  }
  for (const e of doc.edges) {
    const layer = layers.get(e.layerId);
    const a = vertices.get(e.v1);
    const b = vertices.get(e.v2);
    if (layer && e.style.thickness > 0 && hasInk(e.style.color) && validPoint(a) && validPoint(b)) {
      layer.strokes.push({ points: [a, b], style: e.style });
    }
  }
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  let hasDepth = false;
  const geometry = [...layers.values()].filter((l) => l.profiles.length || l.strokes.length);
  for (const layer of geometry) {
    const base = layer.elevation || 0;
    const depth = layer.depth || 0;
    const top = base + depth;
    for (const { points, extent } of [
      ...layer.profiles.map((p) => ({ points: p.loops.flat(), extent: (p.style?.thickness || 0) / 2 })),
      ...layer.strokes.map((s) => ({ points: s.points, extent: s.style.thickness / 2 }))
    ]) {
      for (const { x, y } of points) {
        min.x = Math.min(min.x, x - extent);
        min.y = Math.min(min.y, y - extent);
        max.x = Math.max(max.x, x + extent);
        max.y = Math.max(max.y, y + extent);
      }
    }
    const solid = layer.profiles.some((p) => hasInk(p.fill));
    min.z = Math.min(min.z, solid ? base : top);
    max.z = Math.max(max.z, top);
    hasDepth ||= solid && depth > 0;
  }
  return { layers: geometry, min, max, hasDepth };
}

function buildVectorScene(doc) {
  const { layers, min, max, hasDepth } = buildVectorFrame(doc);
  if (!layers.length) return { layers, hasDepth };
  for (let i = 0; i < frameCount(doc); i++) {
    if (i === activeFrameIndex(doc)) continue;
    const frame = buildVectorFrame({ ...frameDrawing(doc, i), layers: doc.layers });
    for (const axis of ['x', 'y', 'z']) {
      min[axis] = Math.min(min[axis], frame.min[axis]);
      max[axis] = Math.max(max[axis], frame.max[axis]);
    }
  }
  const center = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 };
  const radius = Math.max(1, Math.hypot(max.x - min.x, max.y - min.y, max.z - min.z) / 2);
  return { layers, center, radius, hasDepth };
}

function projectVectorScene(scene, camera, shaded = true) {
  if (!scene.layers.length) return [];
  const { center, radius } = scene;
  const cy = Math.cos(camera.yaw * RADIANS), sy = Math.sin(camera.yaw * RADIANS);
  const cp = Math.cos(camera.pitch * RADIANS), sp = Math.sin(camera.pitch * RADIANS);
  const direction = { x: -sy * cp, y: sp, z: cy * cp };
  const perspective = camera.projection === 'perspective';
  const distance = 3;
  const scale = 410 * camera.zoom;
  const project = (p, z) => {
    const x = (p.x - center.x) / radius;
    const y = (p.y - center.y) / radius;
    const nz = (z - center.z) / radius;
    const q = -sy * x + cy * nz;
    const depth = sp * y + cp * q;
    const factor = perspective ? distance / (distance - depth) : 1;
    return { x: (cy * x + sy * nz) * scale * factor, y: (cp * y - sp * q) * scale * factor, depth, factor };
  };
  const facing = (p, z, nx, ny, nz) => {
    const dx = direction.x * distance - (perspective ? (p.x - center.x) / radius : 0);
    const dy = direction.y * distance - (perspective ? (p.y - center.y) / radius : 0);
    const dz = direction.z * distance - (perspective ? (z - center.z) / radius : 0);
    return nx * dx + ny * dy + nz * dz > 1e-8;
  };
  const avg = (points, key) => points.reduce((sum, p) => sum + p[key], 0) / points.length;
  const path = (loops, fill, style, closed = true) => {
    const points = loops.flat();
    const rounded = loops.map((loop) => loop.map(({ x, y }) => ({ x: +x.toFixed(3), y: +y.toFixed(3) })));
    const [a, b] = rounded[0];
    const d = closed ? loopsToPathData(rounded) : `M ${a.x} ${a.y} L ${b.x} ${b.y}`;
    const strokeWidth = style?.thickness ? style.thickness * scale / radius * avg(points, 'factor') : 0;
    return { d, fill: fill || 'none', stroke: style?.color || 'none', strokeWidth, depth: avg(points, 'depth') };
  };
  return scene.layers.map((layer) => {
    const base = layer.elevation || 0;
    const top = base + (layer.depth || 0);
    const front = facing(center, top, 0, 0, 1);
    const capVisible = front || facing(center, base, 0, 0, -1);
    const hasSolid = top > base && layer.profiles.some((p) => hasInk(p.fill));
    const walls = [];
    const caps = [];
    for (const { loops, fill, style } of layer.profiles) {
      const solid = hasInk(fill) && top > base;
      if (solid) {
        for (const [index, loop] of loops.entries()) {
          const side = (signedArea(loop) >= 0 ? 1 : -1) * (index === 0 ? 1 : -1);
          for (const [i, a] of loop.entries()) {
            const b = loop[(i + 1) % loop.length];
            const nx = side * (b.y - a.y), ny = side * (a.x - b.x);
            const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
            if (!facing(mid, base, nx, ny, 0)) continue;
            const light = 0.66 + 0.26 * (-0.6 * nx - 0.8 * ny) / Math.hypot(nx, ny);
            const color = shaded ? shadeColor(fill, light) : fill;
            const wall = path([[project(a, base), project(b, base), project(b, top), project(a, top)]], color);
            if (/^#[0-9a-f]{6}(ff)?$/i.test(color)) {
              wall.stroke = color;
              wall.strokeWidth = 0.9;
            }
            walls.push(wall);
          }
        }
      }
      if (!solid || capVisible) {
        const z = solid && !front ? base : top;
        caps.push(path(loops.map((loop) => loop.map((p) => project(p, z))), solid && shaded && !front ? shadeColor(fill, 0.82) : fill, style));
      }
    }
    const z = hasSolid && capVisible && !front ? base : top;
    for (const { points, style } of layer.strokes) {
      caps.push(path([points.map((p) => project(p, z))], 'none', style, false));
    }
    const faces = [...walls.sort((a, b) => a.depth - b.depth), ...caps];
    const depthReference = caps.length ? caps : faces;
    return { id: layer.id, faces, depth: depthReference.length ? avg(depthReference, 'depth') : 0 };
  }).sort((a, b) => a.depth - b.depth);
}

export { CAMERA_PRESETS, DEFAULT_CAMERA, buildVectorScene, orbitCamera, projectVectorScene };
