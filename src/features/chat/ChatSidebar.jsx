import { useEffect, useMemo, useRef, useState } from 'react';

import { IconChevronDown, IconChevronRight, IconEdit, IconFile, IconFolder, IconRefresh, IconTrash, IconX, IconZap } from '../../components/icons.jsx';
import { DEFAULT_RETRIEVAL, DEFAULT_RULES, PROVIDERS, REASONING_FORMATS, REASONING_LEVELS, SERVICE_TIERS, listModels, parseExtra, providerInfo, providerSettings } from './chatEngine.js';
import { resolveScope, setTick } from './chatScope.js';

// One row of the scope tree and, when open, the rows under it.
function ScopeNode({ node, depth, state, open, onToggleOpen, onTick }) {
  const r = state.get(node.key);
  const boxRef = useRef(null);
  useEffect(() => {
    if (boxRef.current) boxRef.current.indeterminate = r.mixed;
  }, [r.mixed]);
  const isOpen = open.has(node.key);
  const Icon = node.kind === 'note' ? IconFile : node.kind === 'folder' ? IconFolder : node.kind === 'category' ? IconZap : null;
  return (
    <>
      <div className={`chat-scope-row ${node.kind}`} style={{ paddingLeft: 4 + depth * 14 }}>
        {node.children.length ? (
          <button className="chat-scope-twist" onClick={() => onToggleOpen(node.key)} aria-label={isOpen ? 'Collapse' : 'Expand'}>
            {isOpen ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}
          </button>
        ) : (
          <span className="chat-scope-twist" />
        )}
        <label className="chat-scope-label">
          <input ref={boxRef} type="checkbox" checked={r.on && !r.mixed} onChange={() => onTick(node, !(r.on && !r.mixed))} />
          {Icon && <Icon size={12} />}
          <span className="chat-scope-name">{node.label}</span>
        </label>
        {node.kind !== 'note' && <span className="chat-scope-count">{r.picked === node.count ? node.count : `${r.picked}/${node.count}`}</span>}
      </div>
      {isOpen && node.children.map((c) => <ScopeNode key={c.key} node={c} depth={depth + 1} state={state} open={open} onToggleOpen={onToggleOpen} onTick={onTick} />)}
    </>
  );
}

function ScopeTab({ roots, ticks, onTicks }) {
  const [open, setOpen] = useState(() => new Set(roots.map((r) => r.key)));
  const state = useMemo(() => resolveScope(roots, ticks), [roots, ticks]);
  const toggleOpen = (key) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  return (
    <div className="chat-side-body">
      <p className="muted chat-hint">Only ticked notes and sparks are searched for an answer. Something you reference with @ is always read.</p>
      <div className="chat-scope-actions">
        <button className="ui-btn ghost" onClick={() => onTicks({})}>All</button>
        <button className="ui-btn ghost" onClick={() => onTicks(Object.fromEntries(roots.map((r) => [r.key, false])))}>None</button>
      </div>
      <div className="chat-scope-tree">
        {roots.map((r) => (
          <ScopeNode key={r.key} node={r} depth={0} state={state} open={open} onToggleOpen={toggleOpen} onTick={(node, value) => onTicks(setTick(ticks, node, value))} />
        ))}
      </div>
    </div>
  );
}

function Field({ label, hint, children }) {
  return (
    <label className="chat-field">
      <span className="ui-label">{label}</span>
      {children}
      {hint && <span className="muted chat-hint">{hint}</span>}
    </label>
  );
}

const TYPE_ID = '\u0000type';

