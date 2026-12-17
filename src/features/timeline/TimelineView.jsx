import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { IconExternalLink, IconFile, IconPlus, IconRedo, IconTrash, IconUndo, IconX } from '../../components/icons.jsx';
import { parseFrontmatter } from '../../lib/markdownParse.js';
import { CanvasFilePickerModal } from '../canvas/CanvasFilePickerModal.jsx';
import '../canvas/canvas.css';
import { newId, useDiagramDoc } from '../diagram/useDiagram.js';
import { layoutTimeline, parseTimeline, wouldLoop } from './timelineState.js';
import '../diagram/diagram.css';
import './timeline.css';

const CARD_W = 184;
const CARD_H = 62;
const COL_GAP = 44;
const SLOT_GAP = 10;
const LANE_PAD = 14;

// Text input that commits on blur/Enter, so one edit is one undo step.
function Field({ value, onCommit, multiline, ...rest }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const done = () => draft !== value && onCommit(draft);
  const Tag = multiline ? 'textarea' : 'input';
  return (
    <Tag
      {...rest}
      className="tl-input"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !multiline) e.currentTarget.blur();
        e.stopPropagation();
      }}
    />
  );
}

// A note's own date, if its properties give one, becomes the event's "When".
const WHEN_KEYS = ['when', 'date', 'year'];
function noteWhen(body) {
  const props = parseFrontmatter(body || '').properties;
  const hit = WHEN_KEYS.map((k) => props.find((p) => p.key.toLowerCase() === k)).find((p) => p && String(p.value ?? '').trim());
  return hit ? String(hit.value).trim() : '';
}

