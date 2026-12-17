import { useCallback, useEffect, useMemo, useState } from 'react';

import { IconPlus, IconSettings, IconTrash } from '../../components/icons.jsx';
import { GENERAL_SCOPE, TYPE_PROPERTY, cleanKinds, noteTypeId } from '../../lib/workspace.js';
import { DbTableView } from '../database/DbViews.jsx';
import '../database/database.css';
import '../projects/workspace.css';

const PAGE_SIZE = 120;
const listText = (list) => list.join(', ');
const parseList = (text) => text.split(',').map((v) => v.trim()).filter(Boolean);
const NAME_COLUMN = '__name';
const VIEW_STORAGE = 'vault_codex_view';
// Properties are typed as "role, status = alive | dead": the part after "="
// lists that property's suggested values.
const propsText = (k) => k.properties.map((p) => (k.values?.[p]?.length ? `${p} = ${k.values[p].join(' | ')}` : p)).join(', ');
function parseProps(text) {
  const properties = [];
  const values = {};
  parseList(text).forEach((part) => {
    const [name, ...rest] = part.split('=');
    const key = name.trim();
    if (!key) return;
    properties.push(key);
    const list = rest.join('=').split('|').map((v) => v.trim()).filter(Boolean);
    if (list.length) values[key] = list;
  });
  return { properties, values };
}
// What a table cell edits: the property as written in the note.
function cellText(value) {
  if (value == null || value === '') return '';
  if (Array.isArray(value)) return value.map(cellText).filter(Boolean).join(', ');
  if (typeof value === 'object') return value.raw || value.display || value.target || '';
  return String(value);
}

function propText(value) {
  if (value == null || value === '') return '';
  if (Array.isArray(value)) return value.map(propText).filter(Boolean).join(', ');
  if (typeof value === 'object') return value.display || value.raw || value.target || '';
  return String(value);
}

// Editor for the list of note types (name, properties, headings).
function KindsEditor({ ws, onDone }) {
  const [draft, setDraft] = useState(() => ws.codexKinds.map((k) => ({ ...k, propsText: propsText(k), headsText: listText(k.headings) })));
  const inProject = ws.scopeId !== GENERAL_SCOPE;
  const set = (i, patch) => setDraft((d) => d.map((k, j) => (j === i ? { ...k, ...patch } : k)));
  const save = () => {
    ws.setCodexKinds(cleanKinds(draft.map((k) => ({ id: k.id, name: k.name, plural: k.plural, ...parseProps(k.propsText), inserts: k.inserts, headings: parseList(k.headsText) }))));
    onDone();
  };
  return (
    <div>
      <p className="muted codex-kinds-note">
        {inProject
          ? ws.codexKindsOverridden
            ? 'This project has its own note types.'
            : 'This project uses the shared note types. Saving here gives the project its own copy.'
          : 'These types apply to General and to every project without its own list.'}{' '}
        A note takes a type from its "{TYPE_PROPERTY}" property. A type's properties and headings are filled into each new note of it and offered when you type "{TYPE_PROPERTY}: …" in a note; existing notes are not changed. After a property, "= a | b" lists
        suggested values.
      </p>
      {draft.map((k, i) => (
        <div className="codex-kind-editor" key={i}>
          <label>
            Name
            <input className="ws-input" value={k.name} onChange={(e) => set(i, { name: e.target.value })} placeholder="Character" />
          </label>
          <label>
            Plural
            <input className="ws-input" value={k.plural} onChange={(e) => set(i, { plural: e.target.value })} placeholder="Characters" />
          </label>
          <button className="icon-btn" title="Remove type" aria-label={`Remove ${k.name || 'type'}`} onClick={() => setDraft((d) => d.filter((_, j) => j !== i))}>
            <IconTrash size={14} />
          </button>
          <label className="wide">
            Properties (comma separated)
            <input className="ws-input" value={k.propsText} onChange={(e) => set(i, { propsText: e.target.value })} placeholder="role, species, status = alive | dead" />
          </label>
          <label className="wide">
            Headings (comma separated)
            <input className="ws-input" value={k.headsText} onChange={(e) => set(i, { headsText: e.target.value })} placeholder="Appearance, Background" />
          </label>
        </div>
      ))}
      <div className="codex-kinds-actions">
        <button className="ws-btn" onClick={() => setDraft((d) => [...d, { id: '', name: '', plural: '', propsText: '', headsText: '' }])}>
          <IconPlus size={14} /> Add type
        </button>
        {inProject && ws.codexKindsOverridden && (
          <button
            className="ws-btn"
            onClick={() => {
              ws.setCodexKinds(null);
              onDone();
            }}
          >
            Use shared types
          </button>
        )}
        <button className="ws-btn" onClick={onDone}>
          Cancel
        </button>
        <button className="ws-btn primary" onClick={save}>
          Save types
        </button>
      </div>
    </div>
  );
}

