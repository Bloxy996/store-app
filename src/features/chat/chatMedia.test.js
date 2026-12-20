import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { writeMidi } from 'midi-file';
import { createServer } from 'vite';
import { midiText, readChatMedia, songText, waveBlob } from './chatMedia.js';
import { addText, makeDefaultVectorState, serializeVectorState } from '../vector/vectorState.js';

const vite = await createServer({ configFile: false, optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true }, appType: 'custom' });
after(() => vite.close());
const { parseLookupTags, runLookups } = await vite.ssrLoadModule('/src/features/chat/chatTools.js');
const { buildScopeTree, resolveMentions, scopeFilters } = await vite.ssrLoadModule('/src/features/chat/chatScope.js');
const { buildMessages, buildRequestBody, messagesToText } = await vite.ssrLoadModule('/src/features/chat/chatEngine.js');

test('a song score exposes its arrangement, transposition and notes', () => {
  const text = songText(JSON.stringify({ bpm: 126, patterns: [{ id: 'p1', name: 'Hook', instrument: 'piano', notes: [{ pitch: 64, step: 2, len: 2 }] }], clips: [{ id: 'c1', patternId: 'p1', bar: 1, lane: 1, repeat: 2, transpose: 3 }] }));
  assert.match(text, /126 BPM; 3 bars/);
  assert.match(text, /Bar 2, lane 2: pattern p1; repeat 2, transpose 3/);
  assert.match(text, /Pattern p1: Hook \(piano, 1 bars\)\nStep 3: E4, length 2/);
});

test('MIDI exposes its tempo and timed notes and rejects an incomplete file', async () => {
  const bytes = writeMidi({ header: { format: 0, ticksPerBeat: 480 }, tracks: [[
    { type: 'setTempo', deltaTime: 0, microsecondsPerBeat: 500000 },
    { type: 'noteOn', deltaTime: 0, channel: 0, noteNumber: 60, velocity: 100 },
    { type: 'noteOff', deltaTime: 480, channel: 0, noteNumber: 60, velocity: 0 },
    { type: 'endOfTrack', deltaTime: 0 }
  ]] });
  const text = await midiText(new Blob([Uint8Array.from(bytes)]));
  assert.match(text, /480 ticks per quarter note/);
  assert.match(text, /Tick 0: Tempo 120 BPM/);
  assert.match(text, /Tick 0: channel 1 on C4/);
  assert.match(text, /Tick 480: channel 1 off C4/);
  await assert.rejects(midiText(new Blob(['MThd'])), /complete MIDI/);
  await assert.rejects(midiText(new Blob([Uint8Array.from(bytes.slice(0, -1))])), /truncated MIDI/);
});

test('WAV excerpt is little-endian mono PCM over the requested sample window', async () => {
  const channels = [[0.25, 1, -1], [0.5, 0, -1]];
  const wav = waveBlob({ sampleRate: 16000, numberOfChannels: 2, getChannelData: (i) => channels[i] }, 1, 3);
  assert.equal(wav.type, 'audio/wav');
  const bytes = await wav.arrayBuffer();
  assert.equal(bytes.byteLength, 48);
  const samples = new DataView(bytes);
  assert.equal(samples.getUint16(22, true), 1);
  assert.equal(samples.getUint32(24, true), 16000);
  assert.equal(samples.getInt16(44, true), 16384);
  assert.equal(samples.getInt16(46, true), -32768);
});

test('vector text reaches the rasterizer in an SVG data URL', async () => {
  const doc = addText(makeDefaultVectorState(), [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 100 }, { x: 0, y: 100 }], 'Text <&>');
  let src;
  const oldImage = globalThis.Image;
  const oldDocument = globalThis.document;
  globalThis.Image = class {
    naturalWidth = 200;
    naturalHeight = 100;
    set src(url) { src = url; }
    async decode() {}
  };
  globalThis.document = { createElement: () => ({
    getContext: () => ({ fillRect() {}, drawImage() {} }),
    toBlob: (cb) => cb(new Blob(['test'], { type: 'image/jpeg' }))
  }) };
  try {
    const { part } = await readChatMedia({ kind: 'vector', readFile: async () => serializeVectorState(doc) });
    assert.match(src, /^data:image\/svg\+xml;base64,/);
    assert.match(atob(src.split(',')[1]), /<foreignObject[^>]*>.*Text &lt;&amp;&gt;/);
    assert.match(part.image_url.url, /^data:image\/jpeg;base64,/);
  } finally {
    globalThis.Image = oldImage;
    globalThis.document = oldDocument;
  }
});

