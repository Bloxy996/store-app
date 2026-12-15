// ---------------------------------------------------------------------------
// Monophonic audio -> notes, for turning a hummed or sung recording into a
// pattern in the MIDI editor (features/song/). Hand-rolled rather than a
// library: one voice at a time only needs a pitch per short window, which
// the YIN difference function gives in ~40 lines.
//
//   detectPitches(samples, sampleRate) -> [{ time, midi | null }]  one per hop
//   pitchesToNotes(frames, bpm)        -> [{ step, len, pitch }]   16th steps
// ---------------------------------------------------------------------------
const WINDOW = 2048;
const HOP = 512;
const MIN_HZ = 70;
const MAX_HZ = 1000;
const YIN_THRESHOLD = 0.15;
const SILENCE_RMS = 0.01;

function detectPitches(samples, sampleRate) {
  const minLag = Math.floor(sampleRate / MAX_HZ);
  const maxLag = Math.min(Math.floor(sampleRate / MIN_HZ), WINDOW / 2 - 1);
  const half = WINDOW / 2;
  const diff = new Float32Array(maxLag + 1);
  const frames = [];
  for (let start = 0; start + WINDOW <= samples.length; start += HOP) {
    const time = start / sampleRate;
    let energy = 0;
    for (let i = 0; i < WINDOW; i += 1) energy += samples[start + i] ** 2;
    if (Math.sqrt(energy / WINDOW) < SILENCE_RMS) {
      frames.push({ time, midi: null });
      continue;
    }
    // Cumulative-mean-normalized difference (YIN steps 2 and 3).
    let running = 0;
    let lag = -1;
    for (let tau = 1; tau <= maxLag; tau += 1) {
      let sum = 0;
      for (let i = 0; i < half; i += 1) {
        const d = samples[start + i] - samples[start + i + tau];
        sum += d * d;
      }
      running += sum;
      diff[tau] = running ? (sum * tau) / running : 1;
    }
    for (let tau = minLag; tau <= maxLag; tau += 1) {
      if (diff[tau] < YIN_THRESHOLD) {
        while (tau + 1 <= maxLag && diff[tau + 1] < diff[tau]) tau += 1;
        lag = tau;
        break;
      }
    }
    if (lag === -1) {
      frames.push({ time, midi: null });
      continue;
    }
    // Parabolic interpolation around the dip for sub-sample accuracy.
    const a = diff[lag - 1] ?? diff[lag];
    const b = diff[lag];
    const c = diff[lag + 1] ?? diff[lag];
    const shift = a + c - 2 * b ? (a - c) / (2 * (a + c - 2 * b)) : 0;
    const hz = sampleRate / (lag + shift);
    frames.push({ time, midi: 69 + 12 * Math.log2(hz / 440) });
  }
  return frames;
}

// Quantize to 16th-note steps at `bpm`: each step takes the most common
// rounded pitch among its frames, and equal neighbours join into one note.
// The first sounded step becomes step 0.
function pitchesToNotes(frames, bpm) {
  const stepSec = 60 / bpm / 4;
  const perStep = new Map();
  frames.forEach((f) => {
    if (f.midi === null) return;
    const step = Math.floor(f.time / stepSec);
    const pitch = Math.round(f.midi);
    const votes = perStep.get(step) || new Map();
    votes.set(pitch, (votes.get(pitch) || 0) + 1);
    perStep.set(step, votes);
  });
  const framesPerStep = frames.length > 1 ? stepSec / (frames[1].time - frames[0].time) : 1;
  const steps = [...perStep.entries()]
    .map(([step, votes]) => {
      const [pitch, count] = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
      return { step, pitch, count };
    })
    // A step needs voiced frames for at least a third of its length.
    .filter((s) => s.count >= Math.max(1, framesPerStep / 3))
    .sort((a, b) => a.step - b.step);
  if (!steps.length) return [];
  const first = steps[0].step;
  const notes = [];
  steps.forEach((s) => {
    const last = notes[notes.length - 1];
    if (last && last.pitch === s.pitch && last.step + last.len === s.step - first) last.len += 1;
    else notes.push({ step: s.step - first, len: 1, pitch: s.pitch });
  });
  return notes;
}

// Mono samples at about 16 kHz from a decoded AudioBuffer: plenty for a
// voice, and far less work for detectPitches than the full rate.
function monoForPitch(buffer, maxSeconds = 60) {
  const factor = Math.max(1, Math.floor(buffer.sampleRate / 16000));
  const src = buffer.getChannelData(0);
  const len = Math.floor(Math.min(src.length, maxSeconds * buffer.sampleRate) / factor);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i += 1) {
    let sum = 0;
    for (let j = 0; j < factor; j += 1) sum += src[i * factor + j];
    out[i] = sum / factor;
  }
  return { samples: out, sampleRate: buffer.sampleRate / factor };
}

export { detectPitches, pitchesToNotes, monoForPitch };
