import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { IconCalendar, IconChartBar, IconChevronDown, IconDatabase, IconFile, IconKanban, IconLayoutGrid, IconLoader, IconPlus, IconSliders, IconTable, IconTimeline } from '../../components/icons.jsx';
import { DbCalendarView } from './DbCalendarView.jsx';
import { DbChartView } from './DbChartView.jsx';
import { DbManageColumnsModal, DbRowDetailModal } from './DbModals.jsx';
import { DbTimelineView } from './DbTimelineView.jsx';
import { DbBoardView, DbGalleryView, DbTableView } from './DbViews.jsx';
import { DbSourcePanel, DbViewPanel } from './DbViewPanel.jsx';
import { cellAsProperty, notesAsRows, sourcePages } from './dbNotes.js';
import { DB_ATTACHMENT_TYPES, DB_OPTION_COLORS, dbId, dbMakeRow, parseDatabaseContent, serializeDatabaseState } from './dbState.js';


// Shared by the wikilink-target effect (runs before hooks are conditionally
// skipped, see DatabaseView) and the in-render `rowTitle` used by the view
// renderers — one calculation, per section 3.4 of CLAUDE.md.
function rowTitleFallback(columns, row) {
  const firstTextColumnId = (columns.find((c) => c.type === 'text') || columns[0])?.id;
  const v = firstTextColumnId ? row.values[firstTextColumnId] : null;
  return (v && String(v).trim()) || 'Untitled';
}


// --- View tabs / title -------------------------------------------------------

function DbTitleField({ title, onRename }) {
  const [draft, setDraft] = useState(title);
  useEffect(() => setDraft(title), [title]);
  return (
    <input
      className="db-title-input"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        const t = draft.trim() || 'Untitled database';
        setDraft(t);
        if (t !== title) onRename(t);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
      placeholder="Untitled database"
    />
  );
}


const DB_VIEW_TYPE_ICONS = { table: IconTable, board: IconKanban, gallery: IconLayoutGrid, calendar: IconCalendar, chart: IconChartBar, timeline: IconTimeline };


// A view's settings and "add view" used to each be their own `DbPopover`
// (floating, portaled to the viewport). Both are triggered from inside
// `.db-view-tabs`, which scrolls horizontally (`overflow-x: auto` — same
// clipping problem TabBar's tab strip has, see DropdownMenu.jsx's header
// comment), so a panel anchored *under one tab* would get clipped as soon
// as that tab scrolls near the row's edge. Instead of keeping the portal
// escape hatch, both now open one inline panel *below the whole tab row*
// (`DbViewPanel`, rendered once by `DatabaseView`), outside the scrolling
// container — genuinely part of the layout (pushes the view content down
// while open, never clipped), with only one open at a time. `DatabaseView`
// owns which one via `viewPanel` state.
function DbViewTab({ view, active, onSelect, panelOpen, onToggleSettings }) {
  const ViewIcon = DB_VIEW_TYPE_ICONS[view.type] || IconTable;
  return (
    <div className={`db-view-tab ${active ? 'active' : ''}`}>
      <button className="db-view-tab-btn" onClick={onSelect}>
        <ViewIcon size={13} />
        <span>{view.name}</span>
      </button>
      <button
        className={`db-view-tab-menu ${panelOpen ? 'active' : ''}`}
        onClick={(e) => {
          e.stopPropagation();
          onToggleSettings();
        }}
      >
        <IconChevronDown size={11} />
      </button>
    </div>
  );
}


function DbAddViewButton({ panelOpen, onToggle }) {
  return (
    <button className={`db-add-view-btn ${panelOpen ? 'active' : ''}`} onClick={onToggle} title="Add view">
      <IconPlus size={13} />
    </button>
  );
}


// The inline panel itself — settings for one view, or the add-view form.
// Rendered once by DatabaseView, below `.db-view-tabs`, never portaled.
// The inline panel itself (settings for one view, or the add-view form)
// now lives in DbViewPanel.jsx — see that file's header comment for why.


// --- Top-level database pane -------------------------------------------------

