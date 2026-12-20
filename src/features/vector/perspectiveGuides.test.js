import assert from 'node:assert/strict';
import test from 'node:test';
import { movePerspectiveHandle, normalizePerspective, snapPerspective, snapPerspectiveStroke, vanishingPoints } from './perspectiveGuides.js';
import { snapCandidate } from './vectorTopology.js';

const guide = normalizePerspective({ enabled: true, mode: 3, xs: [0, 200], horizon: 0, third: { x: 100, y: -100 } });
const assertNear = (point, x, y) => assert.ok(Math.hypot(point.x - x, point.y - y) < 1e-8);

test('perspective modes expose the expected points and keep the two horizontal points attached to the horizon', () => {
  for (const mode of [1, 2, 3]) assert.equal(vanishingPoints({ ...guide, mode }).length, mode);
  const moved = movePerspectiveHandle(movePerspectiveHandle(guide, 'horizon', { y: 25 }), 0, { x: -20 });
  assert.deepEqual(vanishingPoints(moved), [{ x: -20, y: 25 }, { x: 200, y: 25 }, { x: 100, y: -100 }]);
  const thirdMoved = movePerspectiveHandle(moved, 2, { x: 25, y: 30 });
  assert.deepEqual(vanishingPoints(thirdMoved)[2], { x: 25, y: 30 });
  assert.equal(guide.horizon, 0);
});

test('perspective snap projects onto the nearest vanishing line or a parallel axis for lower-point modes', () => {
  const start = { x: 100, y: 100 };
  assertNear(snapPerspective(start, { x: 40, y: 44 }, guide, 8), 42, 42);
  assert.deepEqual(snapPerspective(start, { x: 102, y: -35 }, guide, 8), { x: 100, y: -35 });
  assert.deepEqual(snapPerspective(start, { x: 170, y: 102 }, { ...guide, mode: 1 }, 8), { x: 170, y: 100 });
  assert.equal(snapPerspective(start, { x: 170, y: 102 }, guide, 8), null);
  assert.equal(snapPerspective(start, { x: 40, y: 44 }, { ...guide, snap: false }, 8), null);
  assert.equal(snapPerspective(start, { x: 40, y: 44 }, { ...guide, enabled: false }, 8), null);
});

test('only straight freehand strokes close to the perspective segment are snapped', () => {
  const start = { x: 100, y: 100 }, end = { x: 40, y: 44 };
  const snapped = snapPerspectiveStroke([start, { x: 69, y: 71 }, end], start, guide, 8);
  assert.equal(snapped.length, 2);
  assert.equal(snapped[0], start);
  assertNear(snapped[1], 42, 42);
  assert.equal(snapPerspectiveStroke([start, { x: 55, y: 80 }, end], start, guide, 8), null);
  assert.equal(snapPerspectiveStroke([start, { x: 5, y: 5 }, end], start, guide, 8), null);
});

test('a snapped freehand endpoint can join the interior of an edge incident to its start', () => {
  const start = { id: 'a', x: 0, y: 0 };
  const vertices = [start, { id: 'b', x: 100, y: 0 }];
  const edges = [{ id: 'edge', v1: 'a', v2: 'b' }];
  const onePoint = normalizePerspective({ enabled: true, mode: 1, xs: [0], horizon: 100 });
  const [, end] = snapPerspectiveStroke([start, { x: 45, y: 5 }], start, onePoint, 10);
  const opts = { vertexPx: 14, edgePx: 10, axisPx: -1, excludeVertexId: start.id };
  assert.equal(snapCandidate(vertices, edges, end, opts).snappedEdgeId, undefined);
  const withIncidentEdge = { ...opts, allowIncidentEdgeSnap: true };
  const joined = snapCandidate(vertices, edges, end, withIncidentEdge);
  assert.equal(joined.snappedEdgeId, 'edge');
  assert.equal(joined.snappedEdgeT, 0.45);
  const collapsed = snapCandidate(vertices, edges, { x: -2, y: 0 }, withIncidentEdge);
  assert.equal(collapsed.snappedEdgeId, undefined);
  assert.equal(collapsed.snappedVertexId, undefined);
});
