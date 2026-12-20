import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';
import { addText, makeDefaultVectorState, serializeVectorState } from '../vector/vectorState.js';

const vite = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, ws: false },
  appType: 'custom'
});
after(() => vite.close());
const { parseLookupTags, runLookups } = await vite.ssrLoadModule('/src/features/chat/chatTools.js');
const { fileText } = await vite.ssrLoadModule('/src/lib/fileText.js');

const lookup = (store, xml, options) => runLookups(store, parseLookupTags(xml), options);

test('vector read shows editable geometry and inspect attaches the drawing', async () => {
  const vector = addText(makeDefaultVectorState(), [{ x: 10, y: 20 }, { x: 90, y: 20 }, { x: 90, y: 60 }, { x: 10, y: 60 }], 'Map label');
  const image = { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,YQ==' } };
  let rendered = 0;
  const store = {
    nodes: [{ id: 'drawing', name: 'Map.vec', path: 'vault/Map.vec', kind: 'vector', doc: 'vector' }],
    readDoc: (node) => fileText(node.kind, serializeVectorState(vector), undefined, { ids: true }),
    readMedia: async (kind, id) => {
      assert.deepEqual([kind, id], ['vector', 'drawing']);
      rendered++;
      return { part: image, text: 'Rendered drawing' };
    }
  };
  const read = await lookup(store, '<lookup name="read" path="Map.vec" />', { mediaBudget: 1024 });
  assert.ok(read.text.includes(vector.texts[0].id));
  assert.match(read.text, /10,20 80x40 "Map label"/);
  assert.equal(rendered, 0);
  const inspect = await lookup(store, '<lookup name="inspect" path="Map.vec" />', { mediaBudget: 1024 });
  assert.ok(inspect.content.includes(image));
  assert.equal(rendered, 1);
});

const note = (id, name) => ({ id, name: `${name}.md`, path: `vault/${name}.md`, kind: 'note' });
test('spark lookups expose the retained image IDs and label the inspected item', async () => {
  const store = {
    sparks: [{ id: 'spark-1', category: 'Ideas', imageFileIds: ['pic-a', 'pic-b'], text: 'Sketch' }, { id: 'spark-2', text: 'No pictures' }],
    readMedia: async (kind, id) => {
      assert.deepEqual([kind, id], ['image', 'pic-b']);
      return { part: { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,YQ==' } }, text: 'Image' };
    }
  };
  const listed = await lookup(store, '<lookup name="sparks" />');
  assert.match(listed.text, /spark-1[^\n]*\[image file ids: pic-a, pic-b\]/);
  assert.doesNotMatch(listed.text, /spark-2[^\n]*image file ids/);
  const inspected = await lookup(store, '<lookup name="inspect" spark="spark-1" item="2" />', { mediaBudget: 1024 });
  assert.match(inspected.text, /attachment 2 of 2 \(file id: pic-b\): Sketch/);
  assert.match((await lookup(store, '<lookup name="inspect" spark="spark-1" item="3" />')).text, /choose an item from 1 to 2/);
});

const makeSpace = (id, spaceName, nodes, getBody) => ({ id, spaceName, nodes, folders: [], sparks: [], getBody });
const general = makeSpace('general', 'General', [note('g', 'Home')], () => '---\nstatus: public\n---\nA common #home');
const game = makeSpace('project-id', 'Game', [note('p', 'Level')], () => '---\nstatus: secret\n---\nA common #level');
const drafts = makeSpace('drafts', 'Drafts', [], () => '');
const spaces = [general, game, drafts];
const store = {
  ...general,
  forSpace: (arg) => spaces.find((s) => [s.id, s.spaceName.toLowerCase()].includes(arg.toLowerCase())),
  allSpaces: () => spaces
};

test('named spaces are passed to the resolver while unspecified lookups stay current', async () => {
  const { text, ran } = await lookup(store, [
    '<lookup name="files" />',
    '<lookup name="read" path="Level.md" space="gAmE" />',
    '<lookup name="files" space="PROJECT-ID" />',
    '<lookup name="files" space="Drafts" />',
    '<lookup name="files" space="Unknown" />',
    '<lookup name="read" path="Level.md" space="*" />'
  ].join('\n'));
  assert.match(text, /vault\/Home\.md/);
  assert.match(text, /vault\/Level\.md:\n---\nstatus: secret/);
  assert.match(text, /No files there/);
  assert.match(text, /No unique space named "Unknown"/);
  assert.match(text, /read lookup does not accept space="\*"/);
  assert.deepEqual(ran.map((row) => row.failed), [false, false, false, false, true, true]);
});

test('all-space lookups return separate file, search, tag and property sections', async () => {
  for (const [xml, expected] of [
    ['<lookup name="files" space="*" />', /\[General\]\nvault\/Home.md\n\[Game\]\nvault\/Level.md/],
    ['<lookup name="search" space="*" text="common" />', /\[General\][\s\S]*Home\.md[\s\S]*\[Game\][\s\S]*Level\.md/],
    ['<lookup name="tags" space="*" />', /\[General\]\n#home: 1 notes, 0 sparks\n\[Game\]\n#level: 1 notes, 0 sparks/],
    ['<lookup name="properties" space="*" key="status" />', /\[General\][\s\S]*Home\.md: public[\s\S]*\[Game\][\s\S]*Level\.md: secret/]
  ]) {
    const { text, ran } = await lookup(store, xml);
    assert.equal(ran[0].failed, false, text);
    assert.match(text, expected);
    assert.match(text, /\[Drafts\]/);
  }
  assert.match((await lookup({ ...store, allSpaces: () => [] }, '<lookup name="files" space="*" />')).text, /No spaces/);
});
