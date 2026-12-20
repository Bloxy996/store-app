import assert from 'node:assert/strict';
import test from 'node:test';
import { CAMERA_PRESETS, DEFAULT_CAMERA, buildVectorScene, orbitCamera, projectVectorScene, resolveLayer3DDraft } from './vector3D.js';
import { addFrame, compileVectorSvg, parseVectorContent, serializeVectorState, setLayer3D, switchFrame } from './vectorState.js';

const boundary = (ids) => ids.map((id) => ({ id, type: 'vertex' }));
const profile = () => parseVectorContent(JSON.stringify({
  layers: [{ id: 'plate', name: 'Plate' }, { id: 'hidden', visible: false }],
  vertices: [
    [0, 0], [100, 0], [100, 100], [0, 100], [30, 30], [70, 30], [70, 70], [30, 70]
  ].map(([x, y], id) => ({ id: `v${id}`, x, y })),
  fills: [{ id: 'ring', color: '#ffa060', boundary: {
    outer: boundary(['v0', 'v1', 'v2', 'v3']), holes: [boundary(['v4', 'v5', 'v6', 'v7'])]
  }}],
  circles: [{ id: 'hidden-circle', layerId: 'hidden', cx: 3000, cy: 3000, r: 1500, fill: '#ffffff' }],
  edges: [{ id: 'guide', v1: 'v0', v2: 'v7', style: { thickness: 0 } }]
}));

test('legacy vectors stay flat; layer dimensions round-trip across frames without changing 2D output', () => {
  const before = profile();
  assert.equal(Object.hasOwn(before.layers[0], 'depth'), false);
  const edited = setLayer3D(before, 'plate', 72, -40);
  assert.equal(compileVectorSvg(edited), compileVectorSvg(before));
  assert.equal(setLayer3D(edited, 'plate', 72, -40), edited);
  assert.equal(setLayer3D(before, 'missing', 30, 0), before);
  assert.deepEqual(setLayer3D(edited, 'plate', 0, 0).layers, before.layers);
  const animated = addFrame(edited, true);
  const reopened = parseVectorContent(serializeVectorState(animated));
  assert.equal(reopened.layers[0].depth, 72);
  assert.equal(switchFrame(reopened, 1).layers[0].elevation, -40);
});

test('3D dimensions normalize invalid and out-of-range values', () => {
  const doc = parseVectorContent('{"layers":[{"id":"layer-1","depth":50000,"elevation":-4500}]}');
  assert.equal(doc.layers[0].depth, 2000);
  assert.equal(doc.layers[0].elevation, -2000);
  const normalized = setLayer3D(doc, 'layer-1', -2, 'not numeric');
  assert.equal(normalized.layers[0].depth, undefined);
  assert.equal(normalized.layers[0].elevation, undefined);
});

test('extrudes the current fill with its hole, shaded walls, and no hidden layers or 0px guides', () => {
  const doc = profile();
  const flat = buildVectorScene(doc);
  const scene = buildVectorScene(setLayer3D(doc, 'plate', 45, 12));
  assert.equal(flat.hasDepth, false);
  assert.equal(scene.hasDepth, true);
  assert.deepEqual(scene.center, { x: 50, y: 50, z: 34.5 });
  assert.deepEqual(scene.layers.map((l) => l.id), ['plate']);
  const flatFaces = projectVectorScene(flat, DEFAULT_CAMERA)[0].faces;
  assert.equal(flatFaces.length, 1);
  const [layer] = projectVectorScene(scene, DEFAULT_CAMERA);
  assert.ok(layer.faces.length > 3);
  assert.equal(layer.faces.at(-1).d.match(/Z/g).length, 2);
  assert.ok(layer.faces.slice(0, -1).every((face) => face.fill !== '#ffa060'));
  assert.ok(projectVectorScene(scene, DEFAULT_CAMERA, false)[0].faces.every((face) => face.fill === '#ffa060'));
});

test('projection, orbit, and view from the back produce distinct finite paths', () => {
  const scene = buildVectorScene(setLayer3D(profile(), 'plate', 90, 0));
  const paths = (camera) => projectVectorScene(scene, camera)[0].faces.map((face) => face.d);
  assert.notDeepEqual(paths(DEFAULT_CAMERA), paths({ ...DEFAULT_CAMERA, projection: 'orthographic' }));
  assert.notDeepEqual(paths(DEFAULT_CAMERA), paths(orbitCamera(DEFAULT_CAMERA, 50, -20)));
  const front = { ...DEFAULT_CAMERA, ...CAMERA_PRESETS.front, projection: 'orthographic' };
  const back = orbitCamera(front, 180, 0);
  assert.equal(projectVectorScene(scene, back)[0].faces.at(-1).fill, '#d1834f');
  assert.ok(paths(back).every((d) => !/NaN|Infinity/.test(d)));
  assert.equal(orbitCamera(front, 0, 100).pitch, 85);
});

test('circle fills produce walls while an unfilled outline remains a flat stroke', () => {
  const doc = parseVectorContent(JSON.stringify({
    layers: [{ id: 'layer-1', depth: 32 }],
    circles: [
      { id: 'solid', cx: 0, cy: 0, r: 25, fill: '#bbccee' },
      { id: 'outline', cx: 100, cy: 0, r: 25, fill: 'none' }
    ]
  }));
  const [layer] = projectVectorScene(buildVectorScene(doc), DEFAULT_CAMERA);
  assert.ok(layer.faces.length > 2);
  assert.equal(layer.faces.filter((face) => face.fill === 'none').length, 1);
});

