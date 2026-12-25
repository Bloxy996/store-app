import { useEffect, useMemo, useRef, useState } from 'react';
import { sortSegments } from '../../lib/segmentSound.js';
import { segmentChanges } from '../../lib/segmentStore.js';
import { newId } from '../diagram/useDiagram.js';
import { AutomationCurveEditor } from './AutomationCurveEditor.jsx';
import { createSongAudio } from './songAudio.js';
import { DEFAULT_SYNTH, DRUMS, INSTRUMENTS, INSTRUMENT_LABELS, MAX_BARS, PITCH_RANGE, STEPS_PER_BAR, SYNTH_WAVES, patternSteps, pitchName, schedulePattern } from './songState.js';
import './segments.css';

const SORTS = { name: 'Name', recent: 'Recent', sound: 'Sound (similar together)', similar: 'Similar to selected', brightness: 'Brightness (pitch)', energy: 'Energy (density)' };
const tagsOf = (items) => [...new Set(items.flatMap((item) => item.tags))].sort((a, b) => a.localeCompare(b));
const matching = (items, search, tag, instrument = '') => items.filter((item) =>
  (!tag || item.tags.includes(tag)) && (!instrument || item.instrument === instrument) &&
  [item.name, INSTRUMENT_LABELS[item.instrument], ...item.tags].some((text) => text.toLowerCase().includes(search.trim().toLowerCase())));

function SegmentFilters({ items, search, setSearch, tag, setTag, children }) {
  return <div className="segments-controls">
    <input className="ui-input" type="search" placeholder="Search segments" aria-label="Search segments" value={search} onChange={(e) => setSearch(e.target.value)} />
    <select className="ui-select" aria-label="Filter by tag" value={tag} onChange={(e) => setTag(e.target.value)}>
      <option value="">All tags</option>{tagsOf(items).map((value) => <option key={value}>{value}</option>)}
    </select>
    {children}
  </div>;
}

function SegmentPicker({ library, selectedId, onSelect, onOpen }) {
  const [search, setSearch] = useState('');
  const [tag, setTag] = useState('');
  const items = library?.items || [];
  const options = matching(items, search, tag);
  const selected = items.find(({ id }) => id === selectedId);
  return <div className="segments-picker">
    <SegmentFilters items={items} search={search} setSearch={setSearch} tag={tag} setTag={setTag}>
      <select className="ui-select" aria-label="Segment to place" value={selected?.id || ''} onChange={(e) => onSelect(e.target.value)}>
        <option value="">Place local pattern</option>
        {selected && !options.includes(selected) && <option value={selected.id}>{selected.name}</option>}
        {options.map((item) => <option key={item.id} value={item.id}>{item.name} · {INSTRUMENT_LABELS[item.instrument]}</option>)}
      </select>
      <button className="ui-btn" onClick={onOpen}>Open Segments library</button>
    </SegmentFilters>
    <small>{library?.error || (selected ? `Click an empty track cell to place ${selected.name}.` : !library?.ready ? 'Loading shared segments…' : 'Choose a shared segment or place the selected local pattern.')}</small>
  </div>;
}

function SegmentGrid({ item, onNotes, onPitch }) {
  const [draft, setDraft] = useState(null);
  const drag = useRef(null);
  const pitched = item.instrument !== 'drums';
  const [low, high] = PITCH_RANGE[item.instrument] || [];
  const [octave, setOctave] = useState(() => {
    const pitch = item.notes[0]?.pitch;
    return pitched ? Math.max(low, Math.min(high - 11, typeof pitch === 'number' ? Math.floor(pitch / 12) * 12 : Math.floor((low + high) / 24) * 12)) : 0;
  });
  const rows = pitched ? Array.from({ length: 12 }, (_, i) => ({ id: octave + 11 - i, label: pitchName(octave + 11 - i) })) : DRUMS;
  const steps = item.bars * STEPS_PER_BAR;
  const cell = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(steps - 1, Math.floor((e.clientX - r.left) / 24)));
  };
  const toggle = (pitch, step) => {
    const hit = item.notes.find((n) => n.pitch === pitch && n.step <= step && n.step + n.len > step);
    if (!hit) onPitch(pitch);
    onNotes(hit ? item.notes.filter((n) => n !== hit) : [...item.notes, { pitch, step, len: 1, vel: 0.8 }]);
  };
  return <>
    {pitched && <label className="segments-pitch">Pitch window <select className="ui-select" value={octave} onChange={(e) => setOctave(Number(e.target.value))}>
      {[...new Set([...Array.from({ length: Math.ceil((high - low) / 12) }, (_, i) => Math.min(low + i * 12, high - 11)), octave])].sort((a, b) => a - b).map((p) => <option key={p} value={p}>{pitchName(p)} – {pitchName(p + 11)}</option>)}
    </select></label>}
    <div className="segments-grid-scroll">
      <div className="segments-grid" style={{ width: 62 + steps * 24 }}>
        <div className="segments-ruler"><span />{Array.from({ length: item.bars }, (_, bar) => <span key={bar}>{bar + 1}</span>)}</div>
        {rows.map(({ id, label }) => <div className="segments-grid-row" key={id}>
          <button className="segments-key" onClick={() => onPitch(id)}>{label}</button>
          <div className="segments-cells" role="group" aria-label={`${label} steps`}
            onPointerDown={(e) => {
              if (e.button) return;
              const step = cell(e);
              if (e.pointerType === 'touch') { drag.current = { tap: true, pitch: id, step, len: 1 }; return; }
              if (item.notes.some((n) => n.pitch === id && n.step <= step && n.step + n.len > step)) { toggle(id, step); return; }
              onPitch(id);
              drag.current = { pitch: id, step, len: 1, vel: 0.8 };
              setDraft(drag.current);
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!drag.current || drag.current.tap || !pitched) return;
              drag.current = { ...drag.current, len: Math.max(1, cell(e) - drag.current.step + 1) };
              setDraft(drag.current);
            }}
            onPointerUp={() => {
              const note = drag.current;
              drag.current = null;
              setDraft(null);
              if (note?.tap) toggle(note.pitch, note.step);
              else if (note) onNotes([...item.notes, note]);
            }}
            onPointerCancel={() => { drag.current = null; setDraft(null); }}>
            {Array.from({ length: steps }, (_, step) => <button key={step} tabIndex={step % 4 ? -1 : 0} className="segments-cell" aria-label={`${label}, step ${step + 1}`} onClick={(e) => { if (!e.detail) toggle(id, step); }} />)}
            {[...item.notes, ...(draft ? [draft] : [])].filter((n) => n.pitch === id).map((n, i) =>
              <span aria-hidden="true" className="segments-note" key={i} style={{ left: n.step * 24, width: n.len * 24 - 2 }} />)}
          </div>
        </div>)}
      </div>
    </div>
  </>;
}

