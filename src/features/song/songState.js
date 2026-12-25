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
const MAX_CLIP_BAR = 9999;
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

const AUTOMATION = {
  volume: [0, 1, 0.8], speed: [0.25, 4, 1], reverb: [0, 1, 0],
  detune: [-1200, 1200, 0], cutoff: [100, 12000, 4000]
};
const automationDefault = (key, clip) => clip?.[key] ?? AUTOMATION[key][2];

// `keepEmpty`: a clip's empty curve means "no ramp here", overriding one its
// segment carries.
function parseAutomation(raw, keepEmpty = false) {
  const curves = {};
  for (const [key, [min, max]] of Object.entries(AUTOMATION)) {
    if (!Array.isArray(raw?.[key])) continue;
    const points = new Map();
    for (const point of raw[key]) {
      if (!Number.isFinite(point?.t) || !Number.isFinite(point.v)) continue;
      points.set(num(point.t, 0, 0, 1), num(point.v, min, min, max));
    }
    if (points.size || (keepEmpty && !raw[key].length)) curves[key] = [...points].sort(([a], [b]) => a - b).map(([t, v]) => ({ t, v }));
  }
  return curves;
}

function evaluateCurve(points, t, fallback) {
  if (!points?.length) return fallback;
  if (t <= points[0].t) return points[0].v;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1], b = points[i];
    if (t <= b.t) return a.v + (b.v - a.v) * (t - a.t) / (b.t - a.t);
  }
  return points.at(-1).v;
}

function parseSynth(s = {}) {
  return {
    wave: SYNTH_WAVES.includes(s.wave) ? s.wave : DEFAULT_SYNTH.wave,
    attack: num(s.attack, DEFAULT_SYNTH.attack, 0.001, 1),
    release: num(s.release, DEFAULT_SYNTH.release, 0.02, 2),
    cutoff: num(s.cutoff, DEFAULT_SYNTH.cutoff, 100, 12000),
    detune: num(s.detune, DEFAULT_SYNTH.detune, 0, 50)
  };
}

function parsePattern(p, instrumentIds = INSTRUMENTS) {
  if (!p || typeof p.id !== 'string' || !instrumentIds.includes(p.instrument)) return null;
  const bars = Math.round(num(p.bars, 1, 1, MAX_BARS));
  const steps = bars * STEPS_PER_BAR;
  const notes = (Array.isArray(p.notes) ? p.notes : [])
    .filter((n) => n && (p.instrument === 'drums' ? DRUM_IDS.has(n.pitch) : Number.isFinite(n.pitch)))
    .map((n) => {
      const step = Math.round(num(n.step, 0, 0, steps - 1));
      const pitch = p.instrument.startsWith('sample-') ? Math.round(num(n.pitch, DEFAULT_ROOT_PITCH, ...SAMPLE_PITCH_RANGE)) : n.pitch;
      return { step, len: Math.round(num(n.len, 1, 1, steps - step)), pitch, vel: num(n.vel, 0.8, 0.05, 1) };
    });
  const automation = parseAutomation(p.automation);
  return { id: p.id, name: String(p.name || 'Pattern'), instrument: p.instrument, bars, notes, ...(p.synth && { synth: parseSynth(p.synth) }), ...(Object.keys(automation).length && { automation }) };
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
  const instrumentIds = [...INSTRUMENTS, ...instruments.map((i) => i.id)];
  const patterns = (Array.isArray(raw.patterns) ? raw.patterns : [])
    .map((p) => parsePattern(p, instrumentIds)).filter(Boolean);
  const ids = new Set(patterns.map((p) => p.id));
  const lanes = Math.round(num(raw.lanes, 4, 1, 16));
  const clips = (Array.isArray(raw.clips) ? raw.clips : [])
    .filter((c) => c && typeof c.id === 'string' && (ids.has(c.patternId) || (typeof c.segmentId === 'string' && c.segmentId)))
    .map((c) => {
      const automation = parseAutomation(c.automation, true);
      const snapshot = c.segmentId && parsePattern({ ...c.snapshot, id: c.segmentId });
      return {
        id: c.id,
        ...(c.segmentId ? { segmentId: c.segmentId, ...(snapshot && { snapshot }) } : { patternId: c.patternId }),
        lane: Math.round(num(c.lane, 0, 0, lanes - 1)),
        bar: Math.round(num(c.bar, 0, 0, MAX_CLIP_BAR)),
        repeat: Math.round(num(c.repeat, 1, 1, MAX_REPEAT)),
        volume: num(c.volume, 0.8, 0, 1),
        reverb: num(c.reverb, 0, 0, 1),
        transpose: Math.round(num(c.transpose, 0, -24, 24)),
        ...(Object.keys(automation).length && { automation })
      };
    });
  return {
    version: 1,
    bpm: Math.round(num(raw.bpm, 110, 40, 240)),
    lanes,
    synth: parseSynth(raw.synth || {}),
    instruments,
    patterns,
    clips,
    recordings: (Array.isArray(raw.recordings) ? raw.recordings : []).filter((r) => r && typeof r.name === 'string').map((r) => ({ name: r.name, fileId: typeof r.fileId === 'string' ? r.fileId : '' }))
  };
}

