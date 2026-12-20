// ---------------------------------------------------------------------------
// Song document (.song): the MIDI editor's file format.
//
//   { version, bpm, lanes, synth, instruments, patterns, clips, recordings }
//
// A custom instrument stores its audio sample as base64 in the song so it
// follows the patterns when the document is copied or opened offline.
//
// `recordings` lists voice takes: { name, fileId } of an audio file saved
// next to the song in Drive (fileId is '' when it could not be uploaded).
//
// A *pattern* is a short sequence for one instrument: `bars` long, 16 steps
// per bar, notes as { step, len, pitch (MIDI number, or a drum id), vel }.
// A *clip* is one placement of a pattern on the timeline: it starts at
// `bar` in `lane`, plays the pattern `repeat` times, and carries the
// per-block settings (volume, reverb, transpose). Editing a pattern
// changes every clip that uses it.
// ---------------------------------------------------------------------------
const STEPS_PER_BAR = 16;
const INSTRUMENTS = ['piano', 'drums', 'synth', 'bass'];
const INSTRUMENT_LABELS = { piano: 'Piano', drums: 'Drums', synth: 'Synth', bass: 'Bass' };
const DRUMS = [
  { id: 'hat-open', label: 'Open hat' },
  { id: 'hat', label: 'Hat' },
  { id: 'clap', label: 'Clap' },
  { id: 'tom', label: 'Tom' },
  { id: 'snare', label: 'Snare' },
  { id: 'kick', label: 'Kick' }
];
const DRUM_IDS = new Set(DRUMS.map((d) => d.id));
// Pitch rows shown in the note grid, top to bottom.
const PITCH_RANGE = { piano: [48, 84], synth: [48, 84], bass: [28, 55] };
const SYNTH_WAVES = ['sawtooth', 'square', 'triangle', 'sine'];
const DEFAULT_SYNTH = { wave: 'sawtooth', attack: 0.01, release: 0.2, cutoff: 2400, detune: 8 };
const MAX_BARS = 16;
const MAX_REPEAT = 64;
const MAX_SAMPLE_BYTES = 2 * 1024 * 1024;
const SAMPLE_PITCH_RANGE = [0, 127];
const DEFAULT_ROOT_PITCH = 60;

function sampleBytes(data) {
  return data.length / 4 * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
}

