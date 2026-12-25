import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { IconDownload, IconPlus, IconRedo, IconTrash, IconUndo, IconUpload, IconX } from '../../components/icons.jsx';
import { driveGetFileBlob, isProxy } from '../../lib/driveApi.js';
import { detectPitches, monoForPitch, pitchesToNotes } from '../../lib/pitchDetect.js';
import { newId, useDiagramDoc } from '../diagram/useDiagram.js';
import { createSongAudio, decodeSample } from './songAudio.js';
import { AutomationCurveEditor, AutomationPreview } from './AutomationCurveEditor.jsx';
import { SegmentPicker } from './SegmentsView.jsx';
import { copyNotes, isScalePitch, legatoNotes, moveNotes, notesInBox, pasteNotes, removeNotes, resizeNotes, setNoteVelocity, velocityBarSlots } from './songNoteEdits.js';
import { DEFAULT_ROOT_PITCH, DEFAULT_SYNTH, DRUMS, INSTRUMENTS, INSTRUMENT_LABELS, MAX_BARS, MAX_REPEAT, MAX_SAMPLE_BYTES, PITCH_RANGE, SAMPLE_PITCH_RANGE, STEPS_PER_BAR, SYNTH_WAVES, clipBars, clipRamps, isBlackKey, midiToSong, parsePattern, parseSong, pitchName, resolveClip, sampleBytes, schedulePattern, scheduleSong, songBars, songToMidi } from './songState.js';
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
const RULER_H = 24;
const VELOCITY_H = 62;
const ZOOM_LEVELS = [0.5, 0.75, 1, 1.5, 2, 3];
const KEY_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const EMPTY_SELECTION = new Set();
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
function NumField({ value, min, max, onCommit, placeholder, disabled }) {
  const formatted = value === null ? '' : String(value);
  const [text, setText] = useState(formatted);
  useEffect(() => setText(formatted), [formatted]);
  const apply = () => {
    const n = Math.round(Number(text));
    const next = text.trim() === '' || Number.isNaN(n) ? value : Math.min(max, Math.max(min, n));
    setText(next === null ? '' : String(next));
    if (next !== value) onCommit(next);
  };
  return <input className="song-num" data-dirty={text !== formatted ? '' : undefined} type="number" min={min} max={max} value={text} placeholder={placeholder} disabled={disabled} onChange={(e) => setText(e.target.value)} onBlur={apply} onKeyDown={(e) => e.key === 'Enter' && apply()} />;
}

