import { useEffect, useMemo, useRef, useState } from 'react';

import { IconCheck, IconLoader, IconMessage, IconSettings, IconTrash, IconUndo, IconZap, IconFile } from '../../components/icons.jsx';
import { flattenVaultTree, parseApplyXml } from '../compile/compileVault.js';
import { CANCELLED } from '../../lib/similarity.js';
import { MODELS, normalizeCitations, citedSentences, askGroq, buildMessages, buildPassages, getChatKey, getChatModel, messagesToText, retrieve, setChatKey, setChatModel } from './chatEngine.js';
import { requestNoteJump } from '../../lib/noteJump.js';
import './chat.css';

// The conversation outlives the tab being closed and reopened; it is not
// kept across a page reload, and belongs to one store (`savedFor`).
let savedMessages = [];
let savedFor = '';
let nextId = 1;

// Answer text with its [n] citations turned into buttons.
function AnswerText({ text, sources, onOpenSource }) {
  const parts = text.split(/(\[\d+\])/g);
  return (
    <div className="chat-text">
      {parts.map((part, i) => {
        const m = /^\[(\d+)\]$/.exec(part);
        const src = m && sources?.[Number(m[1]) - 1];
        if (!src) {
          // Just the two inline marks models use most: **bold** and `code`.
          return part.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g).map((bit, j) =>
            bit.startsWith('**') && bit.length > 4 ? <strong key={`${i}-${j}`}>{bit.slice(2, -2)}</strong>
              : bit.startsWith('`') && bit.length > 2 ? <code key={`${i}-${j}`}>{bit.slice(1, -1)}</code>
                : <span key={`${i}-${j}`}>{bit}</span>
          );
        }
        return (
          <button key={i} className="chat-cite" title={src.kind === 'note' ? `${src.label}\n\n${src.text}` : src.text} onClick={() => onOpenSource(src, Number(m[1]))}>
            {m[1]}
          </button>
        );
      })}
    </div>
  );
}

// A source's passage with the sentence the answer leans on marked.
function Passage({ text, mark }) {
  const at = mark ? text.indexOf(mark) : -1;
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark>{mark}</mark>
      {text.slice(at + mark.length)}
    </>
  );
}

