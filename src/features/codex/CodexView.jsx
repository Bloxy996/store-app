import { useEffect, useMemo, useState } from 'react';

import { IconPlus, IconSettings, IconTrash } from '../../components/icons.jsx';
import { CODEX_PROPERTY, GENERAL_SCOPE, cleanKinds } from '../../lib/workspace.js';
import '../projects/workspace.css';

const PAGE_SIZE = 120;
const listText = (list) => list.join(', ');
const parseList = (text) => text.split(',').map((v) => v.trim()).filter(Boolean);

function propText(value) {
  if (value == null || value === '') return '';
  if (Array.isArray(value)) return value.map(propText).filter(Boolean).join(', ');
  if (typeof value === 'object') return value.display || value.raw || value.target || '';
  return String(value);
}

// Editor for the list of entry kinds (name, properties, headings).
function KindsEditor({ ws, onDone }) {
  const [draft, setDraft] = useState(() => ws.codexKinds.map((k) => ({ ...k, propsText: listText(k.properties), headsText: listText(k.headings) })));
  const inProject = ws.scopeId !== GENERAL_SCOPE;
  const set = (i, patch) => setDraft((d) => d.map((k, j) => (j === i ? { ...k, ...patch } : k)));
  const save = () => {
    ws.setCodexKinds(cleanKinds(draft.map((k) => ({ id: k.id, name: k.name, plural: k.plural, properties: parseList(k.propsText), headings: parseList(k.headsText) }))));
    onDone();
  };
  return (
    <div>
      <p className="muted codex-kinds-note">
        {inProject
          ? ws.codexKindsOverridden
            ? 'This project has its own entry kinds.'
            : 'This project uses the shared entry kinds. Saving here gives the project its own copy.'
          : 'These kinds apply to General and to every project without its own list.'}{' '}
        Properties and headings are filled into each new entry; existing entries are not changed.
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
          <button className="icon-btn" title="Remove kind" aria-label={`Remove ${k.name || 'kind'}`} onClick={() => setDraft((d) => d.filter((_, j) => j !== i))}>
            <IconTrash size={14} />
          </button>
          <label className="wide">
            Properties (comma separated)
            <input className="ws-input" value={k.propsText} onChange={(e) => set(i, { propsText: e.target.value })} placeholder="role, species, status" />
          </label>
          <label className="wide">
            Headings (comma separated)
            <input className="ws-input" value={k.headsText} onChange={(e) => set(i, { headsText: e.target.value })} placeholder="Appearance, Background" />
          </label>
        </div>
      ))}
      <div className="codex-kinds-actions">
        <button className="ws-btn" onClick={() => setDraft((d) => [...d, { id: '', name: '', plural: '', propsText: '', headsText: '' }])}>
          <IconPlus size={14} /> Add kind
        </button>
        {inProject && ws.codexKindsOverridden && (
          <button
            className="ws-btn"
            onClick={() => {
              ws.setCodexKinds(null);
              onDone();
            }}
          >
            Use shared kinds
          </button>
        )}
        <button className="ws-btn" onClick={onDone}>
          Cancel
        </button>
        <button className="ws-btn primary" onClick={save}>
          Save kinds
        </button>
      </div>
    </div>
  );
}

// Codex: browses the notes in the current scope whose `codex:` property
// names an entry kind, and creates new ones from that kind's template.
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

  useEffect(() => {
    handlers.ensureVaultIndexed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => setLimit(PAGE_SIZE), [kindId, query, ws.scopeId]);

  const kindById = useMemo(() => new Map(kinds.map((k) => [k.id, k])), [kinds]);
  const entries = useMemo(
    () =>
      handlers.pagesIndex.pages
        .filter((p) => ws.fileIds.has(p.file.id) && p[CODEX_PROPERTY] != null && p[CODEX_PROPERTY] !== '')
        .map((p) => ({ page: p, kindId: String(propText(p[CODEX_PROPERTY])).trim().toLowerCase() }))
        .sort((a, b) => a.page.file.name.localeCompare(b.page.file.name)),
    [handlers.pagesIndex, ws.fileIds]
  );
  const q = query.trim().toLowerCase();
  const shown = entries.filter((e) => (kindId === 'all' || e.kindId === kindId) && (!q || e.page.file.name.toLowerCase().includes(q)));
  const createKind = kindById.get(newKind) || kindById.get(kindId) || kinds[0];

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
                <IconSettings size={14} /> Entry kinds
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
                <select className="ws-input" value={createKind?.id || ''} onChange={(e) => setNewKind(e.target.value)} aria-label="Entry kind">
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
            </div>
            {!handlers.vaultIndexReady && <p className="muted ws-empty">Reading notes… entries appear as they load.</p>}
            {handlers.vaultIndexReady && shown.length === 0 && (
              <p className="muted ws-empty">
                {entries.length === 0 ? `No Codex entries in ${ws.scopeName} yet. Add one above, or give any note a "${CODEX_PROPERTY}" property set to a kind.` : 'No entries match.'}
              </p>
            )}
            <div className="codex-grid">
              {shown.slice(0, limit).map(({ page, kindId: id }) => {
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
