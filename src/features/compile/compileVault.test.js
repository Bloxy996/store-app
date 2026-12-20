import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';
import { parseApplyXml } from './compileVault.js';

const vite = await createServer({ configFile: false, optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, ws: false }, appType: 'custom' });
after(() => vite.close());
const { newOutsideLinks, dropLinks } = await vite.ssrLoadModule('/src/lib/outsideLinks.js');

test('spaces are carried on existing commands and do not confuse source and destination', () => {
  const result = parseApplyXml(`
<update path="vault/Note.md" space="Drafts"><change><search>old</search><replace>new</replace></change></update>
<create space="Game &amp; Play" path="vault/Score.song" />
<delete space="Game &amp; Play" path="vault/Sketch.vec" />
<move path="vault/Note.md" to-space="Game &amp; Play" to="vault" />
<move path="vault/Note.md" to-space="General" space="Drafts" to="vault" />
<rename path="vault/Note.md" space="Drafts" to="Keep" />
<folder path="vault/Ideas" space="Drafts" />
<property path="vault/Note.md" space="Drafts" key="space" value="A &gt; B" />
`);
  assert.equal(result.parseError, null);
  assert.deepEqual(result.updates, [{ path: 'vault/Note.md', space: 'Drafts', changes: [{ search: 'old', replace: 'new' }] }]);
  assert.deepEqual(result.creates, [{ path: 'vault/Score.song', space: 'Game & Play', content: '' }]);
  assert.deepEqual(result.deletes, [{ path: 'vault/Sketch.vec', space: 'Game & Play' }]);
  assert.deepEqual(result.actions.map((a) => a.space), ['', 'Drafts', 'Drafts', 'Drafts', 'Drafts']);
  assert.equal(result.actions[0].toSpace, 'Game & Play');
  assert.equal(result.actions[1].toSpace, 'General');
  assert.equal(result.actions[4].value, 'A > B');
});

test('new file commands parse in order with camelCase options and optional bodies', () => {
  const result = parseApplyXml(`
<delete-track path="vault/T.timeline" space="d" name="A" />
<view path="vault/Db.base" space="d" name="Board" kind="board" group-by="Status" />
<view path="vault/Db.base" space="d" name="Chart" kind="chart" groupBy="State" />
<delete-view path="vault/Db.base" space="d" name="Gallery" />
<card path="vault/B.canvas" space="d" id="n1" x="0" color="red" url="https://example.com/?x=1&amp;y=2" />
<vec-canvas path="vault/C.vec" space="d" width="800" />
<vec-shape path="vault/C.vec" space="d" kind="text" font-size="18"><![CDATA[A < B]]></vec-shape>
<vec-delete path="vault/C.vec" space="d" id="t1" />
<song path="vault/S.song" space="d" bpm="120" />
<pattern path="vault/S.song" space="d" id="p1" bars="2" />
<pattern path="vault/S.song" space="d" id="p1"></pattern>
<delete-pattern path="vault/S.song" space="d" id="p1" />
<clip path="vault/S.song" space="d" pattern="p1" />
<delete-clip path="vault/S.song" space="d" id="c1" />
`);
  assert.deepEqual(result.actions.map((a) => a.type), ['delete-track', 'view', 'view', 'delete-view', 'card', 'vec-canvas', 'vec-shape', 'vec-delete', 'song', 'pattern', 'pattern', 'delete-pattern', 'clip', 'delete-clip']);
  assert.ok(result.actions.every((a) => a.space === 'd'));
  assert.equal(result.actions[1].groupBy, 'Status');
  assert.equal(result.actions[2].groupBy, 'State');
  assert.equal(result.actions[4].x, '0');
  assert.equal(result.actions[4].url, 'https://example.com/?x=1&y=2');
  assert.equal(result.actions[4].body, null);
  assert.equal(result.actions[6].fontSize, '18');
  assert.equal(result.actions[6].body, 'A < B');
  assert.equal(result.actions[9].body, null);
  assert.equal(result.actions[10].body, '');
});

test('spark fields distinguish omitted lists from cleared lists and parse both reorder forms', () => {
  const { actions } = parseApplyXml(`
<edit-spark id="s1" category="" tags="" links="vault/A.md, vault/B.md" images="" />
<edit-spark id="s2" images="one.png, two.jpg" remove-images="three.png">New caption</edit-spark>
<edit-spark id="s3" links="" />
<reorder-spark-categories order="B, A &amp; C, ">
<reorder-spark-categories>
Ideas/Two

Ideas/One
</reorder-spark-categories>
`);
  assert.deepEqual(actions, [
    { type: 'edit-spark', id: 's1', category: '', tags: [], links: ['vault/A.md', 'vault/B.md'], images: [], text: null },
    { type: 'edit-spark', id: 's2', category: null, tags: null, links: null, images: ['one.png', 'two.jpg'], removeImages: ['three.png'], text: 'New caption' },
    { type: 'edit-spark', id: 's3', category: null, tags: null, links: [], images: null, text: null },
    { type: 'reorder-spark-categories', order: ['B', 'A & C'] },
    { type: 'reorder-spark-categories', order: ['Ideas/Two', 'Ideas/One'] }
  ]);
});

test('empty, incomplete, commented, and CDATA-quoted commands do not apply', () => {
  assert.ok(parseApplyXml('').parseError);
  const quoted = parseApplyXml(`<!-- <song path="vault/S.song" /> --><![CDATA[<pattern path="vault/S.song"></pattern>]]><clip-other /><pattern path="vault/S.song">1 1 C4`);
  assert.ok(quoted.parseError);
  assert.deepEqual(quoted.actions, []);
  const { creates, actions } = parseApplyXml(`<create path="vault/Note.md"><![CDATA[<vec-delete path="vault/A.vec" id="fake" />]]></create><delete-clip path="vault/S.song" id="real" />`);
  assert.match(creates[0].content, /id="fake"/);
  assert.deepEqual(actions.map((a) => a.id), ['real']);
});

test('link review covers card URLs and vector text and does not erase unchanged card or text fields', () => {
  const changes = parseApplyXml(`
<card path="vault/Board.canvas" url="https://example.com/gone" />
<card path="vault/Board.canvas" id="link" url="https://example.com/gone" x="0" />
<card path="vault/Board.canvas" id="link2" url="https://example.com/gone" />
<vec-shape path="vault/Drawing.vec" id="t1">[keep](https://example.com/gone)</vec-shape>
<vec-shape path="vault/Drawing.vec" id="t2" x="0">https://example.com/gone</vec-shape>
<vec-shape path="vault/Drawing.vec" id="t3">https://example.com/gone</vec-shape>
<card path="vault/Board.canvas" id="keep" color="red" />
`);
  assert.deepEqual(newOutsideLinks(changes), ['https://example.com/gone']);
  assert.equal(dropLinks(changes, []), changes);
  const result = dropLinks(changes, ['https://example.com/gone']);
  assert.deepEqual(result.actions.map((a) => [a.id, a.body]), [['link', null], ['t1', 'keep'], ['t2', null], ['keep', null]]);
  assert.equal(result.actions[0].url, '');
  assert.equal(result.actions[0].x, '0');
  assert.deepEqual(newOutsideLinks(result), []);
});