function SongRuler({ label, width, unit, divisions, shown, value, onChange, onPlay, className = '', style }) {
  const max = Math.max(0, divisions - 1);
  return (
    <div
      className={`song-ruler ${className}`}
      style={{ width, ...style }}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={1}
      aria-valuemax={max + 1}
      aria-valuenow={(value ?? 0) + 1}
      title={`${label} • Click to set, Enter to play`}
      onClick={(e) => {
        if (divisions) onChange(Math.min(max, Math.max(0, Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / unit))));
      }}
      onKeyDown={(e) => {
        if (e.altKey || e.ctrlKey || e.metaKey || !divisions) return;
        const at = value ?? 0;
        const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: max }[e.key];
        if (e.key !== 'Enter' && next === undefined) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Enter') onPlay(at);
        else onChange(Math.min(max, Math.max(0, next)));
      }}
    >
      {shown}
      {value !== null && <i className="song-cursor-tick" style={{ left: value * unit }} />}
    </div>
  );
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
  const [songCursor, setSongCursor] = useState(null);
  const [editCursor, setEditCursor] = useState(null);
  const [editScope, setEditScope] = useState('arrangement');
  const [tool, setTool] = useState('draw');
  const [selection, setSelection] = useState(null);
  const [clipboard, setClipboard] = useState(null);
  const [marquee, setMarquee] = useState(null);
  const [noteStatus, setNoteStatus] = useState('');
  const [velocityLane, setVelocityLane] = useState(false);
  const [scale, setScale] = useState('off');
  const [scaleRoot, setScaleRoot] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState('');
  const [takeUrl, setTakeUrl] = useState(null); // { name, url } being played
  const recorder = useRef(null);
  const takeBlobs = useRef(new Map()); // take name -> Blob, for this session
  const drag = useRef(null);
  const consumeVelocityClick = useRef(false);
  const viewRef = useRef(null);
  const gridRef = useRef(null);
  const zoomAnchor = useRef(null);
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
  const steps = pattern ? pattern.bars * STEPS_PER_BAR : 0;
  const drums = pattern?.instrument === 'drums';
  const patternCursor = editCursor?.id === pattern?.id && editCursor?.step < steps ? editCursor.step : null;
  const playSongCursor = songCursor < totalBars * STEPS_PER_BAR ? songCursor : null;
  const stepWidth = STEP_W * zoom;
  const activeDrag = drag.current;
  const selected = activeDrag?.kind === 'edit-notes' ? activeDrag.selected
    : selection?.id === pattern?.id && selection?.notes === pattern?.notes ? selection?.indices ?? EMPTY_SELECTION : EMPTY_SELECTION;
  // At least a window's width of bars, so the grid never stops short of the pane.
  const shownBars = Math.max(16, Math.ceil(totalBars) + 8, Math.ceil(window.innerWidth / BAR_W));
  const patternRows = useMemo(() => (pattern ? rowsFor(pattern) : []), [pattern]);
  const rows = activeDrag?.rows ?? patternRows;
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
    setSelection(null);
    viewRef.current?.focus({ preventScroll: true });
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
    setMarquee(null);
    if (d?.from) preview(d.from);
  };

  // --- Pattern grid --------------------------------------------------------
  const selectNotes = (indices, notes = pattern.notes) => {
    setEditScope('pattern');
    setSelection(indices.size ? { id: pattern.id, notes, indices } : null);
    setNoteStatus('');
  };
  const writeNotes = (notes, indices = selected) => {
    if (notes === pattern.notes) return;
    setPattern(pattern.id, () => ({ notes }));
    selectNotes(indices, notes);
  };
  const setCursor = (step) => {
    setEditCursor({ id: pattern.id, step });
    setNoteStatus('');
  };
  const copySelection = (cut = false) => {
    const phrase = copyNotes(pattern.notes, selected, pattern.instrument);
    if (!phrase) return;
    setClipboard(phrase);
    if (cut) writeNotes(removeNotes(pattern.notes, selected), EMPTY_SELECTION);
    setNoteStatus(`${phrase.notes.length} ${cut ? 'cut' : 'copied'}`);
  };
  const insertPhrase = (phrase, step) => {
    const notes = pasteNotes(pattern.notes, phrase, pattern.instrument, step, steps);
    if (notes === pattern.notes) {
      setNoteStatus(phrase.drums !== drums ? 'Paste into a matching pitched or drum pattern.' : 'The phrase does not fit. Move the cursor or add bars.');
      return;
    }
    setTool('select');
    writeNotes(notes, new Set(phrase.notes.map((_, i) => pattern.notes.length + i)));
    setCursor(step);
  };
  const duplicateSelection = () => {
    const phrase = copyNotes(pattern.notes, selected, pattern.instrument);
    if (phrase) insertPhrase(phrase, phrase.end);
  };
  const changeTool = (next) => {
    setTool(next);
    if (next === 'draw') selectNotes(EMPTY_SELECTION);
  };
  const changeZoom = (next) => {
    const el = gridRef.current;
    if (!el || next === zoom) return;
    const visibleWidth = Math.max(0, el.clientWidth - KEY_W);
    const cursorX = patternCursor === null ? -1 : patternCursor * stepWidth - el.scrollLeft;
    const offset = cursorX >= 0 && cursorX <= visibleWidth ? cursorX : visibleWidth / 2;
    zoomAnchor.current = { step: (el.scrollLeft + offset) / stepWidth, offset };
    setZoom(next);
  };
  useLayoutEffect(() => {
    const anchor = zoomAnchor.current;
    if (!anchor || !gridRef.current) return;
    gridRef.current.scrollLeft = anchor.step * stepWidth - anchor.offset;
    zoomAnchor.current = null;
  }, [stepWidth]);
  const cellAt = (e, el, rowCount = rows.length) => {
    const r = el.getBoundingClientRect();
    return {
      step: Math.min(steps - 1, Math.max(0, Math.floor((e.clientX - r.left) / stepWidth))),
      row: Math.min(rowCount - 1, Math.max(0, Math.floor((e.clientY - r.top) / ROW_H)))
    };
  };
  const onGridDown = (e) => {
    if (e.button || !pattern || drag.current) return;
    viewRef.current?.focus({ preventScroll: true });
    const el = e.currentTarget;
    const { step, row } = cellAt(e, el);
    const pitch = rows[row].pitch;
    if (tool === 'select') {
      el.setPointerCapture(e.pointerId);
      const index = e.target.closest('[data-note]')?.dataset.note;
      const i = index === undefined ? -1 : Number(index);
      if (i === -1) {
        drag.current = { kind: 'marquee', fromCell: { step, row }, at: { step, row }, base: e.shiftKey ? selected : EMPTY_SELECTION, el, pointer: e.pointerId };
        setMarquee({ firstStep: step, lastStep: step, firstRow: row, lastRow: row });
      } else if (e.shiftKey) {
        const next = new Set(selected);
        if (next.has(i)) next.delete(i);
        else next.add(i);
        selectNotes(next);
        return;
      } else {
        const indices = selected.has(i) ? selected : new Set([i]);
        selectNotes(indices);
        drag.current = {
          kind: 'edit-notes', mode: e.target.hasAttribute('data-note-edge') ? 'resize' : 'move',
          from: doc, notes: pattern.notes, pid: pattern.id, selected: indices,
          step, row, rows, el, pointer: e.pointerId
        };
      }
      setDragging(true);
      return;
    }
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
    if (!d || (d.pointer !== undefined && d.pointer !== e.pointerId)) return;
    if (d.kind === 'marquee') {
      d.at = cellAt(e, d.el);
      setMarquee({
        firstStep: Math.min(d.fromCell.step, d.at.step), lastStep: Math.max(d.fromCell.step, d.at.step),
        firstRow: Math.min(d.fromCell.row, d.at.row), lastRow: Math.max(d.fromCell.row, d.at.row)
      });
      return;
    }
    if (d.kind === 'edit-notes') {
      const at = cellAt(e, d.el, d.rows.length);
      const delta = at.step - d.step;
      const notes = d.mode === 'resize'
        ? resizeNotes(d.notes, d.selected, delta, steps)
        : moveNotes(d.notes, d.selected, delta, drums ? 0 : d.rows[at.row].pitch - d.rows[d.row].pitch, steps);
      d.nextNotes = notes;
      d.next = notes === d.notes ? d.from : { ...d.from, patterns: d.from.patterns.map((p) => p.id === d.pid ? { ...p, notes } : p) };
      preview(d.next);
      return;
    }
    if (d.kind !== 'note' || drums) return;
    const { step } = cellAt(e, d.el);
    const len = Math.max(1, step - d.note.step + 1);
    if (len === d.note.len) return;
    d.note = { ...d.note, len };
    d.next = { ...d.from, patterns: d.from.patterns.map((p) => (p.id === d.pid ? { ...p, notes: [...p.notes, d.note] } : p)) };
    preview(d.next);
  };
  const onGridUp = (e) => {
    const active = drag.current;
    if (active?.pointer !== undefined && active.pointer !== e.pointerId) return;
    const d = finishDrag();
    if (d?.kind === 'tap') d.run();
    else if (d?.kind === 'note') commit(d.next, d.from);
    else if (d?.kind === 'edit-notes' && d.next && d.next !== d.from) {
      commit(d.next, d.from);
      selectNotes(d.selected, d.nextNotes);
    } else if (d?.kind === 'marquee') {
      const { step, row } = cellAt(e, d.el);
      const { step: firstStep, row: firstRow } = d.fromCell;
      const pitches = new Set(rows.slice(Math.min(firstRow, row), Math.max(firstRow, row) + 1).map((r) => r.pitch));
      selectNotes(new Set([...d.base, ...notesInBox(pattern.notes, pitches, Math.min(firstStep, step), Math.max(firstStep, step))]));
      if (step === firstStep && row === firstRow) setCursor(step);
      setMarquee(null);
    }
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

  const trackEditScope = (e) => {
    const scope = e.target.closest('[data-song-edit-scope]')?.dataset.songEditScope;
    if (!scope || scope === editScope) return;
    setEditScope(scope);
    if (scope === 'arrangement') {
      setSelection(null);
      setNoteStatus('');
    }
  };
  // A press elsewhere while a number box holds an unapplied value only
  // applies that value: the handlers under the press still see the doc
  // (and the selected block) from before it.
  const onPointerDownCapture = (e) => {
    consumeVelocityClick.current = false;
    const field = document.activeElement;
    if (field?.matches?.('.song-num[data-dirty]') && field !== e.target) {
      field.blur();
      if (e.target.closest('.song-arrange, .song-grid, .song-velocity')) {
        consumeVelocityClick.current = !!e.target.closest('.song-velocity-bar');
        e.stopPropagation();
        return;
      }
    }
    trackEditScope(e);
  };

  const onKeyDown = (e) => {
    if (e.target.closest('input, select, textarea, [contenteditable="true"]') || drag.current) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const deleting = key === 'delete' || key === 'backspace';
    if (key === ' ' && !mod && !e.target.closest('button')) {
      e.preventDefault();
      if (playing) stop();
      else if (totalBars) start('song', playSongCursor ?? 0);
      else start('pattern', patternCursor ?? 0);
    } else if (mod && (key === 'z' || key === 'y')) {
      e.preventDefault();
      if (e.shiftKey || key === 'y') redo();
      else undo();
    } else if (pattern && mod && !e.altKey && key === 'a') {
      e.preventDefault();
      setTool('select');
      selectNotes(new Set(pattern.notes.map((_, i) => i)));
    } else if (pattern && !mod && key === 'escape' && selected.size) {
      e.preventDefault();
      selectNotes(EMPTY_SELECTION);
    } else if (pattern && mod && !e.altKey && key === 'v' && clipboard) {
      e.preventDefault();
      insertPhrase(clipboard, patternCursor ?? 0);
    } else if (pattern && selected.size && mod && !e.altKey && ['c', 'x', 'd', 'l'].includes(key)) {
      e.preventDefault();
      if (key === 'c' || key === 'x') copySelection(key === 'x');
      else if (key === 'd') duplicateSelection();
      else if (!drums) writeNotes(legatoNotes(pattern.notes, selected));
    } else if (pattern && selected.size && mod && !e.altKey && ['arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(key)) {
      e.preventDefault();
      const time = e.shiftKey ? STEPS_PER_BAR : 1;
      const pitch = e.shiftKey ? 12 : 1;
      writeNotes(moveNotes(pattern.notes, selected, key === 'arrowleft' ? -time : key === 'arrowright' ? time : 0, key === 'arrowdown' ? -pitch : key === 'arrowup' ? pitch : 0, steps));
    } else if (deleting && editScope === 'pattern') {
      e.preventDefault();
      if (pattern && selected.size) writeNotes(removeNotes(pattern.notes, selected), EMPTY_SELECTION);
    } else if (deleting && clip) {
      e.preventDefault();
      commit({ ...doc, clips: doc.clips.filter((c) => c.id !== clip.id) });
    }
  };

  const selectedNotes = pattern?.notes.filter((_, i) => selected.has(i)) ?? [];
  const sharedVelocity = selectedNotes.length && selectedNotes.every((note) => note.vel === selectedNotes[0].vel)
    ? Math.round(selectedNotes[0].vel * 100) : null;
  const velocitySlots = useMemo(() => velocityLane && pattern ? velocityBarSlots(pattern.notes) : [], [velocityLane, pattern?.notes]);
  const zoomIndex = ZOOM_LEVELS.indexOf(zoom);
  const pct = (v) => `${Math.round(v * 100)}%`;
  const synth = doc.synth || DEFAULT_SYNTH;
  const setSynth = (change) => commit({ ...doc, synth: { ...synth, ...change } });

  return (
    <div className="diagram-view song-view" tabIndex={0} ref={viewRef} onKeyDown={onKeyDown} onFocusCapture={trackEditScope} onPointerDownCapture={onPointerDownCapture}>
      <div className="diagram-toolbar">
        <div className="diagram-toolbar-group">
          <button className={`diagram-text-btn ${playing === 'song' ? 'active' : ''}`} disabled={!totalBars} title="Play the song from its ruler cursor (Space)" onClick={() => (playing === 'song' ? stop() : start('song', playSongCursor ?? 0))}>
            {playing === 'song' ? 'Stop' : 'Play song'}
          </button>
          <button className={`diagram-text-btn ${playing === 'pattern' ? 'active' : ''}`} disabled={!pattern} title="Play this pattern from its ruler cursor" onClick={() => (playing === 'pattern' ? stop() : start('pattern', patternCursor ?? 0))}>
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
        <SongRuler
          label="Song start bar" width={shownBars * BAR_W} unit={BAR_W} divisions={Math.ceil(totalBars)}
          value={playSongCursor === null ? null : playSongCursor / STEPS_PER_BAR}
          onChange={(bar) => setSongCursor(bar * STEPS_PER_BAR)}
          onPlay={(bar) => start('song', bar * STEPS_PER_BAR)}
          shown={Array.from({ length: shownBars }, (_, i) => <span key={i} style={{ width: BAR_W }}>{i % 4 === 0 ? i + 1 : ''}</span>)}
        />
        <div
          className="song-arrange"
          data-song-edit-scope="arrangement"
          style={{ width: shownBars * BAR_W, height: doc.lanes * LANE_H, backgroundSize: `${BAR_W}px ${LANE_H}px, ${BAR_W * 4}px ${LANE_H}px` }}
          onPointerDown={onArrangeDown}
          onPointerMove={onArrangeMove}
          onPointerUp={onArrangeUp}
          onPointerCancel={onPointerCancel}
        >
          {doc.clips.map((c) => {
            const p = resolveClip(c, patternsById, segmentsById);
            const active = c.id === clipId;
            return (
              <div
                key={c.id}
                data-clip={c.id}
                className={`song-clip ${instrumentClass(p?.instrument)} ${active ? 'is-active' : ''} ${active && editScope === 'arrangement' ? 'selected' : ''}`}
                style={{ left: c.bar * BAR_W, top: c.lane * LANE_H, width: Math.max(12, (p ? clipBars(c, p) : 1) * BAR_W), height: LANE_H, opacity: 0.45 + c.volume * 0.55, backgroundSize: `${clipBars({ ...c, repeat: 1 }, p) * BAR_W}px 100%` }}
                title={`${p?.name || 'Unavailable segment'} × ${c.repeat}`}
              >
                <AutomationPreview clip={c} ramps={clipRamps(c, p)} />
                <span>{p?.name || 'Unavailable segment'}{c.repeat > 1 ? ` ×${c.repeat}` : ''}</span>
                {p && <i data-resize="1" title="Drag to repeat" />}
              </div>
            );
          })}
          {playSongCursor !== null && <div className="song-edit-cursor" style={{ left: playSongCursor / STEPS_PER_BAR * BAR_W }} />}
          {playing === 'song' && head !== null && <div className="song-head" style={{ transform: `translateX(${(head / STEPS_PER_BAR) * BAR_W}px)` }} />}
        </div>
      </div>

      {clip && (
        <div className="song-strip" data-song-edit-scope="arrangement">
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
      {clip && clipPattern && <AutomationCurveEditor key={clip.id} clip={clip} ramps={clipRamps(clip, clipPattern)} defaults={clipPattern.automation} onChange={(automation) => setClip(clip.id, { automation })} />}

      <div className="song-strip song-patterns" data-song-edit-scope="pattern">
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
          <div className="song-strip" data-song-edit-scope="pattern">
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
          <div className="song-strip song-note-tools" aria-label="Pattern note tools" data-song-edit-scope="pattern">
            <div className="song-tool-group" role="group" aria-label="Note tools">
              <button className="ui-btn" aria-pressed={tool === 'draw'} onClick={() => changeTool('draw')}>Draw</button>
              <button className="ui-btn" aria-pressed={tool === 'select'} onClick={() => changeTool('select')}>Select</button>
            </div>
            <div className="song-tool-group" role="group" aria-label="Edit selected notes">
              <button className="ui-btn" disabled={!selected.size} title="Cut notes (Ctrl/Cmd+X)" onClick={() => copySelection(true)}>Cut</button>
              <button className="ui-btn" disabled={!selected.size} title="Copy notes (Ctrl/Cmd+C)" onClick={() => copySelection()}>Copy</button>
              <button className="ui-btn" disabled={!clipboard} title="Paste at cursor (Ctrl/Cmd+V)" onClick={() => insertPhrase(clipboard, patternCursor ?? 0)}>Paste</button>
              <button className="ui-btn" disabled={!selected.size} title="Duplicate selected notes (Ctrl/Cmd+D)" onClick={duplicateSelection}>Duplicate notes</button>
              {!drums && <button className="ui-btn" disabled={selected.size < 2} title="Set lengths to the next selected onset (Ctrl/Cmd+L)" onClick={() => writeNotes(legatoNotes(pattern.notes, selected))}>Legato</button>}
            </div>
            <div className="song-tool-group">
              <button className="ui-btn" aria-pressed={velocityLane} onClick={() => setVelocityLane((value) => !value)}>Velocity</button>
              {velocityLane && (
                <label className="song-field">
                  <span>Velocity %</span>
                  <NumField key={pattern.id} min={5} max={100} value={sharedVelocity} placeholder={selected.size ? 'Mixed' : '—'} disabled={!selected.size} onCommit={(vel) => writeNotes(setNoteVelocity(pattern.notes, selected, vel / 100))} />
                </label>
              )}
              {!drums && (
                <>
                  <label className="song-field">
                    <span>Scale</span>
                    <select className="ui-select" value={scale} onChange={(e) => setScale(e.target.value)}>
                      <option value="off">Off</option>
                      <option value="major">Major</option>
                      <option value="minor">Minor</option>
                    </select>
                  </label>
                  {scale !== 'off' && (
                    <select aria-label="Scale root" className="ui-select" value={scaleRoot} onChange={(e) => setScaleRoot(Number(e.target.value))}>
                      {KEY_NAMES.map((name, root) => <option key={name} value={root}>{name}</option>)}
                    </select>
                  )}
                </>
              )}
            </div>
            <div className="song-tool-group" role="group" aria-label="Piano roll zoom">
              <button className="ui-btn" aria-label="Zoom out" disabled={zoomIndex === 0} onClick={() => changeZoom(ZOOM_LEVELS[zoomIndex - 1])}>−</button>
              <button className="ui-btn" aria-label={`Reset zoom, currently ${pct(zoom)}`} onClick={() => changeZoom(1)}>{pct(zoom)}</button>
              <button className="ui-btn" aria-label="Zoom in" disabled={zoomIndex === ZOOM_LEVELS.length - 1} onClick={() => changeZoom(ZOOM_LEVELS[zoomIndex + 1])}>+</button>
            </div>
          </div>
          <div className="song-note-status" role="status">{noteStatus || (selected.size > 0 ? `${selected.size} selected` : '')}</div>
          <div className="song-grid-scroll" ref={gridRef} data-song-edit-scope="pattern">
            <div className="song-grid-ruler" style={{ width: KEY_W + steps * stepWidth, height: RULER_H }}>
              <span className="song-grid-label" style={{ width: KEY_W }}>Bar</span>
              <SongRuler
                label="Pattern start step" width={steps * stepWidth} unit={stepWidth} divisions={steps}
                value={patternCursor} onChange={setCursor} onPlay={(step) => start('pattern', step)}
                style={{ left: KEY_W }}
                shown={Array.from({ length: pattern.bars }, (_, i) => <span key={i} style={{ width: stepWidth * STEPS_PER_BAR }}>{i + 1}</span>)}
              />
            </div>
            <div className="song-grid-inner" style={{ width: KEY_W + steps * stepWidth, height: rows.length * ROW_H }}>
              <div className="song-keys" style={{ width: KEY_W }}>
                {rows.map((r) => (
                  <div key={r.pitch} className={`${r.black ? 'black' : ''} ${!drums && isScalePitch(r.pitch, scaleRoot, scale) ? 'song-scale-key' : ''}`} style={{ height: ROW_H }} onPointerDown={() => previewPitch(r.pitch)}>
                    {drums || !r.black || scale !== 'off' ? r.label : ''}
                  </div>
                ))}
              </div>
              <div
                className={`song-grid ${drums ? '' : 'pitched'} ${tool === 'select' ? 'song-grid-select' : ''}`}
                style={{ left: KEY_W, width: steps * stepWidth, height: rows.length * ROW_H, backgroundSize: `${stepWidth}px ${ROW_H}px, ${stepWidth * 4}px ${ROW_H}px, ${stepWidth * STEPS_PER_BAR}px ${ROW_H}px` }}
                onPointerDown={onGridDown}
                onPointerMove={onGridMove}
                onPointerUp={onGridUp}
                onPointerCancel={onPointerCancel}
              >
                {!drums && rows.map((r, i) => {
                  const inScale = isScalePitch(r.pitch, scaleRoot, scale);
                  return r.black || inScale ? <div key={r.pitch} className={`song-row-black ${inScale ? 'song-scale-row' : ''}`} style={{ top: i * ROW_H, height: ROW_H }} /> : null;
                })}
                {pattern.notes.map((n, i) => {
                  const row = rows.findIndex((r) => r.pitch === n.pitch);
                  return row < 0 ? null : (
                    <div key={i} data-note={i} className={`song-note ${instrumentClass(pattern.instrument)} ${selected.has(i) ? 'selected' : ''}`} style={{ left: n.step * stepWidth, top: row * ROW_H, width: n.len * stepWidth - 1, height: ROW_H - 1, '--song-vel': 45 + n.vel * 55 + '%' }} title={`${rows[row].label} · step ${n.step + 1} · length ${n.len} · velocity ${pct(n.vel)}`}>
                      {tool === 'select' && !drums && selected.has(i) && <i data-note-edge="" title="Drag to resize selected notes" />}
                    </div>
                  );
                })}
                {patternCursor !== null && <div className="song-edit-cursor" style={{ left: patternCursor * stepWidth }} />}
                {marquee && <div className="song-marquee" style={{ left: marquee.firstStep * stepWidth, top: marquee.firstRow * ROW_H, width: (marquee.lastStep - marquee.firstStep + 1) * stepWidth, height: (marquee.lastRow - marquee.firstRow + 1) * ROW_H }} />}
                {playing === 'pattern' && head !== null && <div className="song-head" style={{ transform: `translateX(${(head % steps) * stepWidth}px)` }} />}
              </div>
            </div>
            {velocityLane && (
              <div className="song-velocity" style={{ width: KEY_W + steps * stepWidth, height: VELOCITY_H }}>
                <span className="song-grid-label" style={{ width: KEY_W }}>Vel. %</span>
                {pattern.notes.map((n, i) => {
                  const { order, count } = velocitySlots[i];
                  const slotWidth = (stepWidth - 2) / count;
                  return (
                    <button type="button" key={i} className={`song-velocity-bar ${instrumentClass(pattern.instrument)} ${selected.has(i) ? 'selected' : ''}`}
                      style={{ left: KEY_W + n.step * stepWidth + 1 + order * slotWidth, height: (VELOCITY_H - 7) * n.vel, width: slotWidth - Math.min(1, slotWidth / 5) }}
                      title={`Step ${n.step + 1} · ${pct(n.vel)}`} aria-label={`${drums ? rows.find((r) => r.pitch === n.pitch)?.label : pitchName(n.pitch)} at step ${n.step + 1}: ${pct(n.vel)}`}
                      onClick={(e) => {
                        if (e.detail && consumeVelocityClick.current) {
                          consumeVelocityClick.current = false;
                          return;
                        }
                        const next = e.shiftKey ? new Set(selected) : new Set();
                        if (next.has(i)) next.delete(i);
                        else next.add(i);
                        setTool('select');
                        selectNotes(next);
                      }}
                    />
                  );
                })}
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="song-empty">Add a pattern with a built-in sound or upload an instrument. Draw notes, then click the timeline above to place the pattern as a block.</div>
      )}
    </div>
  );
}

export { SongEditorView };