const resolveClip = (clip, patternsById, segmentsById) => clip.segmentId
  ? segmentsById?.get(clip.segmentId) || clip.snapshot
  : patternsById.get(clip.patternId);

function speedWarp(points) {
  if (!points?.length) return (t) => t;
  const edges = [{ t: 0, v: points[0].v }, ...points.filter(({ t }) => t > 0 && t < 1), { t: 1, v: points.at(-1).v }];
  return (t) => {
    let elapsed = 0;
    for (let i = 1; i < edges.length; i += 1) {
      const a = edges[i - 1], b = edges[i];
      const length = Math.min(t, b.t) - a.t;
      if (length <= 0) break;
      const slope = (b.v - a.v) / (b.t - a.t);
      elapsed += Math.abs(slope) < 1e-9 ? length / a.v : Math.log1p(slope * length / a.v) / slope;
    }
    return elapsed;
  };
}

// The ramps a placement plays: its segment's own, each replaced by the
// clip's where the clip has one.
const clipRamps = (clip, pattern) => ({ ...pattern?.automation, ...clip.automation });
const clipBars = (clip, pattern) => (pattern?.bars ?? 0) * clip.repeat * speedWarp(clipRamps(clip, pattern).speed)(1);

// Length of the arrangement in bars (0 when nothing is placed).
function songBars(doc, segmentsById) {
  const byId = new Map(doc.patterns.map((p) => [p.id, p]));
  return doc.clips.reduce((max, c) => Math.max(max, c.bar + clipBars(c, resolveClip(c, byId, segmentsById))), 0);
}

const stepSeconds = (bpm) => 60 / bpm / 4;

// Every note the arrangement plays, as absolute step positions:
// [{ step, len, pitch, vel, instrument, volume, reverb }], sorted by step.
function scheduleSong(doc, segmentsById) {
  const byId = new Map(doc.patterns.map((p) => [p.id, p]));
  const out = [];
  doc.clips.forEach((c) => {
    const p = resolveClip(c, byId, segmentsById);
    if (!p) return;
    const steps = p.bars * STEPS_PER_BAR;
    const total = steps * c.repeat;
    const ramps = clipRamps(c, p);
    const warped = !!ramps.speed?.length;
    const warp = speedWarp(ramps.speed);
    for (let r = 0; r < c.repeat; r += 1) {
      p.notes.forEach((n) => {
        const from = (r * steps + n.step) / total;
        const to = from + n.len / total;
        const start = warp(from);
        const automation = {};
        const values = {};
        for (const key of ['volume', 'reverb', 'detune', 'cutoff']) {
          const points = ramps[key];
          if (!points?.length) continue;
          const at = (t) => evaluateCurve(points, t, automationDefault(key, c));
          values[key] = at(from);
          automation[key] = [
            ...points.filter(({ t }) => t > from && t < to).map(({ t, v }) => ({ step: (warp(t) - start) * total, v })),
            { step: (warp(to) - start) * total, v: at(to) }
          ];
        }
        out.push({
          step: c.bar * STEPS_PER_BAR + (warped ? start * total : r * steps + n.step),
          len: warped ? (warp(to) - start) * total : n.len,
          pitch: p.instrument === 'drums' ? n.pitch : n.pitch + c.transpose,
          vel: n.vel,
          instrument: p.instrument,
          volume: c.volume,
          reverb: c.reverb,
          ...values,
          ...(Object.keys(automation).length && { automation }),
          ...(p.synth && { synth: p.synth })
        });
      });
    }
  });
  return out.sort((a, b) => a.step - b.step);
}

// One pattern on its own, for auditioning it, with any ramps it carries.
function schedulePattern(pattern) {
  if (pattern.automation) return scheduleSong({ patterns: [pattern], clips: [{ patternId: pattern.id, bar: 0, repeat: 1, volume: 0.8, reverb: 0, transpose: 0 }] });
  return pattern.notes
    .map((n) => ({ step: n.step, len: n.len, pitch: n.pitch, vel: n.vel, instrument: pattern.instrument, volume: 0.8, reverb: 0, ...(pattern.synth && { synth: pattern.synth }) }))
    .sort((a, b) => a.step - b.step);
}
const patternSteps = (pattern) => clipBars({ repeat: 1 }, pattern) * STEPS_PER_BAR;