function ModelTab({ settings, onSettings }) {
  const id = settings.provider;
  const info = providerInfo(id);
  const cfg = providerSettings(settings);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState('');
  const [typing, setTyping] = useState(false);
  const set = (fields) => onSettings({ ...settings, providers: { ...settings.providers, [id]: { ...settings.providers?.[id], ...fields } } });
  const setRetrieval = (fields) => onSettings({ ...settings, retrieval: { ...settings.retrieval, ...fields } });
  const models = [...new Set([...(cfg.modelList || []), ...info.models])];
  const extraError = parseExtra(cfg.extra).error;
  const text = (key, props) => <input className="ui-input" value={cfg[key]} onChange={(e) => set({ [key]: e.target.value })} {...props} />;
  const pick = (key, options) => (
    <select className="ui-select" value={cfg[key]} onChange={(e) => set({ [key]: e.target.value })}>
      <option value="">default</option>
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  );
  const loadModels = async () => {
    setLoading(true);
    setListError('');
    try {
      const modelList = await listModels(id, cfg);
      // Settings may have changed while the list loaded: add to the latest, not to this render's copy.
      onSettings((latest) => ({ ...latest, providers: { ...latest.providers, [id]: { ...latest.providers?.[id], modelList } } }));
    } catch (err) {
      setListError(err.message);
    } finally {
      setLoading(false);
    }
  };
  return (
    <div className="chat-side-body">
      <Field label="Service">
        <select className="ui-select" value={id} onChange={(e) => { setListError(''); setTyping(false); onSettings({ ...settings, provider: e.target.value }); }}>
          {PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
      </Field>
      <Field label="API key" hint={`${info.help} Kept in this browser only and sent only to this service.`}>
        {text('key', { type: 'password', autoComplete: 'off', placeholder: info.keyHint, onChange: (e) => set({ key: e.target.value.trim() }) })}
      </Field>
      <Field label="Base URL">{text('baseUrl', { placeholder: 'https://…/v1', spellCheck: false })}</Field>
      <Field label="Model" hint={listError || 'Load fetches every model this key can use. Choose "Type an id" for one that is not listed.'}>
        <span className="chat-field-row">
          <select
            className="ui-select"
            value={typing || !models.includes(cfg.model) ? TYPE_ID : cfg.model}
            onChange={(e) => {
              setTyping(e.target.value === TYPE_ID);
              if (e.target.value !== TYPE_ID) set({ model: e.target.value });
            }}
          >
            {models.map((m) => <option key={m} value={m}>{m}</option>)}
            <option value={TYPE_ID}>Type an id…</option>
          </select>
          <button type="button" className="ui-btn" onClick={loadModels} disabled={loading} title="Load this service's model list">
            <IconRefresh size={12} /> {loading ? 'Loading…' : 'Load'}
          </button>
        </span>
        {(typing || !models.includes(cfg.model)) && text('model', { placeholder: 'model id', spellCheck: false, 'aria-label': 'Model id', onFocus: () => setTyping(true) })}
      </Field>
      <Field label="Reasoning level" hint="How much the model thinks before answering. Not every model accepts every level; the service says so if not.">
        {pick('reasoningEffort', REASONING_LEVELS)}
      </Field>
      <div className="chat-field-grid">
        <Field label="Temperature">{text('temperature', { inputMode: 'decimal', placeholder: 'default' })}</Field>
        <Field label="Top-p">{text('topP', { inputMode: 'decimal', placeholder: 'default' })}</Field>
        <Field label="Reply length (tokens)">{text('maxTokens', { inputMode: 'numeric', placeholder: 'default' })}</Field>
        <Field label="Seed">{text('seed', { inputMode: 'numeric', placeholder: 'none' })}</Field>
        <Field label="Frequency penalty">{text('frequencyPenalty', { inputMode: 'decimal', placeholder: 'default' })}</Field>
        <Field label="Presence penalty">{text('presencePenalty', { inputMode: 'decimal', placeholder: 'default' })}</Field>
        <Field label="Return reasoning">{pick('includeReasoning', ['yes', 'no'])}</Field>
        <Field label="Reasoning format">{pick('reasoningFormat', REASONING_FORMATS)}</Field>
        <Field label="Service tier">{pick('serviceTier', SERVICE_TIERS)}</Field>
      </div>
      <Field label="Stop sequences" hint="One per line. The reply ends where the model would write one.">
        <textarea className="ui-input chat-extra" rows={2} spellCheck={false} value={cfg.stop} onChange={(e) => set({ stop: e.target.value })} />
      </Field>
      <Field label="Extra request fields (JSON)" hint={extraError || 'Added to every request as written, for anything this service accepts that is not listed above (response_format, search_settings, …). Blank settings above are left out, so the service uses its own default.'}>
        <textarea className={`ui-input chat-extra ${extraError ? 'invalid' : ''}`} rows={3} spellCheck={false} placeholder='{"stop": ["###"]}' value={cfg.extra} onChange={(e) => set({ extra: e.target.value })} />
      </Field>
      <div className="chat-side-heading">What is sent with a question</div>
      <div className="chat-field-grid">
        <Field label="Passages">
          <input className="ui-input" inputMode="numeric" placeholder={String(DEFAULT_RETRIEVAL.maxPassages)} value={settings.retrieval?.maxPassages ?? ''} onChange={(e) => setRetrieval({ maxPassages: e.target.value })} />
        </Field>
        <Field label="Source characters">
          <input className="ui-input" inputMode="numeric" placeholder={String(DEFAULT_RETRIEVAL.contextChars)} value={settings.retrieval?.contextChars ?? ''} onChange={(e) => setRetrieval({ contextChars: e.target.value })} />
        </Field>
        <Field label="Earlier messages">
          <input className="ui-input" inputMode="numeric" placeholder={String(DEFAULT_RETRIEVAL.historyTurns)} value={settings.retrieval?.historyTurns ?? ''} onChange={(e) => setRetrieval({ historyTurns: e.target.value })} />
        </Field>
      </div>
      <Field label="Instructions to the model" hint="How the model is told to answer and when to propose changes. The command format and your folder list are added after this by the app, so Apply keeps working whatever is written here. Left empty, the default is used.">
        <textarea className="ui-input chat-extra chat-rules" rows={10} value={settings.rules ?? DEFAULT_RULES} onChange={(e) => onSettings({ ...settings, rules: e.target.value === DEFAULT_RULES ? null : e.target.value })} />
      </Field>
      {settings.rules != null ? (
        <button className="ui-btn ghost" onClick={() => onSettings({ ...settings, rules: null })}>
          Reset instructions to the default
        </button>
      ) : null}
      <p className="muted chat-hint">More passages and characters give the model more of the store per question and use more of the service's limit. About 4 characters make one token.</p>
      <button className="ui-btn ghost" onClick={() => onSettings({ ...settings, providers: { ...settings.providers, [id]: { key: cfg.key } }, retrieval: {} })}>
        Reset these settings
      </button>
    </div>
  );
}

// Saved conversations, newest first: open, rename, delete.
function ChatsTab({ chats, currentId, onOpen, onRename, onDelete }) {
  const [editing, setEditing] = useState(null); // { id, title } while a name is being changed
  const [error, setError] = useState('');
  const attempt = (work) => {
    setError('');
    Promise.resolve(work()).catch((err) => setError(err.message || 'That did not work.'));
  };
  const finish = () => {
    const { id, title } = editing;
    setEditing(null);
    const clean = title.trim();
    if (clean && clean !== chats.find((c) => c.id === id)?.title) attempt(() => onRename(id, clean));
  };
  return (
    <div className="chat-side-body">
      <p className="muted chat-hint">Every conversation is saved to your Drive after each reply. Type @ in a question to reference one.</p>
      {error && <div className="chat-result error">{error}</div>}
      {!chats.length && <p className="muted chat-hint">No saved chats yet.</p>}
      {chats.map((c) => (
        <div key={c.id} className={`chat-saved-row ${c.id === currentId ? 'active' : ''}`}>
          {editing?.id === c.id ? (
            <input
              className="ui-input chat-saved-input"
              autoFocus
              value={editing.title}
              aria-label="Chat name"
              onChange={(e) => setEditing({ id: c.id, title: e.target.value })}
              onBlur={finish}
              onKeyDown={(e) => {
                if (e.key === 'Enter') finish();
                if (e.key === 'Escape') setEditing(null);
              }}
            />
          ) : (
            <button className="chat-saved-open" onClick={() => attempt(() => onOpen(c))} title="Open this chat">
              <span className="chat-saved-title">{c.title}</span>
              <span className="chat-saved-date">{c.modifiedTime ? new Date(c.modifiedTime).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : ''}</span>
            </button>
          )}
          <button className="ui-btn ghost chat-saved-act" onClick={() => setEditing({ id: c.id, title: c.title })} aria-label="Rename chat" title="Rename"><IconEdit size={13} /></button>
          <button className="ui-btn ghost chat-saved-act" onClick={() => attempt(() => onDelete(c))} aria-label="Delete chat" title="Delete (goes to Drive's bin)"><IconTrash size={13} /></button>
        </div>
      ))}
    </div>
  );
}

// The panel beside the conversation: saved chats, what the chat may read, and the model.
function ChatSidebar({ tab, onTab, onClose, roots, ticks, onTicks, settings, onSettings, chats, currentChatId, onOpenChat, onRenameChat, onDeleteChat }) {
  return (
    <aside className="chat-side">
      <div className="chat-side-tabs">
        <button className={`chat-side-tab ${tab === 'chats' ? 'active' : ''}`} onClick={() => onTab('chats')}>Chats</button>
        <button className={`chat-side-tab ${tab === 'scope' ? 'active' : ''}`} onClick={() => onTab('scope')}>Scope</button>
        <button className={`chat-side-tab ${tab === 'model' ? 'active' : ''}`} onClick={() => onTab('model')}>Model</button>
        <button className="ui-btn ghost chat-side-close" onClick={onClose} aria-label="Close panel"><IconX size={14} /></button>
      </div>
      {tab === 'chats' ? <ChatsTab chats={chats} currentId={currentChatId} onOpen={onOpenChat} onRename={onRenameChat} onDelete={onDeleteChat} /> : tab === 'scope' ? <ScopeTab roots={roots} ticks={ticks} onTicks={onTicks} /> : <ModelTab settings={settings} onSettings={onSettings} />}
    </aside>
  );
}

export { ChatSidebar };