// Codex: the notes in the current scope that have a note type (`type:`, or
// the older `codex:`), as a table per type (the Database table, one column
// per property, cells write the note's frontmatter) or as cards. Creates
// new notes from a type's template.
function CodexView({ handlers }) {
  const ws = handlers.workspace;
  const kinds = ws.codexKinds;
  const [kindId, setKindId] = useState('all');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [editingKinds, setEditingKinds] = useState(false);
  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState('');
  const [busy, setBusy] = useState(false);
  const [layout, setLayoutState] = useState(() => (localStorage.getItem(VIEW_STORAGE) === 'cards' ? 'cards' : 'table'));
  const setLayout = (next) => {
    setLayoutState(next);
    localStorage.setItem(VIEW_STORAGE, next);
  };
  const [sort, setSort] = useState({ sortColumnId: null, sortDir: 'asc' });
  const [cellError, setCellError] = useState('');

  useEffect(() => {
    handlers.ensureVaultIndexed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => setLimit(PAGE_SIZE), [kindId, query, ws.scopeId]);
  useEffect(() => setSort({ sortColumnId: null, sortDir: 'asc' }), [kindId]);

  const kindById = useMemo(() => new Map(kinds.map((k) => [k.id, k])), [kinds]);
  const entries = useMemo(
    () =>
      handlers.pagesIndex.pages
        .filter((p) => ws.fileIds.has(p.file.id))
        .map((p) => ({ page: p, kindId: noteTypeId(p) }))
        .filter((e) => e.kindId)
        .sort((a, b) => a.page.file.name.localeCompare(b.page.file.name)),
    [handlers.pagesIndex, ws.fileIds]
  );
  const q = query.trim().toLowerCase();
  const shown = entries.filter((e) => (kindId === 'all' || e.kindId === kindId) && (!q || e.page.file.name.toLowerCase().includes(q)));
  const createKind = kindById.get(newKind) || kindById.get(kindId) || kinds[0];

  // The table's columns: the selected type's properties, or for All every
  // property of a type that has a note showing.
  const tableState = useMemo(() => {
    const keys = [];
    const add = (k) => (k?.properties || []).forEach((p) => !keys.some((x) => x.toLowerCase() === p.toLowerCase()) && keys.push(p));
    if (kindId === 'all') Array.from(new Set(shown.map((e) => e.kindId))).forEach((id) => add(kindById.get(id)));
    else add(kindById.get(kindId));
    const columns = [
      { id: NAME_COLUMN, name: 'Name', type: 'text', readOnly: true },
      ...(kindId === 'all' ? [{ id: TYPE_PROPERTY, name: 'Type', type: 'text' }] : []),
      ...keys.map((key) => ({ id: key, name: key, type: 'text' }))
    ];
    const rows = shown.map(({ page, kindId: id }) => {
      const values = { [NAME_COLUMN]: page.file.name, [TYPE_PROPERTY]: id };
      keys.forEach((key) => (values[key] = cellText(page[key.toLowerCase()])));
      return { id: page.file.id, values };
    });
    return { columns, rows };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handlers.pagesIndex, ws.fileIds, kindId, q, kindById]);
  const tableView = useMemo(() => ({ ...sort, visibleColumnIds: tableState.columns.map((c) => c.id) }), [sort, tableState]);
  const writeCell = useCallback(
    async (fileId, key, value) => {
      setCellError('');
      try {
        // A note typed by the older `codex:` property keeps that key.
        const page = handlers.pagesIndex.byId.get(fileId);
        const target = key === TYPE_PROPERTY && page?.codex != null && page.codex !== '' ? 'codex' : key;
        await handlers.setNoteProperty(fileId, target, value || '');
      } catch (err) {
        setCellError(`Couldn't save "${key}": ${err.message}`);
      }
    },
    [handlers]
  );

  const create = async (e) => {
    e.preventDefault();
    if (!newName.trim() || !createKind || busy) return;
    setBusy(true);
    try {
      await ws.createCodexEntry(createKind, newName.trim());
      setNewName('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ws-page">
      <div className="ws-page-inner">
        <div className="codex-head">
          <h1 className="ws-title">Codex · {ws.scopeName}</h1>
          {!editingKinds && ws.canEdit && (
            <div className="codex-head-actions">
              <button className="ws-btn" onClick={() => setEditingKinds(true)}>
                <IconSettings size={14} /> Note types
              </button>
            </div>
          )}
        </div>
        {editingKinds ? (
          <KindsEditor ws={ws} onDone={() => setEditingKinds(false)} />
        ) : (
          <>
            {ws.canEdit && kinds.length > 0 && (
              <form className="codex-new" onSubmit={create}>
                <input className="ws-input" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New entry name" aria-label="New entry name" />
                <select className="ws-input" value={createKind?.id || ''} onChange={(e) => setNewKind(e.target.value)} aria-label="Note type">
                  {kinds.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.name}
                    </option>
                  ))}
                </select>
                <button className="ws-btn primary" type="submit" disabled={!newName.trim() || busy}>
                  <IconPlus size={14} /> Add entry
                </button>
              </form>
            )}
            <div className="codex-filters">
              <div className="codex-kind-tabs">
                <button className={`codex-kind-tab ${kindId === 'all' ? 'active' : ''}`} onClick={() => setKindId('all')}>
                  All ({entries.length})
                </button>
                {kinds.map((k) => (
                  <button key={k.id} className={`codex-kind-tab ${kindId === k.id ? 'active' : ''}`} onClick={() => setKindId(k.id)}>
                    {k.plural} ({entries.filter((e) => e.kindId === k.id).length})
                  </button>
                ))}
              </div>
              <input className="ws-input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter by name" aria-label="Filter entries by name" />
              <div className="codex-layout" role="group" aria-label="Layout">
                <button className={`codex-kind-tab ${layout === 'table' ? 'active' : ''}`} onClick={() => setLayout('table')}>
                  Table
                </button>
                <button className={`codex-kind-tab ${layout === 'cards' ? 'active' : ''}`} onClick={() => setLayout('cards')}>
                  Cards
                </button>
              </div>
            </div>
            {cellError && <p className="codex-error">{cellError}</p>}
            {!handlers.vaultIndexReady && <p className="muted ws-empty">Reading notes… entries appear as they load.</p>}
            {handlers.vaultIndexReady && shown.length === 0 && (
              <p className="muted ws-empty">
                {entries.length === 0 ? `No typed notes in ${ws.scopeName} yet. Add one above, or give any note a "${TYPE_PROPERTY}" property.` : 'No entries match.'}
              </p>
            )}
            {layout === 'table' && shown.length > 0 && (
              <div className="codex-table">
                <DbTableView
                  state={tableState}
                  view={tableView}
                  limit={limit}
                  onSort={(sortColumnId, sortDir) => setSort({ sortColumnId, sortDir })}
                  updateRowValue={writeCell}
                  onOpenRow={(id) => handlers.onOpenById(id)}
                  onCreateOption={() => {}}
                  handlers={handlers}
                />
              </div>
            )}
            <div className="codex-grid">
              {layout === 'cards' && shown.slice(0, limit).map(({ page, kindId: id }) => {
                const kind = kindById.get(id);
                const props = (kind?.properties || [])
                  .map((key) => [key, propText(page[key.toLowerCase()])])
                  .filter(([, v]) => v)
                  .slice(0, 3);
                return (
                  <button key={page.file.id} className="codex-entry" onClick={() => handlers.onOpenById(page.file.id)}>
                    <span className="codex-entry-kind">{kind?.name || id}</span>
                    <span className="codex-entry-name">{page.file.name}</span>
                    {props.map(([key, v]) => (
                      <span key={key} className="codex-entry-props">
                        {key}: {v}
                      </span>
                    ))}
                  </button>
                );
              })}
            </div>
            {shown.length > limit && (
              <button className="ws-btn" style={{ marginTop: 14 }} onClick={() => setLimit((n) => n + PAGE_SIZE)}>
                Show more
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export { CodexView };