test('scope tracks media and captionless sparks and resolves explicit MIDI and image references', () => {
  const roots = buildScopeTree([
    { id: 'i', name: 'art.png', kind: 'image' },
    { id: 'm', name: 'take.MID', kind: 'file' },
    { id: 'v', name: 'video.mp4', kind: 'video' }
  ], [{ id: 's', imageFileIds: ['i'] }]);
  assert.deepEqual(roots[0].children.map((n) => n.media), ['image', 'midi']);
  const scope = scopeFilters(roots, { 'n:i': false, 's:': false });
  assert.equal(scope.note('i'), false);
  assert.equal(scope.spark({ id: 's' }), false);
  assert.equal(roots[1].count, 1);
  const named = resolveMentions('Compare @[[art.png]] and @[[take.MID]]', roots);
  assert.deepEqual(named.unknown, []);
  assert.ok(named.note('i') && named.note('m'));
});

test('lookups attach media only for scoped files and spark items, and only within budget', async () => {
  const image = { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,IMAGE_BYTES' } };
  const audio = { type: 'input_audio', input_audio: { data: 'AUDIO_BYTES', format: 'wav' } };
  const reads = [];
  const store = {
    nodes: [{ id: 'art', path: 'vault/Picture.vec', name: 'Picture.vec', kind: 'vector' }, { id: 'score', path: 'vault/Beat.song', name: 'Beat.song', kind: 'song' }],
    sparks: [{ id: 's', audioFileIds: ['a', 'b'] }],
    readMedia: (kind, id, from) => {
      reads.push([kind, id, from]);
      return kind === 'song' ? 'Tempo: 120 BPM' : { text: 'Prepared', part: kind === 'audio' ? audio : image };
    }
  };
  const wanted = parseLookupTags('<lookup name="inspect" path="Picture.vec"/><lookup name="inspect" spark="s" item="2" from="5"/><lookup name="read" path="Beat.song"/><lookup name="inspect" path="Hidden.png"/>');
  const res = await runLookups(store, wanted, { mediaBudget: 100 });
  assert.deepEqual(reads, [['vector', 'art', 0], ['audio', 'b', 5], ['song', 'score', undefined]]);
  assert.deepEqual(res.content.filter((p) => p.type !== 'text'), [image, audio]);
  assert.match(res.text, /Tempo: 120 BPM/);
  assert.match(res.text, /No file is at "Hidden.png"/);
  const prompt = buildMessages({ question: 'What is shown?', passages: [], referencedMedia: ['vault/Picture.vec (vector art)'] });
  assert.match(prompt.at(-1).content, /not yet read.*\nvault\/Picture.vec/);
  const messages = [...prompt, { role: 'user', content: res.content }];
  assert.equal(buildRequestBody('custom', {}, messages).messages.at(-1).content, res.content);
  assert.doesNotMatch(messagesToText(messages), /IMAGE_BYTES|AUDIO_BYTES/);
  assert.match(messagesToText(messages), /Media not copied/);
  reads.length = 0;
  const manual = await runLookups(store, wanted.slice(0, 2), { manual: true });
  assert.match(manual.content, /attach the original/i);
  assert.deepEqual(reads, []);
  const limited = await runLookups(store, wanted.slice(0, 2), { mediaBudget: image.image_url.url.length });
  assert.deepEqual(limited.content.filter((p) => p.type !== 'text'), [image]);
  assert.match(limited.text, /Media limit reached/);
});

test('inspect resolves a unique nested filename without guessing between duplicates', async () => {
  const node = (folder, name) => ({ id: folder, path: `vault/${folder}/${name}`, name, kind: 'image' });
  const store = { nodes: [node('A', 'Poster.png'), node('B', 'Poster.jpg')] };
  const read = async (path) => (await runLookups(store, parseLookupTags(`<lookup name="inspect" path="${path}"/>`), { manual: true })).text;
  assert.match(await read('poster.PNG'), /vault\/A\/Poster\.png/);
  store.nodes.push(node('C', 'Poster.png'));
  assert.match(await read('Poster.png'), /No file is at/);
  assert.match(await read('C/Poster.png'), /vault\/C\/Poster\.png/);
  assert.match(await read('B/Poster.png'), /No file is at/);
});

test('read continues a long song score without losing the offset or skipping text', async () => {
  const score = 'Step 3: E4, length 2, velocity 0.8\n'.repeat(420);
  const path = 'vault/Scores/Long.song';
  const store = { nodes: [{ id: 's', name: 'Long.song', path, kind: 'song' }], readMedia: () => score };
  let offset = 0;
  let joined = '';
  while (offset < score.length) {
    const page = await runLookups(store, parseLookupTags(`<lookup name="read" path="${path}" from="${offset}"/>`));
    assert.doesNotMatch(page.text, /cut off/);
    const header = `${path}${offset ? ` from character ${offset}` : ''}:\n`;
    const result = page.text.slice(page.text.indexOf(header) + header.length, page.text.lastIndexOf('\n</result>'));
    const more = /\n… .*? from="(\d+)"$/.exec(result);
    const chunk = more ? result.slice(0, more.index) : result;
    joined += chunk;
    const next = more ? Number(more[1]) : score.length;
    assert.ok(next > offset);
    assert.equal(next - offset, chunk.length);
    offset = next;
  }
  assert.equal(joined, score);
});
