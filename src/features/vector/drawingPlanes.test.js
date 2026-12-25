import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_PLANE_VIEW, fitDrawingCamera, makeDrawingPlane, normalizeDrawingPlanes, orbitPlanes, panCamera,
  pickDrawingPlane, planeCorners, planeMatrix, planeToWorld, pointOnPlane, projectPoint, screenRay
} from './drawingPlanes.js';
import { addFrame, compileVectorSvg, parseVectorContent, serializeVectorState, switchFrame } from './vectorState.js';

const size = { width: 1024, height: 720 };

test('screen rays recover the same plane-local point across projections and camera angles', () => {
  const plane = { ...makeDrawingPlane('p', 'Sketch', { x: 50, y: -20, z: 90 }, { x: 37, y: -22, z: 19 }), scale: 1.8 };
  const local = { x: 75, y: -30 };
  for (const projection of ['perspective', 'orthographic']) {
    for (const yaw of [-32, 45, 125]) {
      const camera = { ...DEFAULT_PLANE_VIEW, yaw, projection };
      const screen = projectPoint(planeToWorld(plane, local), camera, size);
      const back = pointOnPlane(screenRay(screen, camera, size), plane);
      assert.ok(Math.hypot(back.x - local.x, back.y - local.y) < 1e-8);
    }
  }
});

test('picking returns the closest visible, finite plane and rejects parallel rays', () => {
  const camera = { ...DEFAULT_PLANE_VIEW, yaw: 0, pitch: 0 };
  const back = makeDrawingPlane('back');
  const front = makeDrawingPlane('front', 'Front', { x: 0, y: 0, z: 80 });
  const center = { x: size.width / 2, y: size.height / 2 };
  assert.equal(pickDrawingPlane([back, front], center, camera, size), front);
  assert.equal(pickDrawingPlane([back, { ...front, visible: false }], center, camera, size), back);
  assert.equal(pickDrawingPlane([back], { x: 0, y: 0 }, camera, size), null);
  const edgeOn = makeDrawingPlane('edge', 'Edge', undefined, { x: 0, y: 90, z: 0 });
  assert.equal(pointOnPlane(screenRay(center, camera, size), edgeOn), null);
});

test('fit frames translated and rotated planes, and panning moves the camera target', () => {
  const plane = makeDrawingPlane('p', 'Sketch', { x: 500, y: 200, z: -500 }, { x: 20, y: 20, z: 0 });
  const camera = fitDrawingCamera(orbitPlanes(DEFAULT_PLANE_VIEW, 55, 12), [plane]);
  assert.deepEqual(camera.target, plane.position);
  for (const p of planeCorners(plane)) {
    const mapped = projectPoint(planeToWorld(plane, p), camera, size);
    assert.ok(mapped.x > 0 && mapped.x < size.width && mapped.y > 0 && mapped.y < size.height);
  }
  const shifted = projectPoint(plane.position, panCamera(camera, size, 40, 25), size);
  assert.ok(Math.hypot(shifted.x - size.width / 2 - 40, shifted.y - size.height / 2 - 25) < 1e-8);
});

test('orthographic hits reach planes in front of the nominal eye and pick the frontmost overlap', () => {
  const camera = { ...DEFAULT_PLANE_VIEW, yaw: 0, pitch: 0, projection: 'orthographic' };
  const back = makeDrawingPlane('back');
  const front = makeDrawingPlane('front', 'Front', { x: 0, y: 0, z: 1000 });
  const local = { x: 50, y: -20 };
  const screen = projectPoint(planeToWorld(front, local), camera, size);
  const hit = pointOnPlane(screenRay(screen, camera, size), front);
  assert.ok(Math.hypot(hit.x - local.x, hit.y - local.y) < 1e-8);
  assert.equal(pickDrawingPlane([back, front], screen, camera, size), front);

  const perspective = { ...camera, projection: 'perspective' };
  assert.equal(pointOnPlane(screenRay(screen, perspective, size), front), null);
  assert.equal(pickDrawingPlane([front, back], screen, perspective, size), back);
});

test('plane normalization turns old strokes into art and rejects malformed or duplicate entries', () => {
  const plane = {
    id: 'p', name: ' Sketch ', scale: -5, rotation: { x: 800 }, visible: false,
    strokes: [{ points: [{ x: 0, y: 0 }, null, { x: 3, y: 4 }], width: 99, color: '#abcdef' }, { points: [{ x: 1, y: 1 }] }]
  };
  const [normalized, ...rest] = normalizeDrawingPlanes([null, plane, { ...plane }]);
  assert.equal(rest.length, 0);
  assert.equal(normalized.name, 'Sketch');
  assert.equal(normalized.scale, 0.1);
  assert.equal(normalized.rotation.x, 360);
  assert.equal(normalized.visible, false);
  assert.equal('strokes' in normalized, false);
  assert.deepEqual(normalized.art.vertices.map(({ x, y }) => [x, y]), [[0, 0], [3, 4]]);
  assert.deepEqual(normalized.art.edges.map((e) => e.style), [{ color: '#abcdef', thickness: 40 }]);
});

test('3D scene and perspective data round-trip outside the 2D frames and do not affect SVG output', () => {
  const original = parseVectorContent('{"vertices":[{"id":"a","x":5,"y":6}]}');
  const legacy = JSON.parse(serializeVectorState(original));
  assert.equal('perspective' in legacy, false);
  assert.equal('drawingPlanes' in legacy, false);
  const drawingPlanes = [makeDrawingPlane('1')];
  drawingPlanes[0].art = { vertices: [{ id: 'v', x: 1, y: 2 }] };
  const perspective = { enabled: true, mode: 3, xs: [5, 15], horizon: 10, third: { x: 1, y: -20 }, opacity: 0.5, density: 9, snap: false };
  const state = { ...original, drawingPlanes, perspective };
  assert.equal(compileVectorSvg(state), compileVectorSvg(original));
  const json = serializeVectorState(addFrame(state, false));
  assert.equal(JSON.parse(json).frames[0].drawingPlanes, undefined);
  assert.equal(JSON.parse(json).frames[0].perspective, undefined);
  const frame = switchFrame(parseVectorContent(json), 1);
  assert.deepEqual(frame.drawingPlanes, drawingPlanes);
  assert.deepEqual(frame.perspective, perspective);
});

test('the plane transform puts art where the plane projects', () => {
  const plane = { ...makeDrawingPlane('p', 'Sketch', { x: 50, y: -20, z: 90 }, { x: 37, y: -22, z: 19 }), scale: 1.8 };
  for (const projection of ['perspective', 'orthographic']) {
    const camera = { ...DEFAULT_PLANE_VIEW, projection };
    const m = planeMatrix(plane, camera, size, 2).slice(9, -1).split(',').map(Number);
    for (const local of [{ x: -220, y: -160 }, { x: 75, y: -30 }, { x: 220, y: 160 }]) {
      const a = (local.x + 220) * 2, b = (local.y + 160) * 2;
      const w = m[3] * a + m[7] * b + m[15];
      const want = projectPoint(planeToWorld(plane, local), camera, size);
      assert.ok(Math.hypot((m[0] * a + m[4] * b + m[12]) / w - want.x, (m[1] * a + m[5] * b + m[13]) / w - want.y) < 1e-6);
    }
  }
});
