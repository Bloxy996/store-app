import { useEffect, useMemo, useRef, useState } from 'react';

import { IconDownload, IconPlus, IconRedo, IconTrash, IconUndo, IconUpload, IconX } from '../../components/icons.jsx';
import { driveGetFileBlob, isProxy } from '../../lib/driveApi.js';
import { detectPitches, monoForPitch, pitchesToNotes } from '../../lib/pitchDetect.js';
import { newId, useDiagramDoc } from '../diagram/useDiagram.js';
import { createSongAudio, decodeSample } from './songAudio.js';
import { AutomationCurveEditor, AutomationPreview } from './AutomationCurveEditor.jsx';
import { SegmentPicker } from './SegmentsView.jsx';
import { DEFAULT_ROOT_PITCH, DEFAULT_SYNTH, DRUMS, INSTRUMENTS, INSTRUMENT_LABELS, MAX_BARS, MAX_REPEAT, MAX_SAMPLE_BYTES, PITCH_RANGE, SAMPLE_PITCH_RANGE, STEPS_PER_BAR, SYNTH_WAVES, clipBars, isBlackKey, midiToSong, parsePattern, parseSong, pitchName, resolveClip, sampleBytes, schedulePattern, scheduleSong, songBars, songToMidi } from './songState.js';
import { encodeSample, useSongSamples } from './useSongSamples.js';
import '../diagram/diagram.css';
import './song.css';

// ---------------------------------------------------------------------------
// MIDI editor (.song).
//   - Arrangement (top): lanes of blocks. Pick a pattern, click an empty
//     spot to place a block; drag a block to move it, drag its right edge
//     to repeat it. A selected block shows its own volume, reverb,
//     transpose and repeat.
//   - Pattern (bottom): a step grid for the selected pattern. Click to add
//     a note (drag right for a longer one), click a note to remove it.
//   - Takes: record the microphone or load an audio file; the audio is
//     saved next to the song, and "To notes" turns it into a pattern.
// ---------------------------------------------------------------------------
const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
const BAR_W = coarse ? 34 : 28;
const LANE_H = coarse ? 34 : 24;
const STEP_W = coarse ? 24 : 18;
const ROW_H = coarse ? 22 : 14;
const KEY_W = 52;
const [MIN_SAMPLE_PITCH, MAX_SAMPLE_PITCH] = SAMPLE_PITCH_RANGE;

const rowsFor = ({ instrument, notes }) => {
  if (instrument === 'drums') return DRUMS.map((d) => ({ pitch: d.id, label: d.label }));
  let [lo, hi] = PITCH_RANGE[instrument] || SAMPLE_PITCH_RANGE;
  for (const { pitch } of notes) {
    if (!Number.isInteger(pitch) || pitch < MIN_SAMPLE_PITCH || pitch > MAX_SAMPLE_PITCH) continue;
    lo = Math.min(lo, pitch);
    hi = Math.max(hi, pitch);
  }
  const rows = [];
  for (let p = hi; p >= lo; p -= 1) rows.push({ pitch: p, label: pitchName(p), black: isBlackKey(p) });
  return rows;
};
const instrumentClass = (instrument) => INSTRUMENTS.includes(instrument) ? `song-${instrument}` : 'song-sample';

function Slider({ label, value, min, max, step, onChange, format }) {
  return (
    <label className="song-field">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="song-field-value">{format ? format(value) : value}</span>
    </label>
  );
}

// A number box that applies its value on Enter or when left, not per
// keystroke (typing "16" must not pass through "1").
function NumField({ value, min, max, onCommit }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const apply = () => {
    const n = Math.round(Number(text));
    const next = text.trim() === '' || Number.isNaN(n) ? value : Math.min(max, Math.max(min, n));
    setText(String(next));
    if (next !== value) onCommit(next);
  };
  return <input className="song-num" data-dirty={text !== String(value) ? '' : undefined} type="number" min={min} max={max} value={text} onChange={(e) => setText(e.target.value)} onBlur={apply} onKeyDown={(e) => e.key === 'Enter' && apply()} />;
}

