import assert from 'node:assert/strict';
import test from 'node:test';

import { createSongAudio } from './songAudio.js';
import { DEFAULT_SYNTH, MAX_SAMPLE_BYTES, parseSong, schedulePattern, scheduleSong, songToMidi } from './songState.js';

const sample = { id: 'sample-bell', name: 'Bell', rootPitch: 64, data: 'AQID' };
const pattern = { id: 'bell-pattern', name: 'Bell 1', instrument: sample.id, notes: [{ step: 0, len: 2, pitch: 64, vel: 0.8 }] };
const clip = { id: 'bell-clip', patternId: pattern.id, transpose: 12, volume: 0.5, reverb: 0.2 };
const roundTrip = (doc) => parseSong(JSON.stringify(doc));

test('saved custom instruments, patterns and blocks round-trip together', () => {
  const doc = roundTrip({ instruments: [sample], patterns: [pattern], clips: [clip] });
  assert.deepEqual(doc.instruments, [sample]);
  assert.deepEqual(doc.patterns, [{ ...pattern, bars: 1 }]);
  assert.deepEqual(roundTrip(doc), doc);
  assert.deepEqual(schedulePattern(doc.patterns[0]), [{
    ...pattern.notes[0], instrument: sample.id, volume: 0.8, reverb: 0
  }]);
  assert.deepEqual(scheduleSong(doc), [{
    ...pattern.notes[0], pitch: 76, instrument: sample.id, volume: 0.5, reverb: 0.2
  }]);
});

test('legacy built-ins are kept and invalid sample references are dropped', () => {
  const piano = { ...pattern, id: 'piano-pattern', instrument: 'piano' };
  const legacy = roundTrip({ patterns: [piano] });
  assert.deepEqual(legacy.instruments, []);
  assert.deepEqual(legacy.patterns, [{ ...piano, bars: 1 }]);
  for (const data of ['!!!=', 'A'.repeat(Math.ceil(MAX_SAMPLE_BYTES / 3) * 4)]) {
    const doc = roundTrip({ instruments: [{ ...sample, data }], patterns: [piano, pattern], clips: [clip] });
    assert.deepEqual(doc.instruments, []);
    assert.deepEqual(doc.patterns, legacy.patterns);
    assert.deepEqual(doc.clips, []);
  }
});

test('MIDI preserves custom notes at the arranged pitch with a piano program', () => {
  const midi = Buffer.from(songToMidi(roundTrip({ instruments: [sample], patterns: [pattern], clips: [clip] })));
  assert.equal(midi.readUInt16BE(10), 2);
  assert.ok(midi.includes(Buffer.from([0, 0xc4, 0, 0, 0x94, 76, 51, 48, 0x84, 76, 0])));
});

test('overlapping built-in piano and sample notes at the same pitch have separate MIDI channels', () => {
  const piano = { ...pattern, id: 'piano-pattern', instrument: 'piano', notes: [{ ...pattern.notes[0], pitch: 76, len: 4 }] };
  const midi = Buffer.from(songToMidi(roundTrip({
    instruments: [sample], patterns: [piano, pattern],
    clips: [{ ...clip, id: 'piano-clip', patternId: piano.id, transpose: 0 }, clip]
  })));
  assert.equal(midi.readUInt16BE(10), 3);
  assert.ok(midi.includes(Buffer.from([0, 0xc0, 0, 0, 0x90, 76, 51, 96, 0x80, 76, 0])));
  assert.ok(midi.includes(Buffer.from([0, 0xc4, 0, 0, 0x94, 76, 51, 48, 0x84, 76, 0])));
});

test('sample preview and transport play the buffer at the relative pitch', (t) => {
  const sources = [];
  const gainEvents = [];
  const node = () => ({ connect() {}, disconnect() {} });
  t.mock.method(globalThis, 'setTimeout', () => {});
  const originalWindow = globalThis.window;
  t.after(() => { globalThis.window = originalWindow; });
  globalThis.window = { AudioContext: class {
    sampleRate = 1;
    currentTime = 10;
    createDynamicsCompressor = node;
    createConvolver = node;
    createBuffer = () => ({ getChannelData: () => new Float32Array(2) });
    createGain = () => ({ ...node(), gain: {
      setValueAtTime: (v, at) => gainEvents.push(['set', v, at]),
      linearRampToValueAtTime: (v, at) => gainEvents.push(['ramp', v, at]),
      setTargetAtTime() {}
    } });
    createBufferSource() {
      const src = { ...node(), playbackRate: {}, start(t) { this.started = t; }, stop(t) { this.stopped = t; } };
      sources.push(src);
      return src;
    }
    close() {}
  } };
  const audio = createSongAudio();
  t.after(() => audio.dispose());
  const doc = roundTrip({ instruments: [sample], patterns: [pattern], clips: [clip] });
  const buffer = { duration: 1 };
  const samples = new Map([[sample.id, { ...sample, buffer }]]);
  audio.preview({ instrument: sample.id, pitch: 64 }, DEFAULT_SYNTH, samples);
  audio.preview({ instrument: sample.id, pitch: 64 }, DEFAULT_SYNTH, new Map());
  audio.play({ notes: scheduleSong(doc), bpm: 120, totalSteps: 16, synth: DEFAULT_SYNTH, samples });
  assert.equal(sources.length, 2);
  assert.equal(sources[0].buffer, buffer);
  assert.equal(sources[0].playbackRate.value, 1);
  assert.equal(sources[1].buffer, buffer);
  assert.equal(sources[1].playbackRate.value, 2);
  assert.equal(sources[1].stopped, sources[1].started + 0.25);

  audio.play({ notes: scheduleSong(doc), bpm: 120, totalSteps: 16, fromStep: 8, synth: DEFAULT_SYNTH, samples });
  assert.equal(audio.position(), 8);
  assert.equal(sources.length, 2);

  audio.play({ notes: scheduleSong(doc), bpm: 120, totalSteps: 16, fromStep: 1, synth: DEFAULT_SYNTH, samples });
  assert.equal(sources.length, 3);
  assert.equal(sources[2].started, 10.06);
  assert.equal(sources[2].stopped, 10.185);

  audio.play({ notes: scheduleSong(doc), bpm: 120, totalSteps: 16, fromStep: 2, synth: DEFAULT_SYNTH, samples });
  assert.equal(sources.length, 3);

  const automated = roundTrip({ instruments: [sample], patterns: [pattern], clips: [{
    ...clip, automation: { volume: [{ t: 0, v: 0 }, { t: 0.125, v: 1 }] }
  }] });
  gainEvents.length = 0;
  audio.play({ notes: scheduleSong(automated), bpm: 120, totalSteps: 16, fromStep: 1, synth: DEFAULT_SYNTH, samples });
  assert.ok(gainEvents.some(([kind, v, at]) => kind === 'set' && v === 0.4 && at === 10.06));
  assert.ok(gainEvents.some(([kind, v, at]) => kind === 'ramp' && v === 0.8 && at === 10.185));
});
