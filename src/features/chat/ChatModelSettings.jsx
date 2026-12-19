import { useEffect, useState } from 'react';

import { IconRefresh } from '../../components/icons.jsx';
import { DEFAULT_RETRIEVAL, DEFAULT_RULES, PROVIDERS, REASONING_FORMATS, REASONING_LEVELS, SERVICE_TIERS, listModels, loadChatSettings, onChatSettingsChange, parseExtra, providerInfo, providerSettings, saveChatSettings } from './chatEngine.js';
import './chat.css';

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

// Chat's service, model, key and request settings; shown in Settings.
function ChatModelSettings() {
  const [settings, setSettings] = useState(loadChatSettings);
  useEffect(() => onChatSettingsChange(setSettings), []);
  // `next` is the new settings, or (latest) => new settings.
  const onSettings = (next) => saveChatSettings(typeof next === 'function' ? next(loadChatSettings()) : next);
  const id = settings.provider;
  const info = providerInfo(id);
  const cfg = providerSettings(settings);
  const prompt = settings.prompts.find((p) => p.id === settings.promptId) || null;
  const setPrompt = (patch) => onSettings({ ...settings, prompts: settings.prompts.map((p) => (p.id === prompt.id ? { ...p, ...patch } : p)) });
  const newPrompt = () => {
    const name = window.prompt('Name for the new instructions', '');
    if (!name?.trim()) return;
    const id = `p${Date.now().toString(36)}`;
    const text = prompt ? prompt.text : settings.rules ?? DEFAULT_RULES;
    // Added to the saved list, not this tab's copy: another tab may have saved one since.
    onSettings((latest) => ({ ...latest, prompts: [...latest.prompts, { id, name: name.trim().slice(0, 60), text }], promptId: id }));
  };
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
    <div className="chat-model-settings">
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
      <div className="chat-side-heading">Instructions to the model</div>
      <div className="chat-prompt-bar">
        <select className="ui-select" aria-label="Instructions in use" value={settings.promptId || ''} onChange={(e) => onSettings({ ...settings, promptId: e.target.value || null })}>
          <option value="">Default</option>
          {settings.prompts.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
        <button className="ui-btn" onClick={newPrompt} title="Save a copy of these instructions under a new name">New from this</button>
        {prompt && (
          <button className="ui-btn ghost" onClick={() => window.confirm(`Delete the instructions "${prompt.name}"?`) && onSettings({ ...settings, prompts: settings.prompts.filter((p) => p.id !== prompt.id), promptId: null })}>
            Delete
          </button>
        )}
      </div>
      {prompt && (
        <Field label="Name">
          <input className="ui-input" maxLength={60} value={prompt.name} onChange={(e) => setPrompt({ name: e.target.value })} />
        </Field>
      )}
      <Field label="Text" hint="How the model is told to answer and when to propose changes. The one chosen here is the one Chat uses; Chat's own list switches between them too. The command format and your folder list are added after it by the app, so Apply keeps working whatever is written here.">
        {prompt ? (
          <textarea className="ui-input chat-extra chat-rules" rows={10} value={prompt.text} onChange={(e) => setPrompt({ text: e.target.value })} />
        ) : (
          <textarea className="ui-input chat-extra chat-rules" rows={10} value={settings.rules ?? DEFAULT_RULES} onChange={(e) => onSettings({ ...settings, rules: e.target.value === DEFAULT_RULES ? null : e.target.value })} />
        )}
      </Field>
      {!prompt && settings.rules != null ? (
        <button className="ui-btn ghost" onClick={() => onSettings({ ...settings, rules: null })}>
          Reset Default to the original text
        </button>
      ) : null}
      <p className="muted chat-hint">More passages and characters give the model more of the store per question and use more of the service's limit. About 4 characters make one token.</p>
      <button className="ui-btn ghost" onClick={() => onSettings({ ...settings, providers: { ...settings.providers, [id]: { key: cfg.key } }, retrieval: {} })}>
        Reset these settings
      </button>
    </div>
  );
}

export { ChatModelSettings };
