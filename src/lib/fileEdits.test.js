import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';
import { CANVAS_COLORS } from '../features/canvas/canvasState.js';
import { songText } from '../features/chat/chatMedia.js';
import { addText, makeDefaultVectorState, parseVectorContent, resolveTextQuad, serializeVectorState } from '../features/vector/vectorState.js';

const vite = await createServer({ configFile: false, optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, ws: false }, appType: 'custom' });
after(() => vite.close());
const { editFile, editRow, emptyFile, isFileEdit } = await vite.ssrLoadModule('/src/lib/fileEdits.js');
const { fileText } = await vite.ssrLoadModule('/src/lib/fileText.js');

const edit = (kind, content, type, fields = {}, context) => editFile(kind, content, { type, ...fields }, context).content;
const read = (kind, content) => fileText(kind, content, (id) => id, { ids: true });

test('database attachment cells resolve names, can be cleared, and reject unresolved files', () => {
  let db = emptyFile('database', 'Assets');
  db = edit('database', db, 'column', { name: 'Images', kind: 'image' });
  const context = { resolveFile: (ref) => ref === 'vault/cover.png' ? { id: 'cover', name: 'cover.png' } : null };
  db = edit('database', db, 'row', { body: 'Name: Draft\nImages: vault/cover.png, vault/cover.png' }, context);
  const { columns, rows: [row] } = JSON.parse(db);
  const key = columns[1].id;
  assert.deepEqual(row.values[key], [{ id: 'cover', name: 'cover.png' }, { id: 'cover', name: 'cover.png' }]);
  assert.match(read('database', db), /Images: cover\.png, cover\.png/);
  assert.throws(() => edit('database', db, 'row', { id: row.id, body: 'Images: missing' }, context), /not found/);
  assert.throws(() => edit('database', db, 'row', { body: 'Images: missing' }), /no vault file lookup/);
  db = edit('database', db, 'row', { id: row.id, body: 'Images:' });
  assert.deepEqual(JSON.parse(db).rows[0].values[key], []);
});

test('database views use editor settings, show the active view, and cannot delete the last', () => {
  let db = emptyFile('database', 'Tasks');
  assert.throws(() => edit('database', db, 'delete-view', { name: 'Table' }), /at least one/);
  db = edit('database', db, 'column', { name: 'Status', kind: 'select' });
  db = edit('database', db, 'column', { name: 'Cost', kind: 'number_float' });
  assert.throws(() => edit('database', db, 'view', { name: 'Costs', kind: 'chart', groupBy: 'Cost' }), /select column/);
  db = edit('database', db, 'view', { name: 'Costs', kind: 'chart', groupBy: 'Status', value: 'Cost', aggregate: 'sum', chart: 'pie' });
  const { columns: [, status, cost], views: [table, chart], activeViewId } = JSON.parse(db);
  assert.equal(activeViewId, chart.id);
  assert.deepEqual(chart, { id: chart.id, name: 'Costs', type: 'chart', groupByColumnId: status.id, valueColumnId: cost.id, aggregateFn: 'sum', chartStyle: 'pie' });
  assert.match(read('database', db), /Costs \(chart, active\) groupBy=Status, value=Cost, aggregate=sum, chart=pie/);
  db = edit('database', db, 'view', { name: chart.id, to: 'Values', active: 'no', value: 'none' });
  assert.deepEqual(JSON.parse(db).views[1], { ...chart, name: 'Values', valueColumnId: null });
  assert.equal(JSON.parse(db).activeViewId, table.id);
  db = edit('database', db, 'delete-view', { name: 'Values' });
  assert.equal(JSON.parse(db).views.length, 1);
});