// `scopeName` is set on the built-in Timeline (TimelinePage below). An older
// `.timeline` file gets `onAddToBuiltIn(doc)` instead, to move its events there.
function TimelineView({ content, onChange, loading, handlers, allFiles, getBody, scopeName, onAddToBuiltIn }) {
  const [pickingNote, setPickingNote] = useState(false);
  const notes = useMemo(() => (allFiles || []).filter((f) => f.kind === 'note'), [allFiles]);
  const { doc, commit, undo, redo, canUndo, canRedo } = useDiagramDoc(content, onChange, parseTimeline, loading);
  const [sel, setSel] = useState(null); // { type: 'event' | 'track', id }
  const layout = useMemo(() => layoutTimeline(doc), [doc]);
  const stageRef = useRef(null);

  const event = sel?.type === 'event' ? doc.events.find((e) => e.id === sel.id) : null;
  const track = sel?.type === 'track' ? doc.tracks.find((t) => t.id === sel.id) : null;
  const eventById = useMemo(() => new Map(doc.events.map((e) => [e.id, e])), [doc.events]);

  // Pixel geometry from the layout.
  const laneTop = [];
  let y = 0;
  layout.rows.forEach((row) => {
    laneTop.push(y);
    y += LANE_PAD * 2 + row.height * CARD_H + (row.height - 1) * SLOT_GAP;
  });
  const totalH = y;
  const totalW = layout.columns * (CARD_W + COL_GAP) + COL_GAP;
  const box = (id) => {
    const p = layout.pos.get(id);
    if (!p) return null;
    return { x: COL_GAP / 2 + p.col * (CARD_W + COL_GAP), y: laneTop[p.trackIndex] + LANE_PAD + p.slot * (CARD_H + SLOT_GAP) };
  };
  const curve = (fromId, toId) => {
    const a = box(fromId);
    const b = box(toId);
    if (!a || !b) return null;
    const x1 = a.x + CARD_W;
    const y1 = a.y + CARD_H / 2;
    const x2 = b.x;
    const y2 = b.y + CARD_H / 2;
    const bend = Math.max(24, Math.abs(x2 - x1) / 2);
    return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
  };
  const links = [];
  doc.events.forEach((e) => e.after.forEach((a) => links.push({ key: `${a}>${e.id}`, d: curve(a, e.id), on: sel?.id === e.id || sel?.id === a })));
  doc.tracks.forEach((t) => {
    if (!t.from) return;
    const own = doc.events.filter((e) => e.track === t.id);
    const first = Math.min(...own.map((e) => layout.pos.get(e.id).col));
    own.filter((e) => layout.pos.get(e.id).col === first).forEach((e) => links.push({ key: `${t.id}~${e.id}`, d: curve(t.from, e.id), branch: true, on: sel?.id === t.id }));
  });

  const patchEvent = (id, patch) => commit({ ...doc, events: doc.events.map((e) => (e.id === id ? { ...e, ...patch } : e)) });
  const patchTrack = (id, patch) => commit({ ...doc, tracks: doc.tracks.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
  const addEvent = (trackId, after = []) => {
    const id = newId('ev');
    commit({ ...doc, events: [...doc.events, { id, track: trackId, title: 'New event', when: '', note: '', link: '', after }] });
    setSel({ type: 'event', id });
  };
  // A note picked with + Note is opened by its id while that file exists and
  // the link still names it; a link typed by hand is opened by name.
  const openLink = (e) => {
    const picked = e.file && notes.find((f) => f.id === e.file);
    if (picked && picked.name.replace(/\.[^.]+$/, '') === e.link) handlers.onOpenById?.(picked.id);
    else handlers.onCreateOrOpenByName?.(e.link);
  };
  // Any note can sit on the timeline: an event named after it and linked to it.
  const addNoteEvent = (file) => {
    setPickingNote(false);
    const name = file.name.replace(/\.[^.]+$/, '');
    const id = newId('ev');
    const trackId = event?.track || track?.id || doc.tracks[0].id;
    commit({ ...doc, events: [...doc.events, { id, track: trackId, title: name, when: noteWhen(getBody?.(file.id)), note: '', link: name, file: file.id, after: [] }] });
    setSel({ type: 'event', id });
  };
  const addTrack = (from = '') => {
    const id = newId('tr');
    commit({ ...doc, tracks: [...doc.tracks, { id, name: from ? 'Branch' : `Track ${doc.tracks.length + 1}`, from }] });
    setSel({ type: 'track', id });
    return id;
  };
  const removeEvent = (id) => {
    commit({
      ...doc,
      events: doc.events.filter((e) => e.id !== id).map((e) => ({ ...e, after: e.after.filter((a) => a !== id) })),
      tracks: doc.tracks.map((t) => (t.from === id ? { ...t, from: '' } : t))
    });
    setSel(null);
  };
  const removeTrack = (id) => {
    const gone = new Set(doc.events.filter((e) => e.track === id).map((e) => e.id));
    if (gone.size && !window.confirm(`Delete this track and its ${gone.size} event${gone.size === 1 ? '' : 's'}?`)) return;
    commit({
      ...doc,
      tracks: doc.tracks.filter((t) => t.id !== id).map((t) => (gone.has(t.from) ? { ...t, from: '' } : t)),
      events: doc.events.filter((e) => e.track !== id).map((e) => ({ ...e, after: e.after.filter((a) => !gone.has(a)) }))
    });
    setSel(null);
  };
  const moveTrack = (id, dir) => {
    const i = doc.tracks.findIndex((t) => t.id === id);
    const j = i + dir;
    if (j < 0 || j >= doc.tracks.length) return;
    const tracks = doc.tracks.slice();
    [tracks[i], tracks[j]] = [tracks[j], tracks[i]];
    commit({ ...doc, tracks });
  };

  // Events that can go before the selected one without making a loop.
  const afterOptions = event ? doc.events.filter((e) => e.id !== event.id && !event.after.includes(e.id) && !wouldLoop(doc, event.id, e.id)) : [];
  // A track can branch from an event on another track that none of its own events come before.
  const branchOptions = track
    ? doc.events.filter((c) => c.track !== track.id && !doc.events.some((e) => e.track === track.id && wouldLoop({ ...doc, tracks: doc.tracks.map((t) => (t.id === track.id ? { ...t, from: '' } : t)) }, e.id, c.id)))
    : [];
  const label = (e) => `${e.title || 'Untitled'}${e.when ? ` (${e.when})` : ''}`;

  const onKeyDown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      e.shiftKey ? redo() : undo();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && event) {
      e.preventDefault();
      removeEvent(event.id);
    } else if (e.key === 'Escape') setSel(null);
  };

  return (
    <div className="diagram-view" tabIndex={0} onKeyDown={onKeyDown}>
      <div className="diagram-toolbar">
        <div className="diagram-toolbar-group">
          <button className="diagram-text-btn" onClick={() => addEvent(event?.track || track?.id || doc.tracks[0].id)}>
            <IconPlus size={13} /> Event
          </button>
          <button className="diagram-text-btn" onClick={() => setPickingNote(true)} disabled={!notes.length} title="Put a note on the timeline as an event">
            <IconPlus size={13} /> Note
          </button>
          <button className="diagram-text-btn" onClick={() => addTrack()}>
            <IconPlus size={13} /> Track
          </button>
        </div>
        <div className="diagram-toolbar-group">
          <button className="icon-btn" title="Undo" aria-label="Undo" onClick={undo} disabled={!canUndo}>
            <IconUndo size={15} />
          </button>
          <button className="icon-btn" title="Redo" aria-label="Redo" onClick={redo} disabled={!canRedo}>
            <IconRedo size={15} />
          </button>
        </div>
        {scopeName && <span className="diagram-toolbar-end tl-scope">{scopeName}</span>}
        {onAddToBuiltIn && (
          <button className="diagram-text-btn diagram-toolbar-end" onClick={() => onAddToBuiltIn(doc)} disabled={loading || !doc.events.length} title="Copy this file's tracks and events into the built-in Timeline">
            Add to Timeline
          </button>
        )}
      </div>
      {pickingNote && (
        <div onKeyDown={(e) => e.stopPropagation()}>
          <CanvasFilePickerModal title="Add a note to the timeline" files={notes} onPick={addNoteEvent} onClose={() => setPickingNote(false)} />
        </div>
      )}
      <div className="tl-body">
        <div className="tl-stage" ref={stageRef} onClick={() => setSel(null)}>
          <div className="tl-grid" style={{ height: totalH }}>
            <div className="tl-labels">
              {layout.rows.map((row, i) => (
                <button
                  key={row.track.id}
                  className={`tl-label ${sel?.id === row.track.id ? 'selected' : ''}`}
                  style={{ top: laneTop[i], height: (laneTop[i + 1] ?? totalH) - laneTop[i] }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSel({ type: 'track', id: row.track.id });
                  }}
                  title="Track settings"
                >
                  <span>{row.track.name}</span>
                  {row.track.from && <small>branch</small>}
                </button>
              ))}
            </div>
            <div className="tl-canvas" style={{ width: totalW, height: totalH }}>
              {layout.rows.map((row, i) => (
                <div key={row.track.id} className="tl-lane" style={{ top: laneTop[i], height: (laneTop[i + 1] ?? totalH) - laneTop[i] }} />
              ))}
              <svg className="tl-links" width={totalW} height={totalH} aria-hidden="true">
                <defs>
                  <marker id="tl-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
                    <path d="M 0 1 L 9 5 L 0 9 z" fill="context-stroke" />
                  </marker>
                </defs>
                {links.map((l) => l.d && <path key={l.key} d={l.d} className={`tl-link ${l.branch ? 'branch' : ''} ${l.on ? 'on' : ''}`} markerEnd="url(#tl-arrow)" />)}
              </svg>
              {doc.events.map((e) => {
                const b = box(e.id);
                return (
                  <button
                    key={e.id}
                    className={`tl-card ${sel?.id === e.id ? 'selected' : ''} ${e.when ? '' : 'undated'}`}
                    style={{ left: b.x, top: b.y, width: CARD_W, height: CARD_H }}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      setSel({ type: 'event', id: e.id });
                    }}
                    onDoubleClick={() => e.link && openLink(e)}
                    title={e.link ? `Linked to ${e.link} (double-click to open)` : undefined}
                  >
                    <span className="tl-card-when">{e.when || (e.after.length ? 'Undated' : 'Unplaced')}</span>
                    <span className="tl-card-title">
                      {e.link && <IconFile size={11} />}
                      {e.title || 'Untitled'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          {!loading && doc.events.length === 0 && <p className="diagram-empty muted">Add an event to start the timeline.</p>}
        </div>

        {(event || track) && (
          <aside className="tl-inspector" onKeyDown={(e) => e.stopPropagation()}>
            <div className="tl-inspector-head">
              <strong>{event ? 'Event' : 'Track'}</strong>
              <button className="icon-btn" aria-label="Close" onClick={() => setSel(null)}>
                <IconX size={15} />
              </button>
            </div>
            {event && (
              <>
                <label className="tl-field">
                  Title
                  <Field value={event.title} onCommit={(v) => patchEvent(event.id, { title: v })} />
                </label>
                <label className="tl-field">
                  When (optional)
                  <Field value={event.when} onCommit={(v) => patchEvent(event.id, { when: v.trim() })} placeholder="1042, 2024-03-05, Era 2 year 14…" />
                </label>
                <label className="tl-field">
                  Track
                  <select className="tl-input" value={event.track} onChange={(e) => patchEvent(event.id, { track: e.target.value })}>
                    {doc.tracks.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="tl-field">
                  Happens after
                  {event.after.map((a) => (
                    <span key={a} className="tl-chip">
                      <button className="tl-chip-name" onClick={() => setSel({ type: 'event', id: a })}>
                        {label(eventById.get(a))}
                      </button>
                      <button className="icon-btn" aria-label="Remove link" onClick={() => patchEvent(event.id, { after: event.after.filter((x) => x !== a) })}>
                        <IconX size={12} />
                      </button>
                    </span>
                  ))}
                  <select className="tl-input" value="" onChange={(e) => e.target.value && patchEvent(event.id, { after: [...event.after, e.target.value] })} disabled={!afterOptions.length}>
                    <option value="">{afterOptions.length ? 'Add an earlier event…' : 'No other event can go before this'}</option>
                    {afterOptions.map((o) => (
                      <option key={o.id} value={o.id}>
                        {label(o)}
                      </option>
                    ))}
                  </select>
                </div>
                <label className="tl-field">
                  Notes
                  <Field multiline rows={4} value={event.note} onCommit={(v) => patchEvent(event.id, { note: v })} />
                </label>
                <label className="tl-field">
                  Linked note
                  <span className="tl-link-row">
                    <Field value={event.link} onCommit={(v) => patchEvent(event.id, { link: v.trim().replace(/^\[\[|\]\]$/g, '') })} placeholder="Note name" />
                    <button type="button" className="icon-btn" title="Open linked note" aria-label="Open linked note" disabled={!event.link} onClick={() => openLink(event)}>
                      <IconExternalLink size={14} />
                    </button>
                  </span>
                </label>
                <div className="tl-actions">
                  <button className="diagram-text-btn" onClick={() => addEvent(event.track, [event.id])}>
                    Add next event
                  </button>
                  <button
                    className="diagram-text-btn"
                    onClick={() => addTrack(event.id)}
                  >
                    Branch from here
                  </button>
                  <button className="diagram-text-btn tl-danger" onClick={() => removeEvent(event.id)}>
                    <IconTrash size={13} /> Delete
                  </button>
                </div>
              </>
            )}
            {track && (
              <>
                <label className="tl-field">
                  Name
                  <Field value={track.name} onCommit={(v) => patchTrack(track.id, { name: v.trim() || 'Track' })} />
                </label>
                <label className="tl-field">
                  Branches from
                  <select className="tl-input" value={track.from} onChange={(e) => patchTrack(track.id, { from: e.target.value })}>
                    <option value="">Nothing (runs in parallel)</option>
                    {branchOptions.map((o) => (
                      <option key={o.id} value={o.id}>
                        {label(o)}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="tl-actions">
                  <button className="diagram-text-btn" onClick={() => addEvent(track.id)}>
                    Add event
                  </button>
                  <button className="diagram-text-btn" onClick={() => moveTrack(track.id, -1)} disabled={doc.tracks[0].id === track.id}>
                    Move up
                  </button>
                  <button className="diagram-text-btn" onClick={() => moveTrack(track.id, 1)} disabled={doc.tracks[doc.tracks.length - 1].id === track.id}>
                    Move down
                  </button>
                  {doc.tracks.length > 1 && (
                    <button className="diagram-text-btn tl-danger" onClick={() => removeTrack(track.id)}>
                      <IconTrash size={13} /> Delete
                    </button>
                  )}
                </div>
              </>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

// The built-in Timeline: one per scope (General, each project), kept in
// `.store/workspace.json`. `page` is App.jsx's `handlers.timelinePage`.
function TimelinePage({ page, handlers, allFiles, getBody }) {
  const content = useMemo(() => (page.doc ? JSON.stringify(page.doc, null, 1) : ''), [page.doc]);
  const onChange = useCallback((text) => page.onSave(JSON.parse(text)), [page.onSave]);
  // Nothing to edit until the saved timeline has been read: edits made
  // before that could not be saved.
  if (!page.ready) return page.readFailed ? <p className="tl-unavailable">Couldn't read the saved timeline. Sync, then open Timeline again.</p> : <div className="note-loading-bar" aria-hidden="true" />;
  return <TimelineView key={page.scopeId} content={content} onChange={onChange} loading={!page.ready} handlers={handlers} allFiles={allFiles} getBody={getBody} scopeName={page.scopeName} />;
}

export { TimelineView, TimelinePage };