function Sources({ text, sources, onOpenSource }) {
  // Only the sources the answer cites; all of them when it cites none.
  const cited = useMemo(() => {
    const nums = new Set((text.match(/\[(\d+)\]/g) || []).map((c) => Number(c.slice(1, -1))));
    const rows = sources.map((s, i) => ({ s, n: i + 1 }));
    const used = rows.filter((r) => nums.has(r.n));
    return { rows: used.length ? used : rows, anyCited: used.length > 0, sentences: citedSentences(text, sources) };
  }, [text, sources]);
  if (!sources.length) return null;
  return (
    <details className="chat-sources">
      <summary>
        {cited.anyCited ? `${cited.rows.length} source${cited.rows.length === 1 ? '' : 's'}` : `${cited.rows.length} passages read, none cited`}
      </summary>
      {cited.rows.map(({ s, n }) => (
        <button key={n} className="chat-source" title={s.kind === 'note' ? 'Open this note' : 'Open Sparks'} onClick={() => onOpenSource(s, n)}>
          <span className="chat-source-n">{n}</span>
          {s.kind === 'note' ? <IconFile size={12} /> : <IconZap size={12} />}
          <span className="chat-source-body">
            <span className="chat-source-label">{s.kind === 'note' ? s.label.replace(/^vault\//, '') : s.label}</span>
            <span className={`chat-source-text${cited.sentences[n] ? ' marked' : ''}`}><Passage text={s.text} mark={cited.sentences[n]} /></span>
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

function ChatView({ tree, storeId, scopeId, sparks, getBody, ensureIndexed, indexReady, onApplyChanges, onUndoChanges, onOpenNote, onOpenSparks }) {
  const [messages, setMessages] = useState(() => (savedFor === storeId ? savedMessages : []));
  const [input, setInput] = useState('');
  const [status, setStatus] = useState(''); // what a running question is doing
  const [apiKey, setApiKey] = useState(getChatKey);
  const [model, setModel] = useState(getChatModel);
  const [showSettings, setShowSettings] = useState(false);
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

  const patch = (id, fields) => setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, ...fields } : m)));
  const push = (m) => setMessages((prev) => [...prev, { id: nextId++, ...m }]);

  const addReply = (replyText, sources) => {
    const parsed = parseApplyXml(replyText);
    const hasChanges = !parsed.parseError;
    push({
      role: 'assistant',
      text: normalizeCitations(hasChanges ? parsed.prose : replyText.trim()),
      sources,
      changes: hasChanges ? parsed : null,
      scopeId,
      changeState: hasChanges ? 'pending' : null
    });
  };

  // Finds the passages for `question` and builds the prompt around them.
  const prepare = async (question) => {
    setStatus('Reading the store…');
    if (!indexReady) await ensureIndexed();
    const { files, folders } = flattenVaultTree(tree);
    const notes = files.map((f) => ({ id: f.id, path: f.path, content: getBody(f.id) || '' }));
    const picked = await retrieve(question, buildPassages(notes, sparks), (p) =>
      setStatus(p.total ? `${p.label} ${p.done}/${p.total}…` : `${p.label}…`)
    );
    const history = messages.filter((m) => m.text && !m.error).map((m) => ({ role: m.role, text: m.text }));
    return { picked, prompt: buildMessages({ question, passages: picked, history, folders: folders.map((f) => f.path) }) };
  };

  const run = async (viaCopy) => {
    const question = input.trim();
    if (!question || status) return;
    if (!viaCopy && !apiKey) {
      setShowSettings(true);
      return;
    }
    setInput('');
    setPasteFor(null);
    push({ role: 'user', text: question });
    try {
      const { picked, prompt } = await prepare(question);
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
        const reply = await askGroq({ key: apiKey, model, messages: prompt, signal: abortRef.current.signal });
        addReply(reply, picked);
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

  const openSource = (src, n, msg) => {
    if (src.kind !== 'note') return onOpenSparks();
    // Land on the matched sentence, else on the start of the passage.
    requestNoteJump(src.id, { passage: src.text, sentence: citedSentences(msg.text, msg.sources)[n] });
    return onOpenNote(src.id);
  };
  const saveKey = (v) => {
    setApiKey(v.trim());
    setChatKey(v);
  };

  return (
    <div className="chat-page">
      <div className="chat-header">
        <IconMessage size={14} />
        <span className="chat-title">Chat</span>
        <select
          className="ui-select chat-model"
          value={model}
          onChange={(e) => {
            setModel(e.target.value);
            setChatModel(e.target.value);
          }}
          aria-label="Model"
        >
          {MODELS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
        <button className={`ui-btn ghost ${showSettings ? 'active' : ''}`} onClick={() => setShowSettings((v) => !v)} title="API key">
          <IconSettings size={13} /> Key
        </button>
        <button className="ui-btn ghost" onClick={() => { abortRef.current?.abort(); setMessages([]); setPasteFor(null); }} disabled={!messages.length} title="Clear this conversation">
          <IconTrash size={13} /> New
        </button>
      </div>
      {showSettings && (
        <div className="chat-settings">
          <label className="ui-label" htmlFor="chat-key">Groq API key</label>
          <input
            id="chat-key"
            className="ui-input"
            type="password"
            autoComplete="off"
            placeholder="gsk_…"
            value={apiKey}
            onChange={(e) => saveKey(e.target.value)}
          />
          <p className="muted chat-hint">
            Free at console.groq.com → API Keys. The key is kept in this browser only and sent only to Groq. Without a key, use Copy for
            Claude.
          </p>
        </div>
      )}
      <div className="chat-list" ref={listRef}>
        {!messages.length && (
          <div className="chat-empty">
            <p>Ask about anything in your notes and sparks. Answers cite where they come from.</p>
            <p className="muted">It can also make changes: "add a spark about…", "make a note in Ideas listing…", "in Boss ideas, change…". You approve each change first.</p>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`chat-msg ${m.role} ${m.error ? 'error' : ''} ${m.note ? 'note' : ''}`}>
            {m.role === 'user' || m.error || m.note ? (
              <div className="chat-text">{m.text}</div>
            ) : (
              <>
                {m.text && <AnswerText text={m.text} sources={m.sources} onOpenSource={(src, n) => openSource(src, n, m)} />}
                {m.changes && <ChangeCard msg={m} onApply={() => apply(m)} onDismiss={() => patch(m.id, { changeState: 'dismissed' })} onUndo={() => undo(m)} />}
                <Sources text={m.text || ''} sources={m.sources || []} onOpenSource={(src, n) => openSource(src, n, m)} />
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
        <textarea
          className="ui-input chat-input"
          rows={2}
          placeholder="Ask your store, or tell it what to change…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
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
  );
}

export { ChatView };