// Standard MIDI file (format 1, 96 ticks per quarter note): one track per
// built-in instrument, drums on channel 10 and samples on a separate piano track.
const GM_DRUM = { kick: 36, snare: 38, clap: 39, hat: 42, 'hat-open': 46, tom: 45 };
const GM_PROGRAM = { piano: 0, bass: 33, synth: 81 };
function songToMidi(doc, segmentsById) {
  const TICKS = 24; // per 16th step
  const varLen = (n) => {
    const out = [n & 0x7f];
    for (let v = n >> 7; v > 0; v >>= 7) out.unshift((v & 0x7f) | 0x80);
    return out;
  };
  const chunk = (id, bytes) => [...id.split('').map((c) => c.charCodeAt(0)), (bytes.length >>> 24) & 255, (bytes.length >>> 16) & 255, (bytes.length >>> 8) & 255, bytes.length & 255, ...bytes];
  const all = scheduleSong(doc, segmentsById);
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
      const start = Math.round(n.step * TICKS);
      events.push({ t: start, bytes: [0x90 | ch, key, vel] });
      events.push({ t: Math.max(start + 1, Math.round((n.step + n.len) * TICKS)), bytes: [0x80 | ch, key, 0] });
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

const GM_DRUM_IMPORT = new Map([
  ...Object.entries(GM_DRUM).map(([id, key]) => [key, id]),
  [35, 'kick'], [37, 'snare'], [40, 'snare'], [44, 'hat'],
  ...[49, 51, 52, 55, 57].map((key) => [key, 'hat-open']),
  ...[41, 43, 47, 48, 50].map((key) => [key, 'tom'])
]);

function midiReader(bytes) {
  let offset = 0;
  const take = (length) => {
    const end = offset + length;
    if (end > bytes.length) throw new Error('Truncated MIDI data');
    const part = bytes.subarray(offset, end);
    offset = end;
    return part;
  };
  const read = (length) => {
    if (offset + length > bytes.length) throw new Error('Truncated MIDI data');
    let value = 0;
    for (let i = 0; i < length; i += 1) value = value * 256 + bytes[offset++];
    return value;
  };
  const varLen = () => {
    let value = 0;
    for (let i = 0; i < 4; i += 1) {
      const byte = read(1);
      value = value * 128 + (byte & 0x7f);
      if (byte < 0x80) return value;
    }
    throw new Error('Invalid MIDI variable-length value');
  };
  return { take, read, varLen, peek: () => bytes[offset], done: () => offset === bytes.length };
}

function readMidiTrack(bytes, setTempo) {
  const track = midiReader(bytes);
  const channels = new Map();
  const active = new Map();
  const programs = new Uint8Array(16);
  let name = '';
  let tick = 0;
  let running = 0;
  while (!track.done()) {
    tick += track.varLen();
    const status = track.peek() >= 0x80 ? track.read(1) : running;
    if (!status) throw new Error(track.done() ? 'Truncated MIDI event' : 'Invalid MIDI running status');
    if (status >= 0xf0) {
      running = 0;
      if (status === 0xff) {
        const type = track.read(1);
        const data = track.take(track.varLen());
        if (type === 0x2f) {
          if (data.length) throw new Error('Invalid MIDI end-of-track event');
          return { name, channels };
        }
        if (type === 0x03 && !name) name = new TextDecoder().decode(data).replace(/\0/g, '').trim();
        if (type === 0x51) {
          const tempo = data[0] * 65536 + data[1] * 256 + data[2];
          if (data.length !== 3 || !tempo) throw new Error('Invalid MIDI tempo event');
          setTempo(tick, tempo);
        }
      } else if (status === 0xf0 || status === 0xf7) track.take(track.varLen());
      else throw new Error('Invalid MIDI event status');
      continue;
    }
    running = status;
    const type = status >> 4;
    const channel = status & 15;
    const a = track.read(1);
    const b = type === 0xc || type === 0xd ? 0 : track.read(1);
    if (a >= 128 || b >= 128) throw new Error('Invalid MIDI channel data');
    if (type === 0xc) programs[channel] = a;
    if (type !== 0x8 && type !== 0x9) continue;
    const key = channel * 128 + a;
    if (type === 0x9 && b) {
      if (!channels.has(channel)) channels.set(channel, { program: programs[channel], notes: [] });
      const note = { tick, pitch: a, velocity: b };
      channels.get(channel).notes.push(note);
      if (!active.has(key)) active.set(key, { notes: [], next: 0 });
      active.get(key).notes.push(note);
    } else if (active.has(key)) {
      const pending = active.get(key);
      pending.notes[pending.next++].end = tick;
      if (pending.next === pending.notes.length) active.delete(key);
    }
  }
  throw new Error('Truncated MIDI track: missing end-of-track event');
}

function midiToSong(bytes) {
  if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
  if (!(bytes instanceof Uint8Array)) throw new Error('Expected MIDI file bytes');
  const reader = midiReader(bytes);
  if (bytes.length < 4 || reader.read(4) !== 0x4d546864) throw new Error('Invalid MIDI header: expected MThd');
  const headerLength = reader.read(4);
  if (headerLength < 6) throw new Error('Invalid MIDI header length');
  const header = midiReader(reader.take(headerLength));
  const format = header.read(2);
  const trackCount = header.read(2);
  const division = header.read(2);
  if (format > 2 || !trackCount || (format === 0 && trackCount !== 1) || !division) throw new Error('Invalid MIDI header fields');
  if (division & 0x8000) throw new Error('MIDI SMPTE timecode division is not supported');

  const doc = emptySong();
  const ticksPerStep = division / 4;
  const patternSteps = MAX_BARS * STEPS_PER_BAR;
  const counts = {};
  let lane = 0;
  let tempoTick = Infinity;
  for (let i = 0; i < trackCount;) {
    const id = reader.read(4);
    const track = reader.take(reader.read(4));
    if (id !== 0x4d54726b) continue;
    i += 1;
    const { name, channels } = readMidiTrack(track, (tick, tempo) => {
      if (tick >= tempoTick) return;
      tempoTick = tick;
      doc.bpm = num(Math.round(60000000 / tempo), 110, 40, 240);
    });
    for (const [channel, { program, notes }] of channels) {
      if (lane >= 16) break;
      const instrument = channel === 9 ? 'drums' : program >= 32 && program <= 39 ? 'bass' : program >= 80 && program <= 103 ? 'synth' : 'piano';
      const firstBar = Math.floor(Math.round(notes[0].tick / ticksPerStep) / STEPS_PER_BAR);
      const firstStep = firstBar * STEPS_PER_BAR;
      const windows = new Map();
      for (const { tick, end, pitch, velocity } of notes) {
        let step = Math.round(tick / ticksPerStep) - firstStep;
        let len = end === undefined ? 1 : Math.max(1, Math.round((end - tick) / ticksPerStep));
        while (len > 0) {
          const window = Math.floor(step / patternSteps);
          if (firstBar + window * MAX_BARS > MAX_CLIP_BAR) throw new Error('MIDI exceeds the song timeline limit');
          if (!windows.has(window)) windows.set(window, { bars: 1, notes: [] });
          const pattern = windows.get(window);
          const localStep = step % patternSteps;
          const localLen = Math.min(len, patternSteps - localStep);
          pattern.notes.push({ step: localStep, len: localLen, pitch: instrument === 'drums' ? GM_DRUM_IMPORT.get(pitch) || 'snare' : pitch, vel: Math.max(0.05, velocity / 127) });
          pattern.bars = Math.max(pattern.bars, Math.ceil((localStep + localLen) / STEPS_PER_BAR));
          step += localLen;
          len -= localLen;
        }
      }
      const sorted = [...windows].sort(([a], [b]) => a - b);
      for (const [window, pattern] of sorted) {
        const n = counts[instrument] = (counts[instrument] || 0) + 1;
        const id = `midi-pattern-${doc.patterns.length + 1}`;
        doc.patterns.push({ id, name: name || `${INSTRUMENT_LABELS[instrument]} ${n}`, instrument, ...pattern });
        doc.clips.push({ id: `midi-clip-${doc.clips.length + 1}`, patternId: id, lane, bar: firstBar + window * MAX_BARS, repeat: 1, volume: 1, reverb: 0, transpose: 0 });
      }
      lane += 1;
    }
  }
  if (!lane) throw new Error('The MIDI file contains no notes');
  doc.lanes = Math.max(doc.lanes, lane);
  return doc;
}

export { songToMidi, midiToSong, DEFAULT_SYNTH, STEPS_PER_BAR, INSTRUMENTS, INSTRUMENT_LABELS, DRUMS, PITCH_RANGE, SYNTH_WAVES, MAX_BARS, MAX_REPEAT, MAX_SAMPLE_BYTES, SAMPLE_PITCH_RANGE, DEFAULT_ROOT_PITCH, sampleBytes, pitchName, isBlackKey, emptySong, parseSong, parsePattern, parseSynth, AUTOMATION, automationDefault, parseAutomation, evaluateCurve, resolveClip, clipRamps, clipBars, songBars, stepSeconds, scheduleSong, schedulePattern, patternSteps };