function SegmentEditor({ item, onSave, onDelete, onDuplicate, busy }) {
  const [edit, setEdit] = useState(null);
  const draft = edit?.draft || item;
  const [tag, setTag] = useState('');
  const [playing, setPlaying] = useState(false);
  const audio = useMemo(createSongAudio, []);
  useEffect(() => () => audio.dispose(), [audio]);
  const update = (changes) => setEdit((old) => {
    const base = old?.base || item;
    const draft = { ...(old?.draft || item), ...changes };
    return Object.keys(segmentChanges(base, draft)).length === 1 ? null : { base, draft };
  });
  const synth = draft.synth || DEFAULT_SYNTH;
  const addTag = () => {
    const value = tag.trim();
    if (value && !draft.tags.some((t) => t.toLowerCase() === value.toLowerCase())) update({ tags: [...draft.tags, value] });
    setTag('');
  };
  const setBars = (bars) => {
    const last = bars * STEPS_PER_BAR;
    update({ bars, notes: draft.notes.filter((n) => n.step < last).map((n) => ({ ...n, len: Math.min(n.len, last - n.step) })) });
  };
  return <div className="segments-editor">
    <div className="segments-controls">
      <input className="ui-input segments-name" aria-label="Segment name" value={draft.name} onChange={(e) => update({ name: e.target.value })} />
      <span>{INSTRUMENT_LABELS[draft.instrument]}</span>
      <label>Bars <select className="ui-select" value={draft.bars} onChange={(e) => setBars(Number(e.target.value))}>{Array.from({ length: MAX_BARS }, (_, i) => <option key={i}>{i + 1}</option>)}</select></label>
      <button className="ui-btn" disabled={!draft.notes.length && !playing} onClick={() => {
        if (playing) audio.stop();
        else {
          audio.play({ bpm: 110, totalSteps: patternSteps(draft), notes: schedulePattern(draft), synth, onEnd: () => setPlaying(false) });
          setPlaying(true);
        }
      }}>{playing ? 'Stop' : 'Play segment'}</button>
      <button className="ui-btn primary" disabled={busy || !edit || !draft.name.trim()} onClick={async () => {
        if (await onSave(segmentChanges(edit.base, draft))) setEdit((current) => current === edit ? null : current);
      }}>Save changes</button>
      <button className="ui-btn" disabled={busy} onClick={() => onDuplicate(draft)}>Duplicate</button>
      <button className="ui-btn ghost" disabled={busy} onClick={() => { if (window.confirm('Delete this segment from the library? Existing placements keep their saved copy.')) onDelete(item.id); }}>Delete</button>
    </div>
    <div className="segments-controls">
      {draft.tags.map((value) => <span className="segments-tag" key={value}>{value}<button aria-label={`Remove tag ${value}`} onClick={() => update({ tags: draft.tags.filter((t) => t !== value) })}>×</button></span>)}
      <form className="segments-controls" onSubmit={(e) => { e.preventDefault(); addTag(); }}>
        <input className="ui-input" aria-label="Custom tag" placeholder="Custom tag" value={tag} onChange={(e) => setTag(e.target.value)} />
        <button className="ui-btn" disabled={!tag.trim()}>Add tag</button>
      </form>
    </div>
    {draft.instrument === 'synth' && <div className="segments-controls">
      <label>Wave <select className="ui-select" value={synth.wave} onChange={(e) => update({ synth: { ...synth, wave: e.target.value } })}>{SYNTH_WAVES.map((wave) => <option key={wave}>{wave}</option>)}</select></label>
      {[['attack', 0.001, 1, 0.001], ['release', 0.02, 2, 0.01], ['cutoff', 100, 12000, 50], ['detune', 0, 50, 1]].map(([key, min, max, step]) =>
        <label key={key}>{key} <input aria-label={key} type="range" min={min} max={max} step={step} value={synth[key]} onChange={(e) => update({ synth: { ...synth, [key]: Number(e.target.value) } })} /></label>)}
    </div>}
    <SegmentGrid item={draft} onNotes={(notes) => update({ notes })} onPitch={(pitch) => audio.preview({ instrument: draft.instrument, pitch }, synth)} />
    <small>Click to add or remove notes. Drag pitched notes to set their length.</small>
    <AutomationCurveEditor title="Segment ramps" clip={{ volume: 0.8, reverb: 0, automation: draft.automation }}
      onChange={(next) => update({ automation: Object.keys(next).length || item.automation ? next : undefined })} />
  </div>;
}

