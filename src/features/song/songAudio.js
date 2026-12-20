import { stepSeconds } from './songState.js';

// ---------------------------------------------------------------------------
// Web Audio engine for the MIDI editor. Built-in piano, bass and synth use oscillators
// through a low-pass filter and an envelope; drums are noise and pitch
// sweeps. Playback uses the usual look-ahead scheduler: a timer wakes every
// 25 ms and schedules the notes that start in the next 120 ms on the audio
// clock, so timing does not depend on the timer's own jitter.
// ---------------------------------------------------------------------------
const LOOKAHEAD_S = 0.12;
const TICK_MS = 25;
const midiHz = (p) => 440 * 2 ** ((p - 69) / 12);
const SAMPLE_RELEASE = 0.015;

async function decodeSample(bytes) {
  const OfflineContext = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const buffer = await new OfflineContext(1, 1, 44100).decodeAudioData(bytes);
  if (buffer.duration > 10) throw new Error('Choose a sample no longer than 10 seconds.');
  return buffer;
}

function createSongAudio() {
  let ctx = null;
  let master = null;
  let reverb = null;
  let noise = null;
  let timer = null;
  let previewBus = null;
  let tail = null;
  let run = null; // { notes, i, t0, bpm, totalSteps, loop, onEnd }

  const ensure = () => {
    if (ctx) return ctx;
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createDynamicsCompressor();
    master.connect(ctx.destination);
    // Reverb: a convolver fed with two seconds of decaying noise.
    const len = ctx.sampleRate * 2;
    const impulse = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch += 1) {
      const d = impulse.getChannelData(ch);
      for (let i = 0; i < len; i += 1) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2.5;
    }
    reverb = ctx.createConvolver();
    reverb.buffer = impulse;
    reverb.connect(master);
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const nd = noise.getChannelData(0);
    for (let i = 0; i < nd.length; i += 1) nd[i] = Math.random() * 2 - 1;
    return ctx;
  };

  // Every note goes through a bus, so Stop can silence the ones already
  // scheduled or still sounding.
  const makeBus = () => {
    const dry = ctx.createGain();
    const wet = ctx.createGain();
    dry.connect(master);
    wet.connect(reverb);
    return { dry, wet };
  };
  const closeBus = (b) => {
    [b.dry, b.wet].forEach((g) => g.gain.setTargetAtTime(0, ctx.currentTime, 0.015));
    setTimeout(() => [b.dry, b.wet].forEach((g) => g.disconnect()), 200);
  };

  // A gain that feeds the bus and, by `wet`, its reverb send.
  const output = (level, wet, bus) => {
    const g = ctx.createGain();
    g.gain.value = level;
    g.connect(bus.dry);
    if (wet > 0) {
      const send = ctx.createGain();
      send.gain.value = wet;
      g.connect(send);
      send.connect(bus.wet);
    }
    return g;
  };

  const tone = (out, t, dur, { type, freq, detune = 0, attack = 0.005, release = 0.15, cutoff = 4000, peak = 0.5, sustain = 0.6, sweepTo = null }) => {
    const env = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(peak, t + attack);
    env.gain.linearRampToValueAtTime(peak * sustain, t + attack + Math.max(0.01, dur * 0.5));
    env.gain.setValueAtTime(peak * sustain, t + Math.max(attack, dur));
    env.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(attack, dur) + release);
    filter.connect(env);
    env.connect(out);
    const stop = t + Math.max(attack, dur) + release + 0.05;
    (detune ? [-detune, detune] : [0]).forEach((cents) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      if (sweepTo) osc.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
      osc.detune.value = cents;
      osc.connect(filter);
      osc.start(t);
      osc.stop(stop);
    });
  };

  const burst = (out, t, dur, { highpass = 0, bandpass = 0, peak = 0.5 }) => {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = bandpass ? 'bandpass' : 'highpass';
    filter.frequency.value = bandpass || highpass;
    const env = ctx.createGain();
    env.gain.setValueAtTime(peak, t);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(env);
    env.connect(out);
    src.start(t);
    src.stop(t + dur + 0.02);
  };

  const drum = (out, id, t) => {
    if (id === 'kick') tone(out, t, 0.12, { type: 'sine', freq: 150, sweepTo: 45, release: 0.12, peak: 1, sustain: 0.8 });
    else if (id === 'snare') {
      burst(out, t, 0.18, { highpass: 1200, peak: 0.6 });
      tone(out, t, 0.06, { type: 'triangle', freq: 190, sweepTo: 120, release: 0.08, peak: 0.5 });
    } else if (id === 'hat') burst(out, t, 0.05, { highpass: 7000, peak: 0.35 });
    else if (id === 'hat-open') burst(out, t, 0.3, { highpass: 6500, peak: 0.3 });
    else if (id === 'clap') [0, 0.012, 0.024].forEach((d) => burst(out, t + d, 0.12, { bandpass: 1500, peak: 0.45 }));
    else if (id === 'tom') tone(out, t, 0.18, { type: 'sine', freq: 180, sweepTo: 90, release: 0.15, peak: 0.8, sustain: 0.7 });
  };

  // Play one note at audio time `t` for `dur` seconds.
  const playNote = (n, t, dur, synth, samples, bus) => {
    const sample = samples?.get(n.instrument);
    if (n.instrument.startsWith('sample-')) {
      if (!sample?.buffer) return;
      const src = ctx.createBufferSource();
      src.buffer = sample.buffer;
      const rate = 2 ** ((n.pitch - sample.rootPitch) / 12);
      src.playbackRate.value = rate;
      const end = t + Math.min(dur, src.buffer.duration / rate);
      const env = ctx.createGain();
      env.gain.setValueAtTime(1, Math.max(t, end - SAMPLE_RELEASE));
      env.gain.linearRampToValueAtTime(0, end);
      src.connect(env);
      env.connect(output(n.volume * n.vel, n.reverb, bus));
      src.start(t);
      src.stop(end);
      return;
    }
    const out = output(n.volume * n.vel, n.reverb, bus);
    if (n.instrument === 'drums') return drum(out, n.pitch, t);
    const freq = midiHz(n.pitch);
    if (n.instrument === 'piano') {
      tone(out, t, Math.min(dur, 1.2), { type: 'triangle', freq, detune: 3, release: 0.35, cutoff: Math.min(9000, freq * 6), peak: 0.45, sustain: 0.35 });
      return tone(out, t, 0.05, { type: 'sine', freq: freq * 2, release: 0.1, peak: 0.12, sustain: 0.3 });
    }
    if (n.instrument === 'bass') return tone(out, t, dur, { type: 'sawtooth', freq, release: 0.08, cutoff: Math.min(900, freq * 5), peak: 0.6, sustain: 0.8 });
    return tone(out, t, dur, { type: synth.wave, freq, detune: synth.detune, attack: synth.attack, release: synth.release, cutoff: synth.cutoff, peak: 0.35, sustain: 0.75 });
  };

  // `finished`: the song reached its end, so let the last notes ring out.
  const stop = (finished = false) => {
    if (timer) clearInterval(timer);
    timer = null;
    const ended = run;
    run = null;
    // A finished song's bus stays open as `tail` until the next play or Stop.
    if (tail) closeBus(tail);
    tail = ended && finished === true ? ended.bus : null;
    if (ended && !tail) closeBus(ended.bus);
    if (ended?.onEnd) ended.onEnd();
  };

  const tick = () => {
    if (!run) return;
    const sec = stepSeconds(run.bpm);
    const horizon = ctx.currentTime + LOOKAHEAD_S;
    for (;;) {
      if (run.i >= run.notes.length) {
        const end = run.t0 + run.totalSteps * sec;
        if (!run.loop) {
          if (ctx.currentTime >= end) stop(true);
          return;
        }
        if (end > horizon) return;
        run.t0 = end;
        run.firstStep = 0;
        run.i = 0;
        if (!run.notes.length) return;
      }
      const n = run.notes[run.i];
      const t = run.t0 + n.step * sec;
      if (t > horizon) return;
      if (n.step < run.totalSteps) playNote(n, Math.max(t, ctx.currentTime), n.len * sec, run.synth, run.samples, run.bus);
      run.i += 1;
    }
  };

  return {
    // `notes` from scheduleSong / schedulePattern; `fromStep` skips ahead.
    play({ notes, bpm, totalSteps, loop, synth, samples, fromStep = 0, onEnd }) {
      ensure();
      if (ctx.state === 'suspended') ctx.resume();
      stop();
      const start = fromStep >= totalSteps ? 0 : fromStep;
      const sec = stepSeconds(bpm);
      const startAt = ctx.currentTime + 0.06;
      run = { bus: makeBus(), notes, bpm, totalSteps, loop, synth, samples, onEnd, firstStep: start, i: notes.findIndex((n) => n.step >= start), t0: startAt - start * sec };
      if (run.i === -1) run.i = notes.length;
      for (let i = 0; i < run.i; i += 1) {
        const n = notes[i];
        const remaining = n.step + n.len - start;
        if (remaining > 0 && n.instrument !== 'drums') playNote(n, startAt, remaining * sec, synth, samples, run.bus);
      }
      timer = setInterval(tick, TICK_MS);
      tick();
    },
    stop,
    // Current position in steps (fractional), or null when stopped.
    position() {
      if (!run) return null;
      return Math.max(run.firstStep, (ctx.currentTime - run.t0) / stepSeconds(run.bpm));
    },
    // A single note right now, for feedback when one is placed.
    preview(note, synth, samples) {
      ensure();
      if (ctx.state === 'suspended') ctx.resume();
      playNote({ volume: 0.8, reverb: 0, vel: 0.8, ...note }, ctx.currentTime + 0.01, 0.25, synth, samples, (previewBus ||= makeBus()));
    },
    async decode(blob) {
      ensure();
      return ctx.decodeAudioData(await blob.arrayBuffer());
    },
    dispose() {
      stop();
      if (ctx) ctx.close();
      ctx = null;
      previewBus = null;
      tail = null;
    }
  };
}

export { createSongAudio, decodeSample };
