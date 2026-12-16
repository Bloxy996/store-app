import { useEffect, useMemo, useRef, useState, Fragment, cloneElement, isValidElement } from 'react';

import { IconCheck, IconFolder, IconListTree, IconLoader, IconMessage, IconSliders, IconTrash, IconUndo, IconZap, IconFile } from '../../components/icons.jsx';
import { flattenVaultTree, parseApplyXml } from '../compile/compileVault.js';
import { CANCELLED } from '../../lib/similarity.js';
import { normalizeCitations, askModel, buildMessages, buildPassages, loadChatSettings, messagesToText, providerInfo, providerSettings, retrievalSettings, retrieve, saveChatSettings } from './chatEngine.js';
import { MENTION_RE, buildScopeTree, mentionAtCaret, mentionTargets, mentionText, resolveMentions, resolveScope, scopeFilters, searchMentions } from './chatScope.js';
import { ChatSidebar } from './ChatSidebar.jsx';
import { renderMarkdownBlocks } from '../../lib/markdownRender.jsx';
import './chat.css';

// The conversation outlives the tab being closed and reopened; it is not
// kept across a page reload, and belongs to one store (`savedFor`).
let savedMessages = [];
let savedFor = '';
let nextId = 1;

// The ticks of the scope panel, per store and project, kept in this browser.
const scopeStorageKey = (storeId, scopeId) => `store-chat-scope:${storeId}:${scopeId}`;
function loadTicks(storeId, scopeId) {
  try {
    const v = JSON.parse(localStorage.getItem(scopeStorageKey(storeId, scopeId)) || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}
function saveTicks(storeId, scopeId, ticks) {
  try {
    if (Object.keys(ticks).length) localStorage.setItem(scopeStorageKey(storeId, scopeId), JSON.stringify(ticks));
    else localStorage.removeItem(scopeStorageKey(storeId, scopeId));
  } catch {
    // Storage unavailable: the scope lasts for this page only.
  }
}

// A question with its @[[…]] references drawn as chips.
function QuestionText({ text }) {
  return (
    <div className="chat-text">
      {text.split(MENTION_RE).map((part, i) => (i % 2 ? <span key={i} className="chat-mention">@{part}</span> : <span key={i}>{part}</span>))}
    </div>
  );
}

// Answer text with its [n] citations turned into buttons.
// A query fence in an answer is an example to read, not a live query to run.
const inertFences = (text) => text.replace(/^([^\S\n]*(?:```|~~~))[^\S\n]*(?:query|dataview)[^\S\n]*$/gm, '$1text');

// Rendered Markdown with each [n] in its text turned into a source button.
// Code is left as written; so is anything inside a component (embeds, callouts).
function withCitations(node, sources, onOpenSource, key = 'c') {
  if (typeof node === 'string') {
    const parts = node.split(/\[(\d+)\]/g);
    if (parts.length === 1) return node;
    return parts.map((part, i) => {
      if (i % 2 === 0) return part;
      const src = sources?.[Number(part) - 1];
      if (!src) return `[${part}]`;
      return (
        <button key={`${key}-${i}`} className="chat-cite" title={src.kind === 'note' ? `${src.label}\n\n${src.text}` : src.text} onClick={() => onOpenSource(src)}>
          {part}
        </button>
      );
    });
  }
  if (Array.isArray(node)) return node.map((n, i) => withCitations(n, sources, onOpenSource, `${key}-${i}`));
  if (!isValidElement(node) || (typeof node.type !== 'string' && node.type !== Fragment) || node.type === 'code' || node.type === 'pre' || node.props.children == null) return node;
  return cloneElement(node, undefined, withCitations(node.props.children, sources, onOpenSource, key));
}

// An answer as Markdown, its [n] citations as buttons that open the source.
function AnswerText({ text, sources, onOpenSource, md }) {
  const blocks = useMemo(() => renderMarkdownBlocks(inertFences(text), md.handlers, md.linkIndex, 'chat'), [text, md]);
  return <div className="chat-text chat-md">{withCitations(blocks, sources, onOpenSource)}</div>;
}

function Sources({ text, sources, onOpenSource }) {
  // Only the sources the answer cites; all of them when it cites none.
  const cited = useMemo(() => {
    const nums = new Set((text.match(/\[(\d+)\]/g) || []).map((c) => Number(c.slice(1, -1))));
    const rows = sources.map((s, i) => ({ s, n: i + 1 }));
    const used = rows.filter((r) => nums.has(r.n));
    return { rows: used.length ? used : rows, anyCited: used.length > 0 };
  }, [text, sources]);
  if (!sources.length) return null;
  return (
    <details className="chat-sources">
      <summary>
        {cited.anyCited ? `${cited.rows.length} source${cited.rows.length === 1 ? '' : 's'}` : `${cited.rows.length} passages read, none cited`}
      </summary>
      {cited.rows.map(({ s, n }) => (
        <button key={n} className="chat-source" title={s.kind === 'note' ? 'Open this note' : 'Open Sparks'} onClick={() => onOpenSource(s)}>
          <span className="chat-source-n">{n}</span>
          {s.kind === 'note' ? <IconFile size={12} /> : <IconZap size={12} />}
          <span className="chat-source-body">
            <span className="chat-source-label">{s.kind === 'note' ? s.label.replace(/^vault\//, '') : s.label}</span>
            <span className="chat-source-text">{s.text}</span>
          </span>
        </button>
      ))}
    </details>
  );
}

// The changes a reply proposes: nothing is written until Apply.
function ChangeCard({ msg, onApply, onDismiss, onUndo }) {
  const { changes, changeState, results } = msg;
  const rows = [
    ...changes.creates.map((c) => ({ verb: 'Create', path: c.path, detail: c.content })),
    ...changes.updates.map((u) => ({
      verb: 'Edit',
      path: u.path,
      detail: u.changes.map((c) => `- ${c.search.split('\n').join('\n- ')}\n+ ${c.replace.split('\n').join('\n+ ')}`).join('\n\n')
    })),
    ...changes.deletes.map((d) => ({ verb: 'Delete', path: d.path, detail: '' })),
    ...changes.sparks.map((s) => ({
      verb: 'Add spark',
      path: `${s.category || 'no category'}${s.tags.length ? ` · ${s.tags.join(', ')}` : ''}`,
      detail: s.text
    }))
  ];
  const busy = changeState === 'applying' || changeState === 'undoing';
  return (
    <div className="chat-changes">
      <div className="chat-changes-title">
        {changeState === 'applied' ? 'Changes applied' : changeState === 'undone' ? 'Changes undone' : changeState === 'dismissed' ? 'Changes dismissed' : `Proposed changes (${rows.length})`}
      </div>
      {rows.map((r, i) => (
        <details key={i} className="chat-change" open={rows.length === 1 && !results}>
          <summary>
            <span className={`chat-change-verb ${r.verb === 'Delete' ? 'danger' : ''}`}>{r.verb}</span>
            <span className="chat-change-path">{r.path.replace(/^vault\//, '')}</span>
          </summary>
          {r.detail && <pre className="chat-change-detail">{r.detail}</pre>}
        </details>
      ))}
      {results?.map((r, i) => (
        <div key={i} className={`chat-result ${r.ok ? '' : 'error'}`}>
          {r.ok ? <IconCheck size={12} /> : null}
          <span className="chat-change-path">{r.path.replace(/^vault\//, '')}</span>
          <span>{r.message}</span>
        </div>
      ))}
      {msg.changeError && <div className="chat-result error">{msg.changeError}</div>}
      <div className="chat-changes-actions">
        {changeState === 'pending' || changeState === 'applying' ? (
          <>
            <button className="ui-btn primary" disabled={busy} onClick={onApply}>
              {busy ? 'Applying…' : 'Apply'}
            </button>
            <button className="ui-btn ghost" disabled={busy} onClick={onDismiss}>
              Dismiss
            </button>
          </>
        ) : null}
        {(changeState === 'applied' || changeState === 'undoing') && msg.canUndo && (
          <button className="ui-btn" disabled={busy} onClick={onUndo}>
            <IconUndo size={13} /> {busy ? 'Undoing…' : 'Undo'}
          </button>
        )}
      </div>
    </div>
  );
}

// False when the clipboard refuses or never answers (no permission, page
// not focused), so the caller can show the text to copy by hand.
function copyText(text) {
  if (!navigator.clipboard?.writeText) return Promise.resolve(false);
  return Promise.race([
    navigator.clipboard.writeText(text).then(() => true, () => false),
    new Promise((resolve) => setTimeout(() => resolve(false), 1500))
  ]);
}

function ChatView({ tree, storeId, scopeId, sparks, sparkCategories, markdown, getBody, ensureIndexed, indexReady, onApplyChanges, onUndoChanges, onOpenNote, onOpenSparks }) {
  const [messages, setMessages] = useState(() => (savedFor === storeId ? savedMessages : []));
  const [input, setInput] = useState('');
  const [status, setStatus] = useState(''); // what a running question is doing
  const [settings, setSettings] = useState(loadChatSettings);
  const settingsRef = useRef(settings);
  const [sideTab, setSideTab] = useState(''); // '', 'scope' or 'model'
  const [ticks, setTicks] = useState(() => loadTicks(storeId, scopeId));
  const [ticksFor, setTicksFor] = useState(`${storeId}:${scopeId}`);
  const [mention, setMention] = useState(null); // { query, start, index } while "@…" is being typed
  const inputRef = useRef(null);
  const [pasteFor, setPasteFor] = useState(null); // sources of the prompt copied for another assistant
  const [pasteText, setPasteText] = useState('');
  const [manualPrompt, setManualPrompt] = useState(''); // the prompt, when the clipboard refused it
  const abortRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    savedMessages = messages;
    savedFor = storeId;
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, status]);
  useEffect(() => () => abortRef.current?.abort(), []);

  // Another project (or store) has its own ticks.
  if (ticksFor !== `${storeId}:${scopeId}`) {
    setTicksFor(`${storeId}:${scopeId}`);
    setTicks(loadTicks(storeId, scopeId));
  }
  const roots = useMemo(() => buildScopeTree(tree, sparks, sparkCategories), [tree, sparks, sparkCategories]);
  const scopeState = useMemo(() => resolveScope(roots, ticks), [roots, ticks]);
  const targets = useMemo(() => mentionTargets(roots), [roots]);
  const mentionHits = useMemo(() => (mention ? searchMentions(targets, mention.query) : []), [targets, mention?.query]);
  const cfg = providerSettings(settings);
  const provider = providerInfo(settings.provider);
  const picked = roots.reduce((n, r) => n + scopeState.get(r.key).picked, 0);
  const total = roots.reduce((n, r) => n + r.count, 0);

  const changeTicks = (next) => {
    setTicks(next);
    saveTicks(storeId, scopeId, next);
  };
  // `next` is the new settings, or (latest) => new settings.
  const changeSettings = (next) => {
    const value = typeof next === 'function' ? next(settingsRef.current) : next;
    settingsRef.current = value;
    setSettings(value);
    saveChatSettings(value);
  };

  const patch = (id, fields) => setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, ...fields } : m)));
  const push = (m) => setMessages((prev) => [...prev, { id: nextId++, ...m }]);

  const addReply = (replyText, sources, extra = {}) => {
    const parsed = parseApplyXml(replyText);
    const hasChanges = !parsed.parseError;
    push({
      role: 'assistant',
      text: normalizeCitations(hasChanges ? parsed.prose : replyText.trim()),
      sources,
      changes: hasChanges ? parsed : null,
      scopeId,
      changeState: hasChanges ? 'pending' : null,
      ...extra
    });
  };

  // Finds the passages for `question` and builds the prompt around them.
  const prepare = async (question) => {
    setStatus('Reading the store…');
    if (!indexReady) await ensureIndexed();
    const { files, folders } = flattenVaultTree(tree);
    // What is ticked in the scope panel, plus whatever the question references with @.
    const inScope = scopeFilters(roots, ticks);
    const named = resolveMentions(question, roots);
    const notes = files.filter((f) => inScope.note(f.id) || named.note(f.id)).map((f) => ({ id: f.id, path: f.path, content: getBody(f.id) || '' }));
    const pool = sparks.filter((s) => inScope.spark(s) || named.spark(s));
    const pinnedSparks = new Set(named.any ? sparks.filter(named.spark).map((s) => s.id) : []);
    const { maxPassages, contextChars, historyTurns } = retrievalSettings(settings);
    const picked = await retrieve(
      question,
      buildPassages(notes, pool),
      (p) => setStatus(p.total ? `${p.label} ${p.done}/${p.total}…` : `${p.label}…`),
      { pinned: (p) => (p.kind === 'note' ? named.note(p.id) : pinnedSparks.has(p.id)), maxPassages, contextChars }
    );
    const history = messages.filter((m) => m.text && !m.error && !m.note).map((m) => ({ role: m.role, text: m.text }));
    return { picked, unknown: named.unknown, prompt: buildMessages({ question, passages: picked, history, folders: folders.map((f) => f.path), historyTurns }) };
  };

  const run = async (viaCopy) => {
    const question = input.trim();
    if (!question || status) return;
    // A local server may need no key; the hosted services all do.
    if (!viaCopy && (!cfg.model || !cfg.baseUrl || (!cfg.key && settings.provider !== 'custom'))) {
      setSideTab('model');
      return;
    }
    setMention(null);
    setInput('');
    setPasteFor(null);
    push({ role: 'user', text: question });
    try {
      const { picked, prompt, unknown } = await prepare(question);
      if (unknown.length) push({ role: 'assistant', note: true, text: `Nothing in this store is called ${unknown.map((u) => `@[[${u}]]`).join(', ')}, so that reference was ignored.` });
      if (viaCopy) {
        const text = messagesToText(prompt);
        const copied = await copyText(text);
        setManualPrompt(copied ? '' : text);
        setPasteFor(picked);
        setPasteText('');
        push({
          role: 'assistant',
          note: true,
          text: copied
            ? 'Prompt copied. Paste it into Claude (or any assistant), then paste the reply below.'
            : 'Could not copy automatically. Copy the prompt from the box below into Claude (or any assistant), then paste the reply under it.',
          sources: picked
        });
      } else {
        setStatus('Thinking…');
        abortRef.current = new AbortController();
        const reply = await askModel({ providerId: settings.provider, cfg, messages: prompt, signal: abortRef.current.signal });
        addReply(reply.text, picked, { reasoning: reply.reasoning, meta: `${cfg.model}${reply.usage?.total_tokens ? ` · ${reply.usage.total_tokens.toLocaleString()} tokens` : ''}` });
      }
    } catch (err) {
      if (err.name !== 'AbortError' && err.message !== CANCELLED) push({ role: 'assistant', error: true, text: err.message || 'Something went wrong.' });
    } finally {
      abortRef.current = null;
      setStatus('');
    }
  };

  const apply = async (msg) => {
    // Paths in a proposal belong to the project it was made in.
    if (msg.scopeId !== scopeId) {
      patch(msg.id, { changeError: 'These changes were proposed in another project. Switch back to it to apply them.' });
      return;
    }
    patch(msg.id, { changeState: 'applying', changeError: '' });
    try {
      const res = await onApplyChanges(msg.changes);
      const u = res.undo;
      patch(msg.id, {
        changeState: 'applied',
        results: res.files,
        undo: u,
        canUndo: !!u && u.updates.length + u.created.length + u.deleted.length + u.sparkIds.length > 0
      });
    } catch (err) {
      patch(msg.id, { changeState: 'pending', changeError: err.message || 'Could not apply the changes.' });
    }
  };
  const undo = async (msg) => {
    patch(msg.id, { changeState: 'undoing', changeError: '' });
    try {
      const { changed } = await onUndoChanges(msg.undo);
      patch(msg.id, {
        changeState: 'undone',
        results: null,
        changeError: changed.length ? `${changed.join(', ')} changed after this was applied, so it was left as it is.` : ''
      });
    } catch (err) {
      patch(msg.id, { changeState: 'applied', changeError: `Undo failed: ${err.message}` });
    }
  };

  const openSource = (src) => (src.kind === 'note' ? onOpenNote(src.id) : onOpenSparks());
  // Puts the chosen reference where "@…" was being typed.
  const pickMention = (t) => {
    const el = inputRef.current;
    const end = el ? el.selectionStart : input.length;
    const insert = `${mentionText(t.target)} `;
    const next = input.slice(0, mention.start) + insert + input.slice(end);
    setInput(next);
    setMention(null);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(mention.start + insert.length, mention.start + insert.length);
    });
  };
  const trackMention = (text, caret) => {
    const m = mentionAtCaret(text, caret);
    setMention(m ? { ...m, index: 0 } : null);
  };

  return (
    <div className={`chat-page ${sideTab ? 'with-side' : ''}`}>
      <div className="chat-main">
      <div className="chat-header">
        <IconMessage size={14} />
        <span className="chat-title">Chat</span>
        <button className={`ui-btn ghost ${sideTab === 'scope' ? 'active' : ''}`} onClick={() => setSideTab((t) => (t === 'scope' ? '' : 'scope'))} title="Choose which notes and sparks the chat may read">
          <IconListTree size={13} /> {picked === total ? 'Whole store' : `${picked}/${total}`}
        </button>
        <button className={`ui-btn ghost chat-model-btn ${sideTab === 'model' ? 'active' : ''}`} onClick={() => setSideTab((t) => (t === 'model' ? '' : 'model'))} title={`${provider.label}: model, key and request settings`}>
          <IconSliders size={13} /> <span className="chat-model-name">{cfg.model ? cfg.model.slice(cfg.model.lastIndexOf('/') + 1) : 'Model'}</span>
        </button>
        <button className="ui-btn ghost" onClick={() => { abortRef.current?.abort(); setMessages([]); setPasteFor(null); }} disabled={!messages.length} title="Clear this conversation">
          <IconTrash size={13} /> New
        </button>
      </div>
      <div className="chat-list" ref={listRef}>
        {!messages.length && (
          <div className="chat-empty">
            <p>Ask about anything in your notes and sparks. Answers cite where they come from.</p>
            <p className="muted">Type @ to point it at a note, a folder or a spark category.</p>
            <p className="muted">It can also make changes: "add a spark about…", "make a note in Ideas listing…", "in Boss ideas, change…". You approve each change first.</p>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`chat-msg ${m.role} ${m.error ? 'error' : ''} ${m.note ? 'note' : ''}`}>
            {m.role === 'user' ? (
              <QuestionText text={m.text} />
            ) : m.error || m.note ? (
              <div className="chat-text">{m.text}</div>
            ) : (
              <>
                {m.reasoning && (
                  <details className="chat-reasoning">
                    <summary>Reasoning</summary>
                    <div className="chat-reasoning-text">{m.reasoning}</div>
                  </details>
                )}
                {m.text && <AnswerText text={m.text} sources={m.sources} onOpenSource={openSource} md={markdown} />}
                {m.changes && <ChangeCard msg={m} onApply={() => apply(m)} onDismiss={() => patch(m.id, { changeState: 'dismissed' })} onUndo={() => undo(m)} />}
                <Sources text={m.text || ''} sources={m.sources || []} onOpenSource={openSource} />
                {m.meta && <div className="chat-meta">{m.meta}</div>}
              </>
            )}
          </div>
        ))}
        {status && (
          <div className="chat-status">
            <IconLoader size={13} /> {status}
          </div>
        )}
      </div>
      {pasteFor && (
        <div className="chat-paste">
          {manualPrompt && (
            <textarea className="ui-input chat-paste-input" readOnly value={manualPrompt} onFocus={(e) => e.target.select()} aria-label="Prompt to copy" />
          )}
          <textarea className="ui-input chat-paste-input" placeholder="Paste the assistant's reply here…" value={pasteText} onChange={(e) => setPasteText(e.target.value)} />
          <div className="chat-paste-actions">
            <button className="ui-btn primary" disabled={!pasteText.trim()} onClick={() => { addReply(pasteText, pasteFor); setPasteFor(null); setPasteText(''); }}>
              Use reply
            </button>
            <button className="ui-btn ghost" onClick={() => setPasteFor(null)}>Cancel</button>
          </div>
        </div>
      )}
      <div className="chat-composer">
        {mention && mentionHits.length > 0 && (
          <div className="chat-mentions ui-pop" role="listbox">
            {mentionHits.map((t, i) => (
              <button
                key={t.target}
                role="option"
                aria-selected={i === mention.index}
                className={`chat-mention-row ${i === mention.index ? 'active' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pickMention(t)}
              >
                {t.kind === 'note' ? <IconFile size={12} /> : t.kind === 'folder' ? <IconFolder size={12} /> : <IconZap size={12} />}
                <span className="chat-mention-label">{t.label}</span>
                <span className="chat-mention-hint">{t.hint}</span>
              </button>
            ))}
          </div>
        )}
        <textarea
          ref={inputRef}
          className="ui-input chat-input"
          rows={2}
          placeholder="Ask your store, or tell it what to change… (@ to reference a note)"
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            trackMention(e.target.value, e.target.selectionStart);
          }}
          onClick={(e) => trackMention(e.target.value, e.target.selectionStart)}
          onBlur={() => setMention(null)}
          onKeyDown={(e) => {
            if (mention && mentionHits.length) {
              const move = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
              if (move) {
                e.preventDefault();
                setMention({ ...mention, index: (mention.index + move + mentionHits.length) % mentionHits.length });
                return;
              }
              if ((e.key === 'Enter' || e.key === 'Tab') && !e.nativeEvent.isComposing) {
                e.preventDefault();
                pickMention(mentionHits[Math.min(mention.index, mentionHits.length - 1)]);
                return;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setMention(null);
                return;
              }
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              run(false);
            }
          }}
        />
        <div className="chat-composer-actions">
          {status ? (
            <button className="ui-btn" onClick={() => abortRef.current?.abort()} disabled={!abortRef.current}>Stop</button>
          ) : (
            <button className="ui-btn primary" onClick={() => run(false)} disabled={!input.trim()}>Send</button>
          )}
          <button className="ui-btn" onClick={() => run(true)} disabled={!input.trim() || !!status} title="Copy the question, its sources and the command list, to paste into Claude">
            Copy for Claude
          </button>
        </div>
      </div>
      </div>
      {sideTab && <ChatSidebar tab={sideTab} onTab={setSideTab} onClose={() => setSideTab('')} roots={roots} ticks={ticks} onTicks={changeTicks} settings={settings} onSettings={changeSettings} />}
    </div>
  );
}

export { ChatView };