function SegmentsView({ library, onBack }) {
  const [selectedId, setSelectedId] = useState('');
  const [instrument, setInstrument] = useState('');
  const [createInstrument, setCreateInstrument] = useState('piano');
  const [search, setSearch] = useState('');
  const [tag, setTag] = useState('');
  const [mode, setMode] = useState('name');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { items, ready } = library;
  const selected = items.find((item) => item.id === selectedId) || items[0];
  const shown = useMemo(() => sortSegments(matching(items, search, tag, instrument), mode, mode === 'similar' ? selected : null), [items, search, tag, instrument, mode, mode === 'similar' ? selected : null]);
  const run = async (fn) => {
    setBusy(true); setError('');
    try { await fn(); return true; } catch (err) { setError(err.message); return false; } finally { setBusy(false); }
  };
  const create = (base) => run(async () => {
    const id = newId('seg');
    await library.save(base ? { ...base, id, name: `${base.name} copy` } : { id, name: `New ${INSTRUMENT_LABELS[createInstrument].toLowerCase()} segment`, instrument: createInstrument, bars: 1, notes: [], tags: [] });
    setSelectedId(id);
  });
  return <section className="segments-view">
    <header className="segments-header">
      <div><h1>Music segments</h1><p>Build a shared library of playable phrases for your songs.</p></div>
      <div className="segments-controls">
        {onBack && <button className="ui-btn" onClick={onBack}>Back to sign in</button>}
        <select className="ui-select" value={createInstrument} aria-label="New segment instrument" onChange={(e) => setCreateInstrument(e.target.value)}>{INSTRUMENTS.map((id) => <option key={id} value={id}>{INSTRUMENT_LABELS[id]}</option>)}</select>
        <button className="ui-btn primary" disabled={!ready || busy} onClick={() => create()}>New segment</button>
      </div>
    </header>
    <SegmentFilters items={items} search={search} setSearch={setSearch} tag={tag} setTag={setTag}>
      <select className="ui-select" aria-label="Filter by instrument" value={instrument} onChange={(e) => setInstrument(e.target.value)}>
        <option value="">All instruments</option>{INSTRUMENTS.map((id) => <option key={id} value={id}>{INSTRUMENT_LABELS[id]}</option>)}
      </select>
      <select className="ui-select" aria-label="Sort segments" value={mode} onChange={(e) => setMode(e.target.value)}>{Object.entries(SORTS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
    </SegmentFilters>
    {(error || library.error) && <p role="alert">{error || library.error} {library.error && <button className="ui-btn" onClick={library.retry}>Retry</button>}</p>}
    <div className="segments-body">
      <aside className="segments-list" aria-label="Shared segments">
        {!shown.length && <p>{!ready ? 'Waiting for segment library…' : items.length ? 'No matching segments.' : 'No segments yet. Create one to get started.'}</p>}
        {shown.map((item) => <button key={item.id} className="segments-list-item" aria-pressed={item.id === selected?.id} onClick={() => setSelectedId(item.id)}>
          <strong>{item.name}</strong><small>{INSTRUMENT_LABELS[item.instrument]} · {item.bars} {item.bars === 1 ? 'bar' : 'bars'} · {item.notes.length} notes</small>
          {!!item.tags.length && <span className="segments-controls">{item.tags.map((value) => <span className="segments-tag" key={value}>{value}</span>)}</span>}
        </button>)}
      </aside>
      {selected && <SegmentEditor key={selected.id} item={selected} busy={busy || !ready} onSave={(next) => run(() => library.save(next))} onDuplicate={create} onDelete={(id) => run(() => library.remove(id))} />}
    </div>
  </section>;
}

export { SegmentsView, SegmentPicker };