test('board link and file cards retain their kind while geometry, color and contents change', () => {
  let board = emptyFile('canvas');
  const context = { resolveFile: () => ({ id: 'file-id', name: 'Sketch.md' }) };
  assert.equal(read('canvas', board), '');
  board = edit('canvas', board, 'card', { file: 'Sketch.md', x: -5, y: 20, width: 240, height: 90, color: 'blue' }, context);
  const [file] = JSON.parse(board).nodes;
  assert.deepEqual(file, { id: file.id, type: 'file', file: 'file-id', x: -5, y: 20, width: 240, height: 90, color: CANVAS_COLORS[4] });
  board = edit('canvas', board, 'card', { url: 'https://example.com/', after: file.id });
  const link = JSON.parse(board).nodes[1];
  assert.match(read('canvas', board), /\(file\): -5,20 240x90 color=#4fb0c6/);
  board = edit('canvas', board, 'card', { id: file.id, y: 0, color: 'none' });
  board = edit('canvas', board, 'card', { id: link.id, url: 'http://example.org/', height: 100 });
  assert.deepEqual(JSON.parse(board).nodes.map((n) => [n.type, n.color, n.url, n.y, n.height]), [['file', undefined, undefined, 0, 90], ['link', undefined, 'http://example.org/', link.y, 100]]);
  assert.throws(() => edit('canvas', board, 'card', { url: 'https://' }), /valid http/);
  assert.throws(() => edit('canvas', board, 'card', { id: file.id, body: 'Wrong kind' }), /cannot be set/);
  assert.throws(() => edit('canvas', board, 'card'), /needs text/);
});

test('deleting a timeline track deletes its events and cleans surviving links', () => {
  const doc = JSON.stringify({
    tracks: [{ id: 'a', name: 'Main' }, { id: 'b', name: 'Branch', from: 'e1' }],
    events: [{ id: 'e1', title: 'First', track: 'a' }, { id: 'e2', title: 'Second', track: 'b', after: ['e1'] }]
  });
  const changed = edit('timeline', doc, 'delete-track', { name: 'Main' });
  const { tracks, events } = JSON.parse(changed);
  assert.deepEqual(tracks, [{ id: 'b', name: 'Branch', from: '' }]);
  assert.equal(events[0].id, 'e2');
  assert.deepEqual(events[0].after, []);
  assert.throws(() => edit('timeline', changed, 'delete-track', { name: 'b' }), /at least one/);
  assert.throws(() => edit('timeline', doc, 'delete-track', { name: 'missing' }), /no track/);
});

test('vector shapes serialize as editor geometry and remain editable by exposed ids', () => {
  let doc = emptyFile('vector', 'Sketch');
  assert.match(read('vector', doc), /Canvas: 1600 x 1000.*"Sketch"/);
  doc = edit('vector', doc, 'vec-canvas', { width: 500, height: 300, background: '#fff' });
  doc = edit('vector', doc, 'vec-shape', { kind: 'polygon', points: '0,0;20,0;5,20', thickness: 0, fill: '#789' });
  doc = edit('vector', doc, 'vec-shape', { kind: 'circle', x: 50, y: 60, r: 7 });
  doc = edit('vector', doc, 'vec-shape', { kind: 'text', x: 5, y: 10, width: 120, height: 40, fontSize: 16, body: 'Caption' });
  const { vertices, edges, fills, circles: [circle], texts: [caption] } = JSON.parse(doc);
  assert.equal(edges.length, 3);
  assert.equal(edges[0].style.thickness, 0);
  assert.equal(fills.length, 1);
  assert.match(read('vector', doc), /Text .*: 5,10 120x40 "Caption" #fff(?:fff)? 16/);
  doc = edit('vector', doc, 'vec-shape', { id: circle.id, x: 100, fill: '#123' });
  doc = edit('vector', doc, 'vec-shape', { id: caption.id, body: '' });
  doc = edit('vector', doc, 'vec-delete', { id: vertices[0].id });
  const changed = JSON.parse(doc);
  assert.deepEqual([changed.circles[0].cx, changed.circles[0].fill, changed.texts[0].content], [100, '#123', '']);
  assert.equal(changed.edges.length, 1);
  assert.equal(changed.fills.length, 0);
  assert.throws(() => edit('vector', doc, 'vec-delete', { id: 'gone' }), /no vector element/);
  assert.throws(() => edit('vector', doc, 'vec-shape', { kind: 'line', points: '0,0;0,0' }), /distinct points/);
  assert.throws(() => edit('vector', doc, 'vec-canvas', { background: '" invalid' }), /hex color/);
});

test('vector text resizes along the edges of a box rotated 90 degrees', () => {
  const corners = [{ x: 100, y: 20 }, { x: 100, y: 100 }, { x: 60, y: 100 }, { x: 60, y: 20 }];
  const doc = addText(makeDefaultVectorState(), corners, 'Rotated');
  const [text] = doc.texts;
  const resize = (content, fields) => parseVectorContent(edit('vector', content, 'vec-shape', { id: text.id, ...fields }));
  const wider = resize(serializeVectorState(doc), { width: 120 });
  assert.deepEqual(resolveTextQuad(wider.vertices, text), [{ x: 100, y: 20 }, { x: 100, y: 140 }, { x: 60, y: 140 }, { x: 60, y: 20 }]);
  const movedAndTaller = resize(serializeVectorState(wider), { x: 110, height: 60 });
  assert.deepEqual(resolveTextQuad(movedAndTaller.vertices, text), [{ x: 110, y: 20 }, { x: 110, y: 140 }, { x: 50, y: 140 }, { x: 50, y: 20 }]);
});

test('editing a shared clip preserves its snapshot and automation unless its source is replaced', () => {
  const pattern = { id: 'local', name: 'Local', instrument: 'drums', bars: 1, notes: [{ step: 0, len: 1, pitch: 'kick', vel: 0.8 }] };
  const snapshot = { ...pattern, id: 'shared', name: 'Shared beat' };
  const automation = { speed: [{ t: 0, v: 2 }] };
  const doc = JSON.stringify({ patterns: [pattern], clips: [{ id: 'c', segmentId: 'shared', snapshot, automation }] });
  const moved = edit('song', doc, 'clip', { id: 'c', bar: 2 });
  const [clip] = JSON.parse(moved).clips;
  assert.equal(clip.bar, 1);
  assert.equal(clip.segmentId, 'shared');
  assert.deepEqual(clip.snapshot, snapshot);
  assert.deepEqual(clip.automation, automation);
  assert.match(songText(moved), /Clip c — Bar 2, lane 1: shared segment shared.*automation/);
  assert.match(songText(moved), /Segment snapshot shared: Shared beat[^\n]*\nStep 1: Kick \(kick\)/);
  const [replaced] = JSON.parse(edit('song', moved, 'clip', { id: 'c', pattern: 'local' })).clips;
  assert.equal(replaced.patternId, 'local');
  assert.equal(replaced.segmentId, undefined);
  assert.equal(replaced.snapshot, undefined);
  assert.deepEqual(replaced.automation, automation);
});

test('song patterns replace or preserve notes and clips resolve by pattern id or unique name', () => {
  let doc = emptyFile('song');
  assert.equal(JSON.parse(doc).patterns.length, 0);
  doc = edit('song', doc, 'song', { bpm: 128, lanes: 3, wave: 'sine', detune: 0 });
  doc = edit('song', doc, 'pattern', { name: 'Hook', instrument: 'synth', bars: 2, body: '1 2 C4 0.9\n3 1 F#3\n4 1 Bb2\n5 1 127' });
  doc = edit('song', doc, 'pattern', { name: 'Beat', instrument: 'drums', body: '1 1 kick' });
  const [hook, beat] = JSON.parse(doc).patterns;
  assert.deepEqual(hook.notes.map((n) => n.pitch), [60, 54, 46, 127]);
  assert.equal(beat.notes[0].pitch, 'kick');
  assert.deepEqual(hook.notes[0], { step: 0, len: 2, pitch: 60, vel: 0.9 });
  doc = edit('song', doc, 'pattern', { id: hook.id, name: 'Bridge' });
  assert.equal(JSON.parse(doc).patterns[0].notes.length, 4);
  assert.throws(() => edit('song', doc, 'pattern', { id: hook.id, body: '33 1 C4' }), /outside the pattern/);
  assert.throws(() => edit('song', doc, 'clip', { lane: 1 }), /needs a pattern/);
  assert.throws(() => edit('song', doc, 'clip', { pattern: hook.id, lane: 4 }), /outside the arrangement/);
  doc = edit('song', doc, 'clip', { pattern: 'Bridge', lane: 2, bar: 3, repeat: 2 });
  doc = edit('song', doc, 'clip', { pattern: beat.id });
  const { clips: [clip, drumClip], synth, bpm } = JSON.parse(doc);
  assert.deepEqual([clip.patternId, clip.lane, clip.bar, clip.repeat, synth.wave, bpm], [hook.id, 1, 2, 2, 'sine', 128]);
  assert.ok(songText(doc).includes(`Clip ${clip.id} — Bar 3, lane 2: pattern ${hook.id}`));
  doc = edit('song', doc, 'clip', { id: clip.id, volume: 0, transpose: -3 });
  assert.equal(JSON.parse(doc).clips[0].volume, 0);
  doc = edit('song', doc, 'delete-clip', { id: drumClip.id });
  doc = edit('song', doc, 'delete-pattern', { id: hook.id });
  assert.deepEqual(JSON.parse(doc).clips, []);
  assert.deepEqual(JSON.parse(doc).patterns.map((p) => p.id), [beat.id]);
  assert.throws(() => edit('song', doc, 'delete-pattern', { id: hook.id }), /no pattern/);
});

test('proposal rows describe settings, including zeroes and destructive effects', () => {
  assert.equal(isFileEdit('vec-shape'), true);
  assert.equal(isFileEdit('reorder-spark-categories'), false);
  assert.deepEqual(editRow({ type: 'card', path: 'Board', id: 'n1', x: 0, color: 'none' }), {
    verb: 'Change card', path: 'Board · n1', detail: 'x: 0\ncolor: none'
  });
  assert.equal(editRow({ type: 'delete-track', path: 'Timeline', name: 'Branch' }).detail, 'Also deletes its events');
  assert.throws(() => edit('song', '', 'vec-delete', { id: 'anything' }), /works on a vector drawing/);
});
