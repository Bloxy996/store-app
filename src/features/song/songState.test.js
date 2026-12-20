import assert from 'node:assert/strict';
import test from 'node:test';

import { MAX_BARS, emptySong, midiToSong, parseSong, scheduleSong, songToMidi } from './songState.js';

const end = [0, 0xff, 0x2f, 0];
const chunk = (tag, bytes) => [
  ...[...tag].map((c) => c.charCodeAt(0)),
  (bytes.length >>> 24) & 255, (bytes.length >>> 16) & 255, (bytes.length >>> 8) & 255, bytes.length & 255,
  ...bytes
];
const header = (format, count, division) => chunk('MThd', [0, format, count >> 8, count & 255, division >> 8, division & 255]);
const midi = (format, tracks, division = 96) => new Uint8Array([
  ...header(format, tracks.length, division), ...tracks.flatMap((track) => chunk('MTrk', track))
]);
const tempo = (us) => [0, 0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255];
const songNotes = (doc) => scheduleSong(doc).map(({ step, len, pitch, vel, instrument }) => ({ step, len, pitch, vel, instrument }));

test('imports the four instruments, timing, pitches, and MIDI velocity from a store export', () => {
  const source = emptySong();
  source.bpm = 123;
  source.patterns = [
    { id: 'p', instrument: 'piano', bars: 2, notes: [{ step: 3, len: 4, pitch: 92, vel: 90 / 127 }] },
    { id: 'd', instrument: 'drums', bars: 2, notes: [{ step: 1, len: 1, pitch: 'hat-open', vel: 1 }] },
    { id: 's', instrument: 'synth', bars: 2, notes: [{ step: 10, len: 7, pitch: 51, vel: 48 / 127 }] },
    { id: 'b', instrument: 'bass', bars: 2, notes: [{ step: 16, len: 8, pitch: 35, vel: 112 / 127 }] }
  ];
  source.clips = source.patterns.map(({ id }, lane) => ({ id, patternId: id, lane, bar: lane, repeat: 1, volume: 1, reverb: 0, transpose: 0 }));

  const imported = midiToSong(songToMidi(source));
  assert.equal(imported.bpm, 123);
  assert.equal(imported.lanes, 4);
  assert.deepEqual(songNotes(imported), songNotes(source));
  assert.deepEqual(imported, parseSong(JSON.stringify(imported)));
});

test('reads a format 0 track with running status, metadata, SysEx, and multiple channels', () => {
  const bytes = midi(0, [[
    0, 0xff, 0x03, 4, 76, 101, 97, 100,
    ...tempo(500000), ...tempo(400000),
    0, 0xf0, 3, 0x7d, 0x11, 0xf7,
    0, 0xf7, 1, 0xf8,
    0, 0xc2, 81,
    0, 0xc9, 6,
    0, 0xd2, 120,
    0, 0xb2, 7, 108,
    0, 0xa2, 49, 110,
    0, 0xe2, 0, 64,
    13, 0x92, 49, 64,
    24, 52, 32,
    24, 49, 0,
    0, 0x89, 99, 0,
    0, 0x99, 35, 100,
    24, 0x89, 35, 0,
    ...end
  ]]);
  const doc = midiToSong(bytes.buffer);
  assert.equal(doc.bpm, 120);
  assert.equal(doc.lanes, 4);
  assert.deepEqual(doc.patterns.map(({ name, instrument }) => [name, instrument]), [['Lead', 'synth'], ['Lead', 'drums']]);
  assert.deepEqual(doc.clips.map((c) => c.lane), [0, 1]);
  assert.deepEqual(songNotes(doc), [
    { step: 1, len: 2, pitch: 49, vel: 64 / 127, instrument: 'synth' },
    { step: 2, len: 1, pitch: 52, vel: 32 / 127, instrument: 'synth' },
    { step: 3, len: 1, pitch: 'kick', vel: 100 / 127, instrument: 'drums' }
  ]);
});

test('keeps format 1 and 2 tracks on separate lanes even when their channels match', () => {
  const tracks = [
    [0, 0xc0, 33, 0, 0x90, 42, 64, 72, 0x80, 42, 0, ...end],
    [0, 0x90, 50, 1, 24, 0x80, 50, 0, ...end]
  ];
  for (const format of [1, 2]) {
    const doc = midiToSong(midi(format, tracks));
    assert.equal(doc.bpm, 110);
    assert.deepEqual(doc.clips.map((c) => c.lane), [0, 1]);
    assert.deepEqual(doc.patterns.map((p) => p.name), ['Bass 1', 'Piano 1']);
    assert.equal(doc.patterns[1].notes[0].vel, 0.05);
  }
});

test('splits a note crossing the pattern limit and keeps later notes on that lane', () => {
  const doc = midiToSong(midi(0, [[
    0, 0x90, 60, 64,
    0x82, 0x16, 0x80, 60, 0,
    4, 0x90, 64, 80,
    4, 0x80, 64, 0,
    ...end
  ]], 4));
  assert.deepEqual(doc.patterns.map((p) => p.bars), [MAX_BARS, 2]);
  assert.deepEqual(doc.clips.map((c) => [c.bar, c.lane]), [[0, 0], [MAX_BARS, 0]]);
  assert.deepEqual(songNotes(doc).map((n) => [n.step, n.len, n.pitch]), [[0, 256, 60], [256, 22, 60], [282, 4, 64]]);
});

test('bounds the lane count and tempo to the song editor limits', () => {
  const tracks = Array.from({ length: 17 }, () => [0, 0x90, 60, 100, ...end]);
  const doc = midiToSong(midi(1, [[...tempo(200000), ...end], ...tracks]));
  assert.equal(doc.bpm, 240);
  assert.equal(doc.lanes, 16);
  assert.equal(doc.clips.length, 16);
  assert.equal(doc.clips.at(-1).lane, 15);
  assert.equal(midiToSong(midi(0, [[...tempo(2000000), ...tracks[0]]])).bpm, 40);
});

test('rejects malformed headers, unsupported timecode, and files without notes', () => {
  assert.throws(() => midiToSong(new Uint8Array([0, 1, 2, 3])), /invalid MIDI header/i);
  assert.throws(() => midiToSong(midi(3, [end])), /invalid MIDI header/i);
  assert.throws(() => midiToSong(midi(0, [end], 0xe728)), /SMPTE/);
  assert.throws(() => midiToSong(midi(0, [[...tempo(500000), ...end]])), /contains no notes/i);
});

test('rejects truncated files, events, and invalid running status', () => {
  assert.throws(() => midiToSong(midi(0, [end]).subarray(0, -1)), /truncated MIDI/i);
  assert.throws(() => midiToSong(midi(0, [[0, 0x90, 60]])), /truncated MIDI/i);
  assert.throws(() => midiToSong(midi(0, [[0, 0x90, 60, 1]])), /missing end-of-track/i);
  assert.throws(() => midiToSong(midi(0, [[0, 60, 1, ...end]])), /invalid MIDI running status/i);
});