test('a raised cap sorts in front of a lower layer even when most of its walls sit below it', () => {
  const doc = parseVectorContent(JSON.stringify({
    layers: [{ id: 'lower', elevation: 195 }, { id: 'tall', depth: 200 }],
    circles: [
      { id: 'lower-circle', layerId: 'lower', cx: 0, cy: 0, r: 20, fill: '#ffaa00' },
      { id: 'tall-circle', layerId: 'tall', cx: 0, cy: 0, r: 20, fill: '#00aaff' }
    ]
  }));
  const layers = projectVectorScene(buildVectorScene(doc), { ...DEFAULT_CAMERA, ...CAMERA_PRESETS.front });
  assert.deepEqual(layers.map((layer) => layer.id), ['lower', 'tall']);
});

test('changing frames preserves the camera framing and shows a whole drawing translate', () => {
  const doc = parseVectorContent(JSON.stringify({
    circles: [{ id: 'dot', cx: 0, cy: 0, r: 10, fill: '#ffaa00' }],
    frames: [{ circles: [{ id: 'dot', cx: 200, cy: 0, r: 10, fill: '#ffaa00' }] }, {}]
  }));
  const first = buildVectorScene(doc);
  const second = buildVectorScene(switchFrame(doc, 1));
  assert.equal(first.center.x, 100);
  assert.deepEqual(second.center, first.center);
  assert.equal(second.radius, first.radius);
  const camera = { ...DEFAULT_CAMERA, ...CAMERA_PRESETS.front, projection: 'orthographic' };
  const firstX = (scene) => Number(projectVectorScene(scene, camera)[0].faces[0].d.split(' ')[1]);
  assert.ok(firstX(first) < 0);
  assert.ok(firstX(second) > 0);
  assert.deepEqual(projectVectorScene(buildVectorScene(switchFrame(doc, 2)), camera), []);
});

test('an edge and unfilled circle sharing a point stay joined on both sides of a solid layer', () => {
  const doc = parseVectorContent(JSON.stringify({
    layers: [{ id: 'layer-1', depth: 70 }],
    circles: [
      { id: 'solid', cx: -100, cy: 0, r: 20, fill: '#00aaff' },
      { id: 'outline', cx: 0, cy: 0, r: 20, style: { color: '#ffffff' } }
    ],
    vertices: [{ id: 'start', x: 20, y: 0 }, { id: 'end', x: 40, y: 0 }],
    edges: [{ id: 'edge', v1: 'start', v2: 'end', style: { color: '#ff0066' } }]
  }));
  const scene = buildVectorScene(doc);
  for (const yaw of [-30, 150]) {
    const [{ faces }] = projectVectorScene(scene, { ...DEFAULT_CAMERA, yaw, projection: 'orthographic' });
    const start = (color) => faces.find((face) => face.stroke === color).d.split(' ').slice(1, 3);
    assert.deepEqual(start('#ffffff'), start('#ff0066'));
  }
});

test('animation bounds include raw fill crossings without framing hidden art or long guide endpoints', () => {
  const doc = parseVectorContent(JSON.stringify({
    layers: [{ id: 'visible' }, { id: 'hidden', visible: false }],
    circles: [{ id: 'dot', cx: 0, cy: 0, r: 10, fill: '#ffaa00', style: { thickness: 0 } }],
    frames: [{
      vertices: [
        ['a', -1000, 0], ['b', 1000, 0], ['c', 70, -20], ['d', 70, 20], ['p', 75, 5], ['q', 80, 10]
      ].map(([id, x, y]) => ({ id, x, y })),
      edges: [
        { id: 'horizontal', v1: 'a', v2: 'b', style: { thickness: 0 } },
        { id: 'vertical', v1: 'c', v2: 'd', style: { thickness: 0 } }
      ],
      fills: [{ id: 'triangle', color: '#ffaa00', boundary: [{ type: 'crossing', edgeA: 'horizontal', edgeB: 'vertical' }, ...boundary(['p', 'q'])] }],
      circles: [{ id: 'hidden-dot', layerId: 'hidden', cx: 3000, cy: 3000, r: 500, fill: '#ffffff' }]
    }]
  }));
  const first = buildVectorScene(doc);
  const second = buildVectorScene(switchFrame(doc, 1));
  assert.equal(first.center.x, 35);
  assert.deepEqual(second.center, first.center);
  assert.equal(second.radius, first.radius);
});

test('invalid layer dimensions preview their saved values and cannot be applied', () => {
  const layer = { depth: 85, elevation: 20 };
  for (const depth of ['', ' ', '-1', '2001', 'no', '0x10', '1.5']) {
    assert.deepEqual(resolveLayer3DDraft(layer, { depth, elevation: '-12' }), { depth: 85, elevation: -12, valid: false });
  }
  for (const elevation of ['', 'no', '-2001', '2001', '32.5']) {
    assert.deepEqual(resolveLayer3DDraft(layer, { depth: '90', elevation }), { depth: 90, elevation: 20, valid: false });
  }
  assert.deepEqual(resolveLayer3DDraft(layer, { depth: '1e2', elevation: '-2000' }), { depth: 100, elevation: -2000, valid: true });
});