function DatabaseView({ file, content, onChange, handlers, linkIndex, loading, initialRowTarget, onConsumeRowTarget }) {
  // Parsed/edited locally (like a form), not re-derived from `content` on
  // every render — LeafPane remounts this component (key={file.id}) on file
  // switch, so `content` is only ever read here at mount. Every mutation
  // pushes a fresh JSON string up through `onChange`, which flows into the
  // same buffer + debounced-save pipeline a note's textarea uses.
  const [state, setState] = useState(() => parseDatabaseContent(content));
  const [openRowId, setOpenRowId] = useState(null);
  const [managePropsOpen, setManagePropsOpen] = useState(false);
  // Which inline view panel (see DbViewPanel above) is open, if any:
  // { mode: 'settings', viewId } | { mode: 'add' } | null.
  const [viewPanel, setViewPanel] = useState(null);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [noteError, setNoteError] = useState('');

  // Rows from notes (dbNotes.js): derived here, never saved in the file.
  const source = state.source || null;
  const ensureVaultIndexed = handlers?.ensureVaultIndexed;
  useEffect(() => {
    if (source) ensureVaultIndexed?.();
  }, [source, ensureVaultIndexed]);
  const pagesIndex = handlers?.pagesIndex;
  const scopeIds = handlers?.workspace?.fileIds;
  const found = useMemo(
    () => (source && pagesIndex ? sourcePages(source, pagesIndex, scopeIds) : null),
    [source, pagesIndex, scopeIds]
  );
  // Note cells whose save is still running: { "fileId:colId": value }. Shown
  // in place of the note's value, so a second pick builds on the first.
  const [pendingCells, setPendingCells] = useState({});
  const live = useMemo(() => {
    if (!found) return state;
    const made = notesAsRows(state.columns, found.pages);
    const keys = Object.keys(pendingCells);
    if (!keys.length) return { ...state, ...made };
    const rows = made.rows.map((r) => {
      const mine = keys.filter((k) => k.startsWith(`${r.id}:`));
      return mine.length ? { ...r, values: { ...r.values, ...Object.fromEntries(mine.map((k) => [k.slice(r.id.length + 1), pendingCells[k]])) } } : r;
    });
    return { ...state, ...made, rows };
  }, [state, found, pendingCells]);

  // What this view has sent up lately. Content that is none of these was
  // written from outside (Chat's row and column commands) and is read again.
  const sent = useRef([content]);
  const commit = useCallback(
    (updater) => {
      setState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        const text = serializeDatabaseState(next);
        sent.current = [...sent.current.slice(-20), text];
        onChange(text);
        return next;
      });
    },
    [onChange]
  );
  useEffect(() => {
    if (loading || sent.current.includes(content)) return;
    sent.current = [content];
    setState(parseDatabaseContent(content));
  }, [content, loading]);

  // Arrived here via a `[[Database.base#Row Title]]` link click — open that
  // row's detail modal, same as clicking the row directly. Matched by title
  // (case-insensitive, first match) rather than a stored id: consistent
  // with how every other wikilink in this app resolves by name, and needs
  // no new persisted identifier on rows. Deliberately not keyed on
  // `state.rows` — re-matching on every keystroke elsewhere in this
  // database would re-open the row mid-edit.
  //
  // MUST run before the `loading` early return below: this hook has to be
  // called on every render regardless of `loading`, or the hook count
  // differs between the loading-skeleton render and the first real render
  // and React throws "Rendered more hooks than during the previous render"
  // (minified error #310) the moment a database file finishes loading.
  useEffect(() => {
    if (loading || !initialRowTarget) return;
    const target = initialRowTarget.trim().toLowerCase();
    const match = state.rows.find((r) => rowTitleFallback(state.columns, r).toLowerCase() === target);
    if (match) setOpenRowId(match.id);
    onConsumeRowTarget?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRowTarget, loading]);

  if (loading) {
    return (
      <div className="db-loading">
        <IconLoader size={18} /> Loading database…
      </div>
    );
  }

  const activeView = state.views.find((v) => v.id === state.activeViewId) || state.views[0];

  const addColumn = (col) => commit((s) => ({ ...s, columns: [...s.columns, col] }));
  const updateColumn = (colId, patch) => commit((s) => ({ ...s, columns: s.columns.map((c) => (c.id === colId ? { ...c, ...patch } : c)) }));
  const deleteColumn = (colId) =>
    commit((s) => ({
      ...s,
      columns: s.columns.filter((c) => c.id !== colId),
      rows: s.rows.map((r) => {
        const v = { ...r.values };
        delete v[colId];
        return { ...r, values: v };
      }),
      views: s.views.map((v) =>
        v.groupByColumnId === colId
          ? { ...v, groupByColumnId: null }
          : v.coverColumnId === colId
            ? { ...v, coverColumnId: null }
            : v.dateColumnId === colId
              ? { ...v, dateColumnId: null }
              : v.sortColumnId === colId
                ? { ...v, sortColumnId: null, sortDir: null }
                : v.valueColumnId === colId
                  ? { ...v, valueColumnId: null, aggregateFn: 'count' }
                  : v.startColumnId === colId
                    ? { ...v, startColumnId: null }
                    : v.endColumnId === colId
                      ? { ...v, endColumnId: null }
                      : v
      )
    }));
  const reorderColumn = (colId, dir) =>
    commit((s) => {
      const idx = s.columns.findIndex((c) => c.id === colId);
      const swapWith = idx + dir;
      if (idx === -1 || swapWith < 0 || swapWith >= s.columns.length) return s;
      const cols = s.columns.slice();
      const tmp = cols[idx];
      cols[idx] = cols[swapWith];
      cols[swapWith] = tmp;
      return { ...s, columns: cols };
    });

  const addRow = (presetValues) => {
    const row = dbMakeRow(state.columns);
    if (presetValues) Object.assign(row.values, presetValues);
    commit((s) => ({ ...s, rows: [...s.rows, row] }));
    return row.id;
  };
  // `col` may be passed when it has an option the saved column lacks yet.
  const writeNoteCell = (fileId, colId, value, col = live.columns.find((c) => c.id === colId)) => {
    if (!col || col.readOnly || DB_ATTACHMENT_TYPES.has(col.type)) return;
    setNoteError('');
    const key = `${fileId}:${colId}`;
    setPendingCells((p) => ({ ...p, [key]: value }));
    Promise.resolve(handlers.setNoteProperty(fileId, col.name.trim(), cellAsProperty(col, value)))
      .catch((err) => setNoteError(`Couldn't save "${col.name}": ${err.message}`))
      // A newer edit of the same cell keeps its own entry.
      .then(() => setPendingCells((p) => (p[key] === value ? Object.fromEntries(Object.entries(p).filter(([k]) => k !== key)) : p)));
  };
  const setSource = (next) =>
    commit((s) => {
      const { source: _old, ...rest } = s;
      return next ? { ...rest, source: next } : rest;
    });
  const updateRowValue = (rowId, colId, value) =>
    source
      ? writeNoteCell(rowId, colId, value)
      : commit((s) => ({
      ...s,
      rows: s.rows.map((r) => (r.id === rowId ? { ...r, values: { ...r.values, [colId]: value }, updatedAt: Date.now() } : r))
    }));
  const deleteRow = (rowId) => commit((s) => ({ ...s, rows: s.rows.filter((r) => r.id !== rowId) }));
  const addOptionAndSetValue = (colId, rowId, label, multi) => {
    if (source) {
      // The option is added to the column; the note gets its label.
      const col = live.columns.find((c) => c.id === colId);
      const opt = { id: dbId('opt'), label, color: DB_OPTION_COLORS[(col?.options || []).length % DB_OPTION_COLORS.length] };
      commit((s) => ({ ...s, columns: s.columns.map((c) => (c.id === colId ? { ...c, options: [...(c.options || []), opt] } : c)) }));
      const prev = live.rows.find((r) => r.id === rowId)?.values[colId];
      writeNoteCell(rowId, colId, multi ? [...(prev || []), opt.id] : opt.id, { ...col, options: [...(col?.options || []), opt] });
      return;
    }
    commit((s) => {
      const col = s.columns.find((c) => c.id === colId);
      if (!col) return s;
      const newOpt = { id: dbId('opt'), label, color: DB_OPTION_COLORS[(col.options || []).length % DB_OPTION_COLORS.length] };
      const columns = s.columns.map((c) => (c.id === colId ? { ...c, options: [...(c.options || []), newOpt] } : c));
      const rows = s.rows.map((r) => {
        if (r.id !== rowId) return r;
        const prevVal = r.values[colId];
        const nextVal = multi ? [...(prevVal || []), newOpt.id] : newOpt.id;
        return { ...r, values: { ...r.values, [colId]: nextVal } };
      });
      return { ...s, columns, rows };
    });
  };

  const addView = (type, name) =>
    commit((s) => {
      const view = { id: dbId('view'), name, type };
      if (type === 'board') view.groupByColumnId = s.columns.find((c) => c.type === 'select')?.id || null;
      if (type === 'gallery') view.coverColumnId = s.columns.find((c) => c.type === 'image')?.id || null;
      if (type === 'calendar') view.dateColumnId = s.columns.find((c) => c.type === 'date')?.id || null;
      if (type === 'chart') {
        view.groupByColumnId = s.columns.find((c) => c.type === 'select')?.id || null;
        view.aggregateFn = 'count';
        view.valueColumnId = null;
        view.chartStyle = 'bar';
      }
      if (type === 'timeline') {
        const dateCols = s.columns.filter((c) => c.type === 'date');
        view.startColumnId = dateCols[0]?.id || null;
        view.endColumnId = dateCols[1]?.id || null;
      }
      return { ...s, views: [...s.views, view], activeViewId: view.id };
    });
  const updateView = (viewId, patch) => commit((s) => ({ ...s, views: s.views.map((v) => (v.id === viewId ? { ...v, ...patch } : v)) }));
  const deleteView = (viewId) =>
    commit((s) => {
      if (s.views.length <= 1) return s;
      const views = s.views.filter((v) => v.id !== viewId);
      return { ...s, views, activeViewId: s.activeViewId === viewId ? views[0].id : s.activeViewId };
    });
  const setActiveView = (viewId) => commit((s) => ({ ...s, activeViewId: viewId }));
  const renameTitle = (title) => commit((s) => ({ ...s, title }));

  const rowTitle = (row) => rowTitleFallback(live.columns, row);
  // A note row opens the note; an own row opens its detail window.
  const openRowOrNote = source ? (id) => id && handlers.onOpenById?.(id) : setOpenRowId;

  const openRow = (!source && state.rows.find((r) => r.id === openRowId)) || null;

  return (
    <div className={`db-view ${source ? 'from-notes' : ''}`}>
      <div className="db-header">
        <IconDatabase size={20} className="db-header-icon" />
        <DbTitleField title={state.title} onRename={renameTitle} />
      </div>
      <div className="db-view-tabs">
        {state.views.map((v) => (
          <DbViewTab
            key={v.id}
            view={v}
            active={v.id === activeView.id}
            onSelect={() => setActiveView(v.id)}
            panelOpen={viewPanel?.mode === 'settings' && viewPanel.viewId === v.id}
            onToggleSettings={() =>
              setViewPanel((p) => (p?.mode === 'settings' && p.viewId === v.id ? null : { mode: 'settings', viewId: v.id }))
            }
          />
        ))}
        <DbAddViewButton panelOpen={viewPanel?.mode === 'add'} onToggle={() => setViewPanel((p) => (p?.mode === 'add' ? null : { mode: 'add' }))} />
        <div className="db-toolbar-spacer" />
        <button className="db-manage-btn" onClick={() => setSourceOpen((v) => !v)} title="Where this database's rows come from" aria-expanded={sourceOpen}>
          <IconFile size={13} /> {source ? `Notes (${found?.pages.length ?? 0})` : 'Rows'}
        </button>
        <button className="db-manage-btn" onClick={() => setManagePropsOpen(true)}>
          <IconSliders size={13} /> Properties
        </button>
        {!source && (
          <button className="db-new-row-btn" onClick={() => setOpenRowId(addRow())}>
            <IconPlus size={14} /> New
          </button>
        )}
      </div>

      {sourceOpen && <DbSourcePanel source={source} error={found?.error} firstColumn={state.columns[0]?.name} ownRows={state.rows.length} onChange={setSource} onClose={() => setSourceOpen(false)} />}
      {noteError && <p className="db-note-error">{noteError}</p>}
      {source && !handlers?.vaultIndexReady && <p className="muted small db-empty-hint">Reading notes… rows appear as they load.</p>}
      {source && handlers?.vaultIndexReady && !found?.error && found?.pages.length === 0 && <p className="muted small db-empty-hint">No notes match.</p>}

      {viewPanel && (
        <DbViewPanel
          mode={viewPanel.mode}
          view={viewPanel.mode === 'settings' ? state.views.find((v) => v.id === viewPanel.viewId) : null}
          columns={state.columns}
          canDelete={state.views.length > 1}
          onRename={(name) => updateView(viewPanel.viewId, { name })}
          onChangeGroupBy={(colId) => updateView(viewPanel.viewId, { groupByColumnId: colId })}
          onChangeCover={(colId) => updateView(viewPanel.viewId, { coverColumnId: colId })}
          onChangeDateColumn={(colId) => updateView(viewPanel.viewId, { dateColumnId: colId })}
          onChangeChartConfig={(patch) => updateView(viewPanel.viewId, patch)}
          onChangeStartColumn={(colId) => updateView(viewPanel.viewId, { startColumnId: colId })}
          onChangeEndColumn={(colId) => updateView(viewPanel.viewId, { endColumnId: colId })}
          onDelete={() => deleteView(viewPanel.viewId)}
          onAdd={addView}
          onClose={() => setViewPanel(null)}
        />
      )}

      {activeView.type === 'table' && (
        <DbTableView
          state={live}
          view={activeView}
          onSort={(colId, dir) => updateView(activeView.id, { sortColumnId: colId, sortDir: dir })}
          updateRowValue={updateRowValue}
          addRow={source ? undefined : () => addRow()}
          deleteRow={source ? undefined : deleteRow}
          onOpenRow={openRowOrNote}
          onCreateOption={addOptionAndSetValue}
          dbFile={file}
          handlers={handlers}
          linkIndex={linkIndex}
          onManageColumns={() => setManagePropsOpen(true)}
        />
      )}
      {activeView.type === 'board' && (
        <DbBoardView
          state={live}
          view={activeView}
          updateRowValue={updateRowValue}
          addRow={addRow}
          onOpenRow={openRowOrNote}
          rowTitle={rowTitle}
          deleteRow={deleteRow}
          onChangeGroupBy={(colId) => updateView(activeView.id, { groupByColumnId: colId })}
          token={handlers.token}
        />
      )}
      {activeView.type === 'gallery' && (
        <DbGalleryView state={live} view={activeView} onOpenRow={openRowOrNote} rowTitle={rowTitle} addRow={() => addRow()} handlers={handlers} />
      )}
      {activeView.type === 'calendar' && (
        <DbCalendarView
          state={live}
          view={activeView}
          onOpenRow={openRowOrNote}
          rowTitle={rowTitle}
          addRow={addRow}
          onChangeDateColumn={(colId) => updateView(activeView.id, { dateColumnId: colId })}
        />
      )}
      {activeView.type === 'chart' && (
        <DbChartView
          state={live}
          view={activeView}
          onChangeGroupBy={(colId) => updateView(activeView.id, { groupByColumnId: colId })}
          onChangeChartStyle={(chartStyle) => updateView(activeView.id, { chartStyle })}
        />
      )}
      {activeView.type === 'timeline' && (
        <DbTimelineView
          state={live}
          view={activeView}
          onOpenRow={openRowOrNote}
          rowTitle={rowTitle}
          onChangeStartColumn={(colId) => updateView(activeView.id, { startColumnId: colId })}
          onChangeEndColumn={(colId) => updateView(activeView.id, { endColumnId: colId })}
        />
      )}

      {managePropsOpen && (
        <DbManageColumnsModal
          columns={state.columns}
          onClose={() => setManagePropsOpen(false)}
          onAdd={addColumn}
          onUpdate={updateColumn}
          onDelete={deleteColumn}
          onReorder={reorderColumn}
        />
      )}

      {openRow && (
        <DbRowDetailModal
          row={openRow}
          columns={state.columns}
          onClose={() => setOpenRowId(null)}
          onChangeValue={(colId, value) => updateRowValue(openRow.id, colId, value)}
          onDelete={() => {
            deleteRow(openRow.id);
            setOpenRowId(null);
          }}
          handlers={handlers}
          linkIndex={linkIndex}
          dbFile={file}
          onCreateOption={addOptionAndSetValue}
        />
      )}
    </div>
  );
}

export { DbTitleField, DB_VIEW_TYPE_ICONS, DbViewTab, DbAddViewButton, DatabaseView };