function SongEditorView({ file, content, onChange, loading, handlers }) {
  const { doc, preview, commit, undo, redo, canUndo, canRedo } = useDiagramDoc(content, onChange, parseSong, loading);
  // The latest doc, for work that finishes after an await.
  const docRef = useRef(doc);
  docRef.current = doc;
  const audioRef = useRef(null);
  if (!audioRef.current) audioRef.current = createSongAudio();
  const audio = audioRef.current;
  const [patternId, setPatternId] = useState(null);
  const [segmentId, setSegmentId] = useState('');
  const [libraryError, setLibraryError] = useState('');
  const [savingSegment, setSavingSegment] = useState(false);
  const [clipId, setClipId] = useState(null);
  const [playing, setPlaying] = useState(null); // 'song' | 'pattern' | null
  const [loop, setLoop] = useState(true);
  const [head, setHead] = useState(null); // playhead, in steps
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState('');
  const [takeUrl, setTakeUrl] = useState(null); // { name, url } being played
  const recorder = useRef(null);
  const takeBlobs = useRef(new Map()); // take name -> Blob, for this session
  const drag = useRef(null);
  const gridRef = useRef(null);
  const fileInput = useRef(null);
  const midiInput = useRef(null);
  const sampleInput = useRef(null);
  const [sampleBusy, setSampleBusy] = useState(false);
  const [sampleError, setSampleError] = useState('');
  const [pendingSample, setPendingSample] = useState(null);
  const [dragging, setDragging] = useState(false);
  const { samples, remember } = useSongSamples(doc.instruments);

  const pattern = doc.patterns.find((p) => p.id === patternId) || doc.patterns[0] || null;
  const customInstrument = doc.instruments.find((i) => i.id === pattern?.instrument);
  const clip = doc.clips.find((c) => c.id === clipId) || null;
  const patternsById = useMemo(() => new Map(doc.patterns.map((p) => [p.id, p])), [doc.patterns]);
  const library = handlers?.segments;
  const segmentsById = useMemo(() => new Map(library?.items.map((item) => [item.id, item])), [library?.items]);
  const selectedSegment = segmentsById.get(segmentId);
  const clipPattern = clip && resolveClip(clip, patternsById, segmentsById);
  const totalBars = songBars(doc, segmentsById);
  // At least a window's width of bars, so the grid never stops short of the pane.
  const shownBars = Math.max(16, Math.ceil(totalBars) + 8, Math.ceil(window.innerWidth / BAR_W));
  const rows = useMemo(() => (pattern ? rowsFor(pattern) : []), [pattern]);
  const canSaveAudio = !!handlers?.token && !isProxy(handlers.token) && !!file.parents?.[0];

  useEffect(() => () => audio.dispose(), [audio]);

  // Playhead.
  useEffect(() => {
    if (!playing) return undefined;
    let raf = 0;
    const tick = () => {
      setHead(audio.position());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, audio]);

  const start = (mode, fromStep = 0) => {
    const forSong = mode === 'song';
    if (!forSong && !pattern) return;
    const totalSteps = (forSong ? totalBars : pattern.bars) * STEPS_PER_BAR;
    if (!totalSteps) return;
    audio.play({
      notes: forSong ? scheduleSong(doc, segmentsById) : schedulePattern(pattern),
      bpm: doc.bpm,
      totalSteps,
      loop,
      synth: doc.synth,
      samples,
      fromStep,
      onEnd: () => {
        setPlaying(null);
        setHead(null);
      }
    });
    setPlaying(mode);
  };
  const stop = () => audio.stop();

  // Edits made while playing are heard on the next pass: restart in place.
  const liveKey = useRef(null);
  const playbackSource = playing === 'song' ? doc : pattern;
  const playbackKey = useMemo(() => ({ playbackSource, samples, segmentsById }), [playbackSource, samples, segmentsById]);
  useEffect(() => {
    if (!playing) {
      liveKey.current = null;
      return;
    }
    const key = playbackKey;
    if (liveKey.current && liveKey.current !== key) {
      const total = (playing === 'song' ? totalBars : pattern?.bars || 0) * STEPS_PER_BAR;
      const at = audio.position() || 0;
      if (total) start(playing, at % total);
      else stop();
    }
    liveKey.current = key;
  }, [playbackKey, playing, loop]); // eslint-disable-line react-hooks/exhaustive-deps

  const previewPitch = (pitch) => audio.preview({ instrument: pattern.instrument, pitch }, doc.synth, samples);

  const setPattern = (id, change) => commit({ ...doc, patterns: doc.patterns.map((p) => (p.id === id ? { ...p, ...change(p) } : p)) });
  const setClip = (id, change) => commit({ ...doc, clips: doc.clips.map((c) => (c.id === id ? { ...c, ...change } : c)) });

  const addPattern = (instrument, extra = {}) => {
    const id = newId('pat');
    const now = docRef.current;
    const count = now.patterns.filter((p) => p.instrument === instrument).length + 1;
    const label = INSTRUMENT_LABELS[instrument] || now.instruments.find((i) => i.id === instrument)?.name;
    if (!label) return;
    commit({ ...now, patterns: [...now.patterns, { id, name: `${label} ${count}`, instrument, bars: 1, notes: [], ...extra }] }, now);
    setPatternId(id);
    setSegmentId('');
    return id;
  };
  const deletePattern = () => {
    if (!pattern) return;
    const used = doc.clips.filter((c) => c.patternId === pattern.id).length;
    if (used && !window.confirm(`Delete "${pattern.name}" and its ${used} block${used === 1 ? '' : 's'} on the timeline?`)) return;
    commit({ ...doc, patterns: doc.patterns.filter((p) => p.id !== pattern.id), clips: doc.clips.filter((c) => c.patternId !== pattern.id) });
    setPatternId(null);
  };
  const duplicatePattern = () => {
    if (!pattern) return;
    const id = newId('pat');
    commit({ ...doc, patterns: [...doc.patterns, { ...pattern, id, name: `${pattern.name} copy`, notes: pattern.notes.map((n) => ({ ...n })) }] });
    setPatternId(id);
  };
  const setBars = (bars) => {
    const steps = bars * STEPS_PER_BAR;
    setPattern(pattern.id, (p) => ({ bars, notes: p.notes.filter((n) => n.step < steps).map((n) => ({ ...n, len: Math.min(n.len, steps - n.step) })) }));
  };

  // --- Arrangement ---------------------------------------------------------
  const laneAt = (e, el) => {
    const r = el.getBoundingClientRect();
    return {
      bar: Math.max(0, Math.floor((e.clientX - r.left) / BAR_W)),
      lane: Math.min(doc.lanes - 1, Math.max(0, Math.floor((e.clientY - r.top) / LANE_H)))
    };
  };
  const placeClip = (at) => {
    setClipId(null);
    if (!pattern && !selectedSegment) return;
    const id = newId('clip');
    const source = selectedSegment ? { segmentId: selectedSegment.id, snapshot: parsePattern(selectedSegment) } : { patternId: pattern.id };
    commit({ ...doc, clips: [...doc.clips, { id, ...source, lane: at.lane, bar: at.bar, repeat: 1, volume: 0.8, reverb: 0, transpose: 0 }] });
    setClipId(id);
  };
  const onArrangeDown = (e) => {
    if (e.button) return;
    const el = e.currentTarget;
    const target = e.target.closest('[data-clip]');
    const at = laneAt(e, el);
    if (!target) {
      // Touch: wait for the release (a swipe that scrolls is cancelled).
      if (e.pointerType === 'touch') {
        drag.current = { kind: 'tap', run: () => placeClip(at) };
        setDragging(true);
      }
      else placeClip(at);
      return;
    }
    const c = doc.clips.find((x) => x.id === target.dataset.clip);
    setClipId(c.id);
    if (c.patternId) { setPatternId(c.patternId); setSegmentId(''); }
    el.setPointerCapture(e.pointerId);
    drag.current = { kind: e.target.dataset.resize ? 'resize' : 'move', id: c.id, from: doc, offset: at.bar - c.bar, el };
    setDragging(true);
  };
  const onArrangeMove = (e) => {
    const d = drag.current;
    if (!d || (d.kind !== 'move' && d.kind !== 'resize')) return;
    const at = laneAt(e, d.el);
    const c = d.from.clips.find((x) => x.id === d.id);
    const p = resolveClip(c, patternsById, segmentsById);
    const width = clipBars({ ...c, repeat: 1 }, p) || 1;
    const change = d.kind === 'move' ? { bar: Math.max(0, at.bar - d.offset), lane: at.lane } : { repeat: Math.min(MAX_REPEAT, Math.max(1, Math.ceil((at.bar + 1 - c.bar) / width))) };
    d.next = { ...d.from, clips: d.from.clips.map((x) => (x.id === d.id ? { ...x, ...change } : x)) };
    preview(d.next);
  };
  const finishDrag = () => {
    const d = drag.current;
    drag.current = null;
    setDragging(false);
    return d;
  };
  const onArrangeUp = () => {
    const d = finishDrag();
    if (d?.kind === 'tap') d.run();
    else if (d?.next) commit(d.next, d.from);
  };
  // A cancelled touch (the browser took it for scrolling) changes nothing.
  const onPointerCancel = () => {
    const d = finishDrag();
    if (d?.from) preview(d.from);
  };

  // --- Pattern grid --------------------------------------------------------
  const cellAt = (e, el) => {
    const r = el.getBoundingClientRect();
    return {
      step: Math.min(pattern.bars * STEPS_PER_BAR - 1, Math.max(0, Math.floor((e.clientX - r.left) / STEP_W))),
      row: Math.min(rows.length - 1, Math.max(0, Math.floor((e.clientY - r.top) / ROW_H)))
    };
  };
  const onGridDown = (e) => {
    if (e.button || !pattern) return;
    const el = e.currentTarget;
    const { step, row } = cellAt(e, el);
    const pitch = rows[row].pitch;
    const hit = pattern.notes.find((n) => n.pitch === pitch && step >= n.step && step < n.step + n.len);
    const note = { step, len: 1, pitch, vel: 0.8 };
    if (e.pointerType === 'touch') {
      drag.current = {
        kind: 'tap',
        run: () => {
          if (!hit) previewPitch(pitch);
          setPattern(pattern.id, (p) => ({ notes: hit ? p.notes.filter((n) => n !== hit) : [...p.notes, note] }));
        }
      };
      setDragging(true);
      return;
    }
    if (hit) {
      setPattern(pattern.id, (p) => ({ notes: p.notes.filter((n) => n !== hit) }));
      return;
    }
    previewPitch(pitch);
    const next = { ...doc, patterns: doc.patterns.map((p) => (p.id === pattern.id ? { ...p, notes: [...p.notes, note] } : p)) };
    preview(next);
    el.setPointerCapture(e.pointerId);
    drag.current = { kind: 'note', from: doc, next, note, el, pid: pattern.id };
    setDragging(true);
  };
  const onGridMove = (e) => {
    const d = drag.current;
    if (!d || d.kind !== 'note' || pattern.instrument === 'drums') return;
    const { step } = cellAt(e, d.el);
    const len = Math.max(1, step - d.note.step + 1);
    if (len === d.note.len) return;
    d.note = { ...d.note, len };
    d.next = { ...d.from, patterns: d.from.patterns.map((p) => (p.id === d.pid ? { ...p, notes: [...p.notes, d.note] } : p)) };
    preview(d.next);
  };
  const onGridUp = () => {
    const d = finishDrag();
    if (d?.kind === 'tap') d.run();
    else if (d?.kind === 'note') commit(d.next, d.from);
  };

  // Open a pitched pattern around its notes, or the sample's original pitch.
  useEffect(() => {
    const el = gridRef.current;
    if (!el || !pattern || pattern.instrument === 'drums') return;
    const pitches = new Set(pattern.notes.map((n) => n.pitch));
    const row = rows.findIndex((r) => pitches.has(r.pitch));
    const first = row >= 0 ? row : customInstrument ? MAX_SAMPLE_PITCH - customInstrument.rootPitch : rows.length / 2 - 6;
    el.scrollTop = Math.max(0, (first - 3) * ROW_H);
  }, [pattern?.id, customInstrument?.rootPitch]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- Takes ---------------------------------------------------------------
  const addTake = async (blob, ext) => {
    const base = file.name.replace(/\.song$/i, '');
    const taken = new Set(docRef.current.recordings.map((r) => r.name));
    let n = taken.size + 1;
    while (taken.has(`${base} take ${n}.${ext}`)) n += 1;
    const name = `${base} take ${n}.${ext}`;
    takeBlobs.current.set(name, blob);
    let fileId = '';
    if (canSaveAudio) {
      setBusy('Saving the audio…');
      try {
        fileId = (await handlers.uploadAttachment(file.parents[0], new File([blob], name, { type: blob.type || 'audio/webm' }))).id;
      } catch (err) {
        window.alert(`The take is kept for this session only: saving it failed (${err.message}).`);
      }
      setBusy('');
    }
    const now = docRef.current;
    commit({ ...now, recordings: [...now.recordings, { name, fileId }] }, now);
  };
  const toggleRecord = async () => {
    if (recording) {
      recorder.current?.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const rec = new MediaRecorder(stream);
      const chunks = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        setRecording(false);
        const type = rec.mimeType || 'audio/webm';
        if (chunks.length) addTake(new Blob(chunks, { type }), type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm');
      };
      recorder.current = rec;
      rec.start();
      setRecording(true);
    } catch (err) {
      window.alert(`Couldn't use the microphone: ${err.message}`);
    }
  };
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (recorder.current?.state === 'recording') recorder.current.stop();
    };
  }, []);

  const fitsSample = (instruments, size) => size + instruments.reduce((sum, i) => sum + sampleBytes(i.data), 0) <= MAX_SAMPLE_BYTES;
  const addInstrument = async (file) => {
    setSampleError('');
    if (!file.size || !fitsSample(docRef.current.instruments, file.size)) {
      setSampleError('Choose a non-empty audio file. A song can hold up to 2 MiB of samples.');
      return;
    }
    setSampleBusy(true);
    try {
      const bytes = await file.arrayBuffer();
      const buffer = await decodeSample(bytes.slice(0));
      if (!mounted.current) return;
      const data = encodeSample(bytes);
      const name = file.name.replace(/\.[^.]+$/, '').trim().slice(0, 80) || 'Sample';
      setPendingSample({ data, name, buffer });
    } catch (err) {
      if (mounted.current) setSampleError(err.message === 'Choose a sample no longer than 10 seconds.' ? err.message : 'This audio sample could not be read. Try a short WAV, MP3 or Ogg file.');
      if (mounted.current) setSampleBusy(false);
    }
  };

  useEffect(() => {
    if (!pendingSample || dragging || drag.current || loading) return;
    const { data, name, buffer } = pendingSample;
    setPendingSample(null);
    setSampleBusy(false);
    if (!fitsSample(doc.instruments, sampleBytes(data))) {
      setSampleError('A song can hold up to 2 MiB of samples.');
      return;
    }
    const instrument = newId('sample');
    const id = newId('pat');
    remember(data, buffer);
    commit({
      ...doc,
      instruments: [...doc.instruments, { id: instrument, name, rootPitch: DEFAULT_ROOT_PITCH, data }],
      patterns: [...doc.patterns, { id, name: `${name} 1`, instrument, bars: 1, notes: [] }]
    }, doc);
    setPatternId(id);
  }, [pendingSample, dragging, loading, doc, commit, remember]);

  const takeBlob = async (take) => {
    if (takeBlobs.current.has(take.name)) return takeBlobs.current.get(take.name);
    if (!take.fileId || !handlers?.token) throw new Error('this take was not saved to Drive');
    const blob = await driveGetFileBlob(handlers.token, take.fileId);
    takeBlobs.current.set(take.name, blob);
    return blob;
  };
  const playTake = async (take) => {
    if (takeUrl) URL.revokeObjectURL(takeUrl.url);
    if (takeUrl?.name === take.name) return setTakeUrl(null);
    try {
      return setTakeUrl({ name: take.name, url: URL.createObjectURL(await takeBlob(take)) });
    } catch (err) {
      return window.alert(`Couldn't play the take: ${err.message}`);
    }
  };
  const takeToNotes = async (take) => {
    setBusy('Listening for notes…');
    try {
      const buffer = await audio.decode(await takeBlob(take));
      // Let the "Listening" label paint before the heavy loop.
      await new Promise((r) => setTimeout(r, 30));
      const { samples, sampleRate } = monoForPitch(buffer);
      const found = pitchesToNotes(detectPitches(samples, sampleRate), docRef.current.bpm);
      if (!found.length) {
        window.alert('No clear single notes were found in this take.');
        return;
      }
      const [lo, hi] = PITCH_RANGE.piano;
      const steps = MAX_BARS * STEPS_PER_BAR;
      const notes = found
        .filter((n) => n.step < steps)
        .map((n) => {
          let pitch = n.pitch;
          while (pitch < lo) pitch += 12;
          while (pitch > hi) pitch -= 12;
          return { step: n.step, len: Math.min(n.len, steps - n.step), pitch, vel: 0.8 };
        });
      const last = Math.max(...notes.map((n) => n.step + n.len));
      addPattern('piano', { name: take.name.replace(/\.[a-z0-9]+$/i, ''), bars: Math.min(MAX_BARS, Math.max(1, Math.ceil(last / STEPS_PER_BAR))), notes });
    } catch (err) {
      window.alert(`Couldn't read the take: ${err.message}`);
    } finally {
      setBusy('');
    }
  };

  const importMidi = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      const bytes = await f.arrayBuffer();
      if (!mounted.current) return;
      const imported = midiToSong(bytes);
      const now = docRef.current;
      stop();
      commit({ ...imported, instruments: now.instruments, recordings: now.recordings }, now);
      setPatternId(imported.patterns[0]?.id || null);
      setClipId(null);
    } catch (err) {
      if (mounted.current) window.alert(`Couldn't import MIDI: ${err.message}`);
    }
  };

  const exportMidi = () => {
    const url = URL.createObjectURL(new Blob([songToMidi(doc, segmentsById)], { type: 'audio/midi' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${file.name.replace(/\.song$/i, '')}.mid`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // A press elsewhere while a number box holds an unapplied value only
  // applies that value: the handlers under the press still see the doc
  // (and the selected block) from before it.
  const applyPendingNumber = (e) => {
    const field = document.activeElement;
    if (!field?.matches?.('.song-num[data-dirty]') || field === e.target) return;
    field.blur();
    if (e.target.closest('.song-arrange, .song-grid')) e.stopPropagation();
  };

  const onKeyDown = (e) => {
    if (e.target.closest('input, select, textarea')) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === ' ') {
      e.preventDefault();
      if (playing) stop();
      else start(totalBars ? 'song' : 'pattern');
    } else if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && clip) {
      commit({ ...doc, clips: doc.clips.filter((c) => c.id !== clip.id) });
    }
  };

  const steps = pattern ? pattern.bars * STEPS_PER_BAR : 0;
  const pct = (v) => `${Math.round(v * 100)}%`;
  const synth = doc.synth || DEFAULT_SYNTH;
  const setSynth = (change) => commit({ ...doc, synth: { ...synth, ...change } });

  return (
    <div className="diagram-view song-view" tabIndex={0} onKeyDown={onKeyDown} onPointerDownCapture={applyPendingNumber}>
      <div className="diagram-toolbar">
        <div className="diagram-toolbar-group">
          <button className={`diagram-text-btn ${playing === 'song' ? 'active' : ''}`} disabled={!totalBars} title="Play the whole song (Space)" onClick={() => (playing === 'song' ? stop() : start('song'))}>
            {playing === 'song' ? 'Stop' : 'Play song'}
          </button>
          <button className={`diagram-text-btn ${playing === 'pattern' ? 'active' : ''}`} disabled={!pattern} title="Play the pattern below on its own" onClick={() => (playing === 'pattern' ? stop() : start('pattern'))}>
            {playing === 'pattern' ? 'Stop' : 'Play pattern'}
          </button>
          <button className={`diagram-text-btn ${loop ? 'active' : ''}`} title="Repeat when the end is reached" onClick={() => setLoop((v) => !v)}>
            Loop
          </button>
        </div>
        <div className="diagram-toolbar-group">
          <label className="song-field">
            <span>BPM</span>
            <NumField min={40} max={240} value={doc.bpm} onCommit={(v) => commit({ ...doc, bpm: v })} />
          </label>
          <label className="song-field">
            <span>Lanes</span>
            <NumField min={1} max={16} value={doc.lanes} onCommit={(v) => commit({ ...doc, lanes: Math.max(v, ...doc.clips.map((c) => c.lane + 1)) })} />
          </label>
        </div>
        <div className="diagram-toolbar-group">
          <button className="icon-btn" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={undo}>
            <IconUndo size={15} />
          </button>
          <button className="icon-btn" title="Redo (Ctrl+Shift+Z)" disabled={!canRedo} onClick={redo}>
            <IconRedo size={15} />
          </button>
        </div>
        <div className="diagram-toolbar-group">
          <button className={`diagram-text-btn ${recording ? 'active song-rec' : ''}`} title="Record your voice (or an instrument) with the microphone" disabled={!!busy} onClick={toggleRecord}>
            {recording ? 'Stop recording' : 'Record'}
          </button>
          <button className="icon-btn" title="Load an audio file as a take" disabled={!!busy || recording} onClick={() => fileInput.current?.click()}>
            <IconUpload size={15} />
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="audio/*"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) addTake(f, (f.name.split('.').pop() || 'audio').toLowerCase());
            }}
          />
          {busy && <span className="song-busy">{busy}</span>}
        </div>
        <div className="diagram-toolbar-group diagram-toolbar-end">
          <button className="diagram-text-btn" title="Import a MIDI file (.mid)" disabled={loading} onClick={() => midiInput.current?.click()}>
            Import MIDI
          </button>
          <input ref={midiInput} type="file" accept=".mid,.midi,audio/midi,audio/x-midi" hidden onChange={importMidi} />
          <button className="icon-btn" title={doc.instruments.length ? 'Export MIDI (.mid); samples become piano notes' : 'Export a MIDI file (.mid)'} disabled={!totalBars} onClick={exportMidi}>
            <IconDownload size={15} />
          </button>
        </div>
      </div>

      {library && <SegmentPicker library={library} selectedId={segmentId} onSelect={setSegmentId} onOpen={handlers.onOpenSegments} />}
      {libraryError && <div className="song-strip" role="alert">{libraryError}</div>}

      <div className="song-arrange-wrap">
        <div className="song-ruler" style={{ width: shownBars * BAR_W }}>
          {Array.from({ length: shownBars }, (_, i) => (
            <span key={i} style={{ width: BAR_W }}>
              {i % 4 === 0 ? i + 1 : ''}
            </span>
          ))}
        </div>
        <div
          className="song-arrange"
          style={{ width: shownBars * BAR_W, height: doc.lanes * LANE_H, backgroundSize: `${BAR_W}px ${LANE_H}px, ${BAR_W * 4}px ${LANE_H}px` }}
          onPointerDown={onArrangeDown}
          onPointerMove={onArrangeMove}
          onPointerUp={onArrangeUp}
          onPointerCancel={onPointerCancel}
        >
          {doc.clips.map((c) => {
            const p = resolveClip(c, patternsById, segmentsById);
            return (
              <div
                key={c.id}
                data-clip={c.id}
                className={`song-clip ${instrumentClass(p?.instrument)} ${c.id === clipId ? 'selected' : ''}`}
                style={{ left: c.bar * BAR_W, top: c.lane * LANE_H, width: Math.max(12, (p ? clipBars(c, p) : 1) * BAR_W), height: LANE_H, opacity: 0.45 + c.volume * 0.55, backgroundSize: `${clipBars({ ...c, repeat: 1 }, p) * BAR_W}px 100%` }}
                title={`${p?.name || 'Unavailable segment'} × ${c.repeat}`}
              >
                <AutomationPreview clip={c} />
                <span>{p?.name || 'Unavailable segment'}{c.repeat > 1 ? ` ×${c.repeat}` : ''}</span>
                {p && <i data-resize="1" title="Drag to repeat" />}
              </div>
            );
          })}
          {playing === 'song' && head !== null && <div className="song-head" style={{ transform: `translateX(${(head / STEPS_PER_BAR) * BAR_W}px)` }} />}
        </div>
      </div>

      {clip && (
        <div className="song-strip">
          <span className="song-strip-title">Block: {clipPattern?.name || 'Unavailable segment'}{clip.segmentId && ' · Shared'}</span>
          <label className="song-field">
            <span>Repeat</span>
            <NumField min={1} max={MAX_REPEAT} value={clip.repeat} onCommit={(v) => setClip(clip.id, { repeat: v })} />
          </label>
          <Slider label="Volume" min={0} max={1} step={0.05} value={clip.volume} format={pct} onChange={(volume) => setClip(clip.id, { volume })} />
          <Slider label="Reverb" min={0} max={1} step={0.05} value={clip.reverb} format={pct} onChange={(reverb) => setClip(clip.id, { reverb })} />
          {clipPattern && clipPattern.instrument !== 'drums' && (
            <label className="song-field">
              <span>Transpose</span>
              <NumField min={-24} max={24} value={clip.transpose} onCommit={(v) => setClip(clip.id, { transpose: v })} />
            </label>
          )}
          <button className="icon-btn" title="Remove this block (Delete)" onClick={() => commit({ ...doc, clips: doc.clips.filter((c) => c.id !== clip.id) })}>
            <IconTrash size={14} />
          </button>
        </div>
      )}
      {clip && clipPattern && <AutomationCurveEditor key={clip.id} clip={clip} onChange={(automation) => setClip(clip.id, { automation })} />}

      <div className="song-strip song-patterns">
        {doc.patterns.map((p) => (
          <button key={p.id} className={`song-chip ${instrumentClass(p.instrument)} ${pattern?.id === p.id ? 'active' : ''}`} onClick={() => { setPatternId(p.id); setSegmentId(''); }}>
            {p.name}
          </button>
        ))}
        {INSTRUMENTS.map((i) => (
          <button key={i} className="diagram-text-btn" title={`New ${INSTRUMENT_LABELS[i].toLowerCase()} pattern`} onClick={() => addPattern(i)}>
            <IconPlus size={11} /> {INSTRUMENT_LABELS[i]}
          </button>
        ))}
        <button className="diagram-text-btn" title="Upload a short audio sample as a pitched instrument" disabled={sampleBusy || loading} onClick={() => sampleInput.current?.click()}>
          <IconUpload size={13} /> {sampleBusy ? 'Reading sample…' : 'Upload instrument'}
        </button>
        <input ref={sampleInput} type="file" accept="audio/*,.wav,.mp3,.ogg,.m4a,.flac,.aif,.aiff" hidden onChange={(e) => {
          const selected = e.target.files?.[0];
          e.target.value = '';
          if (selected) addInstrument(selected);
        }} />
      </div>

      {(doc.instruments.length > 0 || sampleError) && (
        <div className="song-strip">
          {!!doc.instruments.length && <span className="song-strip-title">Custom instruments</span>}
          {doc.instruments.map((i) => {
            const used = doc.patterns.some((p) => p.instrument === i.id);
            const buffer = samples.get(i.id)?.buffer;
            return (
              <span key={i.id} className="song-take">
                <button className="diagram-text-btn" title={`New pattern with ${i.name}`} onClick={() => addPattern(i.id)}>
                  <IconPlus size={11} /> {i.name}
                </button>
                {buffer === undefined && <span className="song-strip-title">Loading…</span>}
                {buffer === null && <span className="song-strip-title" role="status">Sample unavailable</span>}
                <button className="icon-btn" aria-label={`Remove instrument ${i.name}`} title={used ? 'Delete its patterns before removing this instrument' : 'Remove this instrument'} disabled={used} onClick={() => commit({ ...doc, instruments: doc.instruments.filter((item) => item.id !== i.id) })}>
                  <IconX size={12} />
                </button>
              </span>
            );
          })}
          {sampleError && <span className="song-strip-title" role="alert">{sampleError}</span>}
        </div>
      )}

      {doc.recordings.length > 0 && (
        <div className="song-strip song-takes">
          <span className="song-strip-title">Takes</span>
          {doc.recordings.map((take) => (
            <span key={take.name} className="song-take">
              <button className="diagram-text-btn" title={take.fileId ? 'Play this take' : 'Play this take (not saved to Drive: kept until this tab closes)'} onClick={() => playTake(take)}>
                {take.name}
                {!take.fileId && ' *'}
              </button>
              <button className="diagram-text-btn" title="Turn the sung or hummed notes into a piano pattern" disabled={!!busy} onClick={() => takeToNotes(take)}>
                To notes
              </button>
              <button className="icon-btn" title="Remove from this song (the audio file stays in the vault)" onClick={() => commit({ ...doc, recordings: doc.recordings.filter((r) => r.name !== take.name) })}>
                <IconX size={12} />
              </button>
            </span>
          ))}
          {takeUrl && <audio className="song-take-audio" src={takeUrl.url} controls autoPlay />}
        </div>
      )}

      {pattern ? (
        <>
          <div className="song-strip">
            <input className="song-name" value={pattern.name} aria-label="Pattern name" onChange={(e) => setPattern(pattern.id, () => ({ name: e.target.value }))} />
            <span className="song-strip-title">{customInstrument?.name || INSTRUMENT_LABELS[pattern.instrument]}</span>
            <label className="song-field">
              <span>Bars</span>
              <NumField min={1} max={MAX_BARS} value={pattern.bars} onCommit={(v) => setBars(v)} />
            </label>
            <button className="diagram-text-btn" onClick={duplicatePattern}>
              Duplicate
            </button>
            {library && <button className="diagram-text-btn" disabled={!library.ready || savingSegment || !!customInstrument} title={customInstrument ? 'Samples are stored only inside this song' : 'Copy this pattern to the shared library'} onClick={async () => {
              setLibraryError('');
              setSavingSegment(true);
              const id = newId('seg');
              try { await library.save({ ...pattern, id, ...(pattern.instrument === 'synth' && { synth }) }); setSegmentId(id); }
              catch (error) { setLibraryError(error.message); }
              finally { setSavingSegment(false); }
            }}>{savingSegment ? 'Saving…' : 'Save to Library'}</button>}
            <button className="icon-btn" title="Delete this pattern" onClick={deletePattern}>
              <IconTrash size={14} />
            </button>
            {customInstrument && (
              <label className="song-field">
                <span>Sample pitch</span>
                <select className="ui-select" value={customInstrument.rootPitch} onChange={(e) => commit({
                  ...doc,
                  instruments: doc.instruments.map((i) => i.id === customInstrument.id ? { ...i, rootPitch: Number(e.target.value) } : i)
                })}>
                  {Array.from({ length: MAX_SAMPLE_PITCH - MIN_SAMPLE_PITCH + 1 }, (_, i) => {
                    const pitch = MIN_SAMPLE_PITCH + i;
                    return <option key={pitch} value={pitch}>{pitchName(pitch)}</option>;
                  })}
                </select>
              </label>
            )}
            {pattern.instrument === 'synth' && (
              <>
                <label className="song-field">
                  <span>Wave</span>
                  <select className="song-num song-select" value={synth.wave} onChange={(e) => setSynth({ wave: e.target.value })}>
                    {SYNTH_WAVES.map((w) => (
                      <option key={w}>{w}</option>
                    ))}
                  </select>
                </label>
                <Slider label="Attack" min={0.001} max={1} step={0.001} value={synth.attack} format={(v) => `${Math.round(v * 1000)}ms`} onChange={(attack) => setSynth({ attack })} />
                <Slider label="Release" min={0.02} max={2} step={0.01} value={synth.release} format={(v) => `${Math.round(v * 1000)}ms`} onChange={(release) => setSynth({ release })} />
                <Slider label="Cutoff" min={100} max={12000} step={50} value={synth.cutoff} format={(v) => `${v}Hz`} onChange={(cutoff) => setSynth({ cutoff })} />
                <Slider label="Detune" min={0} max={50} step={1} value={synth.detune} onChange={(detune) => setSynth({ detune })} />
              </>
            )}
          </div>
          <div className="song-grid-scroll" ref={gridRef}>
            <div className="song-grid-inner" style={{ width: KEY_W + steps * STEP_W, height: rows.length * ROW_H }}>
              <div className="song-keys" style={{ width: KEY_W }}>
                {rows.map((r) => (
                  <div key={r.pitch} className={r.black ? 'black' : ''} style={{ height: ROW_H }} onPointerDown={() => previewPitch(r.pitch)}>
                    {pattern.instrument === 'drums' || !r.black ? r.label : ''}
                  </div>
                ))}
              </div>
              <div
                className={`song-grid ${pattern.instrument === 'drums' ? '' : 'pitched'}`}
                style={{ left: KEY_W, width: steps * STEP_W, height: rows.length * ROW_H, backgroundSize: `${STEP_W}px ${ROW_H}px, ${STEP_W * 4}px ${ROW_H}px, ${STEP_W * STEPS_PER_BAR}px ${ROW_H}px` }}
                onPointerDown={onGridDown}
                onPointerMove={onGridMove}
                onPointerUp={onGridUp}
                onPointerCancel={onPointerCancel}
              >
                {rows.map((r, i) => (r.black ? <div key={r.pitch} className="song-row-black" style={{ top: i * ROW_H, height: ROW_H }} /> : null))}
                {pattern.notes.map((n, i) => {
                  const row = rows.findIndex((r) => r.pitch === n.pitch);
                  return row < 0 ? null : <div key={i} className={`song-note ${instrumentClass(pattern.instrument)}`} style={{ left: n.step * STEP_W, top: row * ROW_H, width: n.len * STEP_W - 1, height: ROW_H - 1 }} />;
                })}
                {playing === 'pattern' && head !== null && <div className="song-head" style={{ transform: `translateX(${(head % steps) * STEP_W}px)` }} />}
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="song-empty">Add a pattern with a built-in sound or upload an instrument. Draw notes, then click the timeline above to place the pattern as a block.</div>
      )}
    </div>
  );
}

export { SongEditorView };