function parseInstruments(raw) {
  const instruments = [];
  const ids = new Set();
  let bytes = 0;
  for (const item of Array.isArray(raw) ? raw : []) {
    if (!item || typeof item.id !== 'string' || !item.id.startsWith('sample-') || ids.has(item.id)) continue;
    const { data } = item;
    if (typeof data !== 'string' || !data.length || data.length % 4) continue;
    const size = sampleBytes(data);
    if (bytes + size > MAX_SAMPLE_BYTES || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) continue;
    instruments.push({
      id: item.id,
      name: typeof item.name === 'string' ? item.name.trim().slice(0, 80) || 'Sample' : 'Sample',
      rootPitch: Math.round(num(item.rootPitch ?? DEFAULT_ROOT_PITCH, DEFAULT_ROOT_PITCH, ...SAMPLE_PITCH_RANGE)),
      data
    });
    ids.add(item.id);
    bytes += size;
  }
  return instruments;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const pitchName = (p) => `${NOTE_NAMES[p % 12]}${Math.floor(p / 12) - 1}`;
const isBlackKey = (p) => NOTE_NAMES[p % 12].length === 2;

const num = (v, fallback, min, max) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

function emptySong() {
  return { version: 1, bpm: 110, lanes: 4, synth: { ...DEFAULT_SYNTH }, instruments: [], patterns: [], clips: [], recordings: [] };
}

// Always returns a valid document, whatever the text.
function parseSong(text) {
  let raw = null;
  try {
    raw = JSON.parse(text || '');
  } catch {
    raw = null;
  }
  if (!raw || typeof raw !== 'object') return emptySong();
  const instruments = parseInstruments(raw.instruments);
  const instrumentIds = new Set([...INSTRUMENTS, ...instruments.map((i) => i.id)]);
  const patterns = (Array.isArray(raw.patterns) ? raw.patterns : [])
    .filter((p) => p && typeof p.id === 'string' && instrumentIds.has(p.instrument))
    .map((p) => {
      const bars = Math.round(num(p.bars, 1, 1, MAX_BARS));
      const steps = bars * STEPS_PER_BAR;
      const notes = (Array.isArray(p.notes) ? p.notes : [])
        .filter((n) => n && (p.instrument === 'drums' ? DRUM_IDS.has(n.pitch) : Number.isFinite(n.pitch)))
        .map((n) => {
          const step = Math.round(num(n.step, 0, 0, steps - 1));
          const pitch = p.instrument.startsWith('sample-') ? Math.round(num(n.pitch, DEFAULT_ROOT_PITCH, ...SAMPLE_PITCH_RANGE)) : n.pitch;
          return { step, len: Math.round(num(n.len, 1, 1, steps - step)), pitch, vel: num(n.vel, 0.8, 0.05, 1) };
        });
      return { id: p.id, name: String(p.name || 'Pattern'), instrument: p.instrument, bars, notes };
    });
  const ids = new Set(patterns.map((p) => p.id));
  const lanes = Math.round(num(raw.lanes, 4, 1, 16));
  const clips = (Array.isArray(raw.clips) ? raw.clips : [])
    .filter((c) => c && typeof c.id === 'string' && ids.has(c.patternId))
    .map((c) => ({
      id: c.id,
      patternId: c.patternId,
      lane: Math.round(num(c.lane, 0, 0, lanes - 1)),
      bar: Math.round(num(c.bar, 0, 0, 9999)),
      repeat: Math.round(num(c.repeat, 1, 1, MAX_REPEAT)),
      volume: num(c.volume, 0.8, 0, 1),
      reverb: num(c.reverb, 0, 0, 1),
      transpose: Math.round(num(c.transpose, 0, -24, 24))
    }));
  const s = raw.synth || {};
  return {
    version: 1,
    bpm: Math.round(num(raw.bpm, 110, 40, 240)),
    lanes,
    synth: {
      wave: SYNTH_WAVES.includes(s.wave) ? s.wave : DEFAULT_SYNTH.wave,
      attack: num(s.attack, DEFAULT_SYNTH.attack, 0.001, 1),
      release: num(s.release, DEFAULT_SYNTH.release, 0.02, 2),
      cutoff: num(s.cutoff, DEFAULT_SYNTH.cutoff, 100, 12000),
      detune: num(s.detune, DEFAULT_SYNTH.detune, 0, 50)
    },
    instruments,
    patterns,
    clips,
    recordings: (Array.isArray(raw.recordings) ? raw.recordings : []).filter((r) => r && typeof r.name === 'string').map((r) => ({ name: r.name, fileId: typeof r.fileId === 'string' ? r.fileId : '' }))
  };
}

const clipBars = (clip, pattern) => pattern.bars * clip.repeat;

// Length of the arrangement in bars (0 when nothing is placed).
function songBars(doc) {
  const byId = new Map(doc.patterns.map((p) => [p.id, p]));
  return doc.clips.reduce((max, c) => Math.max(max, c.bar + clipBars(c, byId.get(c.patternId))), 0);
}

const stepSeconds = (bpm) => 60 / bpm / 4;

// Every note the arrangement plays, as absolute step positions:
// [{ step, len, pitch, vel, instrument, volume, reverb }], sorted by step.
function scheduleSong(doc) {
  const byId = new Map(doc.patterns.map((p) => [p.id, p]));
  const out = [];
  doc.clips.forEach((c) => {
    const p = byId.get(c.patternId);
    const steps = p.bars * STEPS_PER_BAR;
    for (let r = 0; r < c.repeat; r += 1) {
      p.notes.forEach((n) => {
        out.push({
          step: c.bar * STEPS_PER_BAR + r * steps + n.step,
          len: n.len,
          pitch: p.instrument === 'drums' ? n.pitch : n.pitch + c.transpose,
          vel: n.vel,
          instrument: p.instrument,
          volume: c.volume,
          reverb: c.reverb
        });
      });
    }
  });
  return out.sort((a, b) => a.step - b.step);
}

// One pattern on its own, for auditioning it in the pattern editor.
function schedulePattern(pattern) {
  return pattern.notes
    .map((n) => ({ step: n.step, len: n.len, pitch: n.pitch, vel: n.vel, instrument: pattern.instrument, volume: 0.8, reverb: 0 }))
    .sort((a, b) => a.step - b.step);
}

// Standard MIDI file (format 1, 96 ticks per quarter note): one track per
// built-in instrument, drums on channel 10 and samples on a separate piano track.
const GM_DRUM = { kick: 36, snare: 38, clap: 39, hat: 42, 'hat-open': 46, tom: 45 };
const GM_PROGRAM = { piano: 0, bass: 33, synth: 81 };
function songToMidi(doc) {
  const TICKS = 24; // per 16th step
  const varLen = (n) => {
    const out = [n & 0x7f];
    for (let v = n >> 7; v > 0; v >>= 7) out.unshift((v & 0x7f) | 0x80);
    return out;
  };
  const chunk = (id, bytes) => [...id.split('').map((c) => c.charCodeAt(0)), (bytes.length >>> 24) & 255, (bytes.length >>> 16) & 255, (bytes.length >>> 8) & 255, bytes.length & 255, ...bytes];
  const all = scheduleSong(doc);
  const customIds = new Set(doc.instruments.map((i) => i.id));
  const usPerBeat = Math.round(60000000 / doc.bpm);
  const tracks = [[0, 0xff, 0x51, 3, (usPerBeat >> 16) & 255, (usPerBeat >> 8) & 255, usPerBeat & 255, 0, 0xff, 0x2f, 0]];
  [...INSTRUMENTS, 'samples'].forEach((instrument, i) => {
    const notes = all.filter((n) => instrument === 'samples' ? customIds.has(n.instrument) : n.instrument === instrument);
    if (!notes.length) return;
    const ch = instrument === 'drums' ? 9 : i;
    const events = [];
    notes.forEach((n) => {
      const key = Math.min(127, Math.max(0, instrument === 'drums' ? GM_DRUM[n.pitch] : n.pitch));
      const vel = Math.max(1, Math.min(127, Math.round(n.vel * n.volume * 127)));
      events.push({ t: n.step * TICKS, bytes: [0x90 | ch, key, vel] });
      events.push({ t: (n.step + n.len) * TICKS, bytes: [0x80 | ch, key, 0] });
    });
    // Note-offs first at equal times, so a repeated note is not cut short.
    events.sort((a, b) => a.t - b.t || a.bytes[0] - b.bytes[0]);
    const bytes = instrument === 'drums' ? [] : [0, 0xc0 | ch, GM_PROGRAM[instrument] ?? GM_PROGRAM.piano];
    let last = 0;
    events.forEach((e) => {
      bytes.push(...varLen(e.t - last), ...e.bytes);
      last = e.t;
    });
    bytes.push(0, 0xff, 0x2f, 0);
    tracks.push(bytes);
  });
  const header = chunk('MThd', [0, 1, 0, tracks.length, 0, TICKS * 4]);
  return new Uint8Array([...header, ...tracks.flatMap((t) => chunk('MTrk', t))]);
}

export { songToMidi, DEFAULT_SYNTH, STEPS_PER_BAR, INSTRUMENTS, INSTRUMENT_LABELS, DRUMS, PITCH_RANGE, SYNTH_WAVES, MAX_BARS, MAX_REPEAT, MAX_SAMPLE_BYTES, SAMPLE_PITCH_RANGE, DEFAULT_ROOT_PITCH, sampleBytes, pitchName, isBlackKey, emptySong, parseSong, clipBars, songBars, stepSeconds, scheduleSong, schedulePattern };
