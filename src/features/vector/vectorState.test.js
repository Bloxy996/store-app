import assert from 'node:assert/strict';
import test from 'node:test';
import { addEdge, addFillAt, parseVectorContent, serializeVectorState, subdivideEdge } from './vectorState.js';
import { resolveBoundaryPolygon, snapCandidate } from './vectorTopology.js';

test('ordinary freehand retracing can invalidate a crossing-based fill when it splits an edge', () => {
  const vertices = [['a', 0, 0], ['b', 200, 0], ['c', 200, 200], ['d', 0, 200], ['e', -40, 100], ['f', 240, 100]]
    .map(([id, x, y]) => ({ id, x, y }));
  const edges = [['top', 'a', 'b'], ['right', 'b', 'c'], ['bottom', 'c', 'd'], ['left', 'd', 'a'], ['cross', 'e', 'f']]
    .map(([id, v1, v2]) => ({ id, v1, v2 }));
  const initial = parseVectorContent(JSON.stringify({ vertices, edges }));
  const { state: doc, ok } = addFillAt(initial, { x: 100, y: 50 }, '#ff0000', 'layer-1');
  assert.equal(ok, true);
  const { boundary } = doc.fills[0];
  assert.ok(boundary.outer.some((part) => part.type === 'crossing' && part.edgeA === 'left' && part.edgeB === 'cross'));
  assert.ok(resolveBoundaryPolygon(doc.vertices, doc.edges, boundary));
  assert.equal(parseVectorContent(serializeVectorState(doc)).fills.length, 1);

  const snap = snapCandidate(doc.vertices, doc.edges, { x: 0, y: 45 }, { vertexPx: 14, edgePx: 10, axisPx: 7 });
  assert.equal(snap.snappedEdgeId, 'left');
  const split = subdivideEdge(doc, snap.snappedEdgeId, snap.point);
  assert.equal(addEdge(split, 'a', split._newVertexId).ok, false);
  assert.equal(resolveBoundaryPolygon(split.vertices, split.edges, boundary), null);
  assert.equal(parseVectorContent(serializeVectorState(split)).fills.length, 0);
});
