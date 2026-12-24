import { useEffect, useMemo, useRef, useState, Fragment, cloneElement, isValidElement } from 'react';

import { IconCheck, IconChevronDown, IconCopy, IconFolder, IconListTree, IconLoader, IconMessage, IconPlus, IconSliders, IconUndo, IconZap, IconFile, IconChartBar } from '../../components/icons.jsx';
import { useClickOutside } from '../../hooks/useClickOutside.js';
import { flattenVaultTree, parseApplyXml } from '../compile/compileVault.js';
import { CANCELLED, runSimilarityJob } from '../../lib/similarity.js';
import { SEND_MODES, activeRules, parseHandoff, normalizeCitations, askModel, buildMessages, buildRequestBody, buildPassages, loadChatSettings, onChatSettingsChange, messagesToText, providerInfo, providerSettings, retrievalSettings, retrieve, saveChatSettings } from './chatEngine.js';
import { MAX_ROUNDS, parseLookupTags, runLookups, stripLookups } from './chatTools.js';
import { MAX_MEDIA_BYTES, mediaSize, readChatMedia } from './chatMedia.js';
import { chatMediaKind } from './chatMediaKinds.js';
import { MENTION_RE, buildScopeTree, loadChatScope, mentionAtCaret, mentionTargets, mentionText, resolveMentions, resolveScope, scopeFilters, scopeStorageKey, searchMentions } from './chatScope.js';
import { ChatSidebar } from './ChatSidebar.jsx';
import { ClaudeUsage } from './ClaudeUsage.jsx';
import { foldRepeats, hasRepeats, loadLimits, parseLimits, saveLimits, untilText } from './chatLimits.js';
import { chatTitleFrom, chatTranscript } from '../../lib/chatStore.js';
import { READABLE_KINDS, fileText } from '../../lib/fileText.js';
import { editRow, isFileEdit } from '../../lib/fileEdits.js';
import { BUILT_IN_TIMELINE, emptyTimeline } from '../timeline/timelineState.js';
import { checkOutsideLinks, dropLinks, newOutsideLinks } from '../../lib/outsideLinks.js';
import { renderMarkdownBlocks } from '../../lib/markdownRender.jsx';
import './chat.css';

const MANAGE = '\u0000manage';

// The conversation outlives the tab being closed and reopened; it is not
// kept across a page reload, and belongs to one store (`savedFor`).
let savedMessages = [];
let savedFor = '';
// Which saved chat (lib/chatStore.js) that conversation is: `key` changes with every new or opened one.
let savedChat = { key: 1, id: '', title: '' };
let savedInput = ''; // the unsent question, so leaving Chat (for Settings, say) keeps it
// Saves run one at a time and outlive the view, like the conversation itself.
let saving = Promise.resolve();
let lastChatKey = 1; // keys are unique across panes, since `keyFiles` is shared
const keyFiles = new Map(); // conversation key -> { id, title } of the file it was saved as
let nextId = 1;

// The ticks of the scope panel, per store and project, kept in this browser.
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

// While a reply is still being written: its prose, without the commands that follow.
function streamProse(text) {
  const at = text.search(/(?:^|\n)[^\S\n]*(?:(?:```|~~~)\w*[^\S\n]*\n[^\S\n]*)?<(?:update|create|delete|spark)\b/);
  return { prose: normalizeCitations(at < 0 ? text : text.slice(0, at)), commands: at >= 0 };
}

// A line or sentence the model wrote over and over, shown once with its count.
function Repeat({ seg }) {
  return (
    <div className="chat-repeat" title={`Written ${seg.count.toLocaleString()} times in a row`}>
      {seg.text.trim()} <span className="chat-repeat-count">(×{seg.count.toLocaleString()})</span>
    </div>
  );
}

// Reasoning as plain text, repeats folded. Display only: the text itself is unchanged.
function ReasoningText({ text, pending }) {
  const segs = useMemo(() => foldRepeats(text, !pending), [text, pending]);
  return <div className="chat-reasoning-text">{segs.map((seg, i) => (seg.count > 1 ? <Repeat key={i} seg={seg} /> : <div key={i}>{seg.text}</div>))}</div>;
}

// An answer, repeats folded; without any it is one Markdown block as before.
function Answer({ text, pending, ...rest }) {
  const segs = useMemo(() => foldRepeats(text, !pending, true), [text, pending]);
  if (!hasRepeats(segs)) return <AnswerText text={text} {...rest} />;
  return segs.map((seg, i) => (seg.count > 1 ? <Repeat key={i} seg={seg} /> : <AnswerText key={i} text={seg.text} {...rest} />));
}

// Copies `text`; says so on the button for a moment.
// Date and time a prompt was sent or a reply arrived; absent on chats saved before times were kept.
function MessageTime({ at }) {
  if (!at) return null;
  const d = new Date(at);
  return (
    <time className="chat-msg-time" dateTime={d.toISOString()} title={d.toLocaleString()}>
      {d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
    </time>
  );
}

function CopyButton({ text, label }) {
  const [state, setState] = useState('');
  useEffect(() => {
    if (!state) return undefined;
    const t = setTimeout(() => setState(''), 1500);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <button className="chat-copy" title={label} aria-label={label} onClick={async () => setState((await copyText(text)) ? 'Copied' : 'Could not copy')}>
      {state === 'Copied' ? <IconCheck size={12} /> : <IconCopy size={12} />} {state || 'Copy'}
    </button>
  );
}

const LIMIT_NAMES = { requests: 'Requests', tokens: 'Tokens' };

// One bar per limit the service reported with its last reply.
function LimitBars({ service, entry }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!entry?.limits?.length) return null;
  return (
    <div className="chat-limits" aria-label={`${service} limits`}>
      {entry.limits.map((l) => {
        // Past its reset time the allowance is whole again.
        const renewed = l.resetAt != null && now >= l.resetAt;
        const left = renewed ? l.limit : l.remaining;
        const used = l.limit - left;
        return (
          <div key={l.name} className="chat-limit" title={`${service}, as of its last reply`}>
            <div className="chat-limit-text">
              <span className="chat-limit-name">{LIMIT_NAMES[l.name] || l.name}</span>
              <span>{used.toLocaleString()} / {l.limit.toLocaleString()} used · {left.toLocaleString()} left</span>
              {l.resetAt != null && !renewed && <span className="chat-limit-reset">full again in {untilText(l.resetAt - now)}</span>}
            </div>
            <div className="chat-limit-bar" role="progressbar" aria-valuemin={0} aria-valuemax={l.limit} aria-valuenow={used}>
              <span className={used / l.limit >= 0.9 ? 'high' : ''} style={{ width: `${Math.min(100, (used / l.limit) * 100)}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

const secs = (ms) => `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`;
const FINISH = { stop: 'finished', length: 'reply length reached', content_filter: 'stopped by the service\'s filter', tool_calls: 'asked for a tool' };

// What was done for this question, step by step; open while it runs.
function Steps({ steps, pending }) {
  const last = steps[steps.length - 1];
  return (
    <details className="chat-steps" open={pending || undefined}>
      <summary>
        {pending ? <IconLoader size={12} /> : null}
        {pending ? last.label : `How this was answered (${steps.length} steps)`}
      </summary>
      <ol>
        {steps.map((st) => (
          <li key={st.key} className={st.state}>{st.label}</li>
        ))}
      </ol>
    </details>
  );
}

// Everything the service returned besides the answer and its reasoning.
function ReplyInfo({ info }) {
  const u = info.usage || {};
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v).toLocaleString() : '');
  const reasoningTokens = u.completion_tokens_details?.reasoning_tokens;
  const cached = u.prompt_tokens_details?.cached_tokens;
  const tokens = [
    u.prompt_tokens != null && `${n(u.prompt_tokens)} sent${cached ? ` (${n(cached)} cached)` : ''}`,
    u.completion_tokens != null && `${n(u.completion_tokens)} written${reasoningTokens ? ` (${n(reasoningTokens)} reasoning)` : ''}`,
    u.total_tokens != null && `${n(u.total_tokens)} total`
  ].filter(Boolean);
  const time = [
    info.firstMs != null && `first words after ${secs(info.firstMs)}`,
    `${secs(info.totalMs)} in all`,
    u.completion_tokens && u.completion_time ? `${Math.round(u.completion_tokens / u.completion_time)} tokens a second` : '',
    u.queue_time != null && `queued ${secs(u.queue_time * 1000)}`
  ].filter(Boolean);
  const usageRest = { ...u };
  ['prompt_tokens', 'completion_tokens', 'total_tokens'].forEach((k) => delete usageRest[k]);
  const rows = [
    ['Service', info.service],
    ['Model', info.model || info.asked],
    ['Ended', info.stopped ? 'stopped by you' : info.finish ? `${FINISH[info.finish] || info.finish}` : ''],
    ['Tokens', tokens.join(' · ')],
    ['Time', time.join(' · ')],
    ['Settings sent', info.sent],
    ['Service tier', info.tier],
    ['Limits left', Object.entries(info.limits || {}).map(([k, v]) => `${k}: ${v}`).join(' · ')],
    ['Request id', info.id],
    ['Fingerprint', info.fingerprint]
  ].filter((r) => r[1]);
  const rest = { ...(Object.keys(usageRest).length ? { usage: usageRest } : {}), ...info.other };
  const head = [info.model || info.asked, u.total_tokens != null && `${n(u.total_tokens)} tokens`, secs(info.totalMs), info.stopped && 'stopped'].filter(Boolean);
  return (
    <details className="chat-info">
      <summary>{head.join(' · ')}</summary>
      <dl>
        {rows.map(([k, v]) => (
          <Fragment key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </Fragment>
        ))}
      </dl>
      {Object.keys(rest).length > 0 && <pre className="chat-info-raw">{JSON.stringify(rest, null, 2)}</pre>}
    </details>
  );
}

function Sources({ text, sources, onOpenSource }) {
  // Every passage the model was given, numbered as in the answer; the ones it cited are marked.
  const nums = useMemo(() => new Set((text.match(/\[(\d+)\]/g) || []).map((c) => Number(c.slice(1, -1)))), [text]);
  if (!sources.length) return null;
  const cited = sources.filter((_, i) => nums.has(i + 1)).length;
  return (
    <details className="chat-sources">
      <summary>
        {sources.length} passage{sources.length === 1 ? '' : 's'} read, {cited || 'none'} cited
      </summary>
      {sources.map((s, i) => (
        <button key={i} className={`chat-source ${nums.has(i + 1) ? 'cited' : ''}`} title={`${nums.has(i + 1) ? 'Cited in the answer. ' : 'Read, not cited. '}${s.kind === 'note' ? 'Open this note' : s.kind === 'chat' ? 'Open this chat' : 'Open Sparks'}`} onClick={() => onOpenSource(s)}>
          <span className="chat-source-n">{i + 1}</span>
          {s.kind === 'note' ? <IconFile size={12} /> : s.kind === 'chat' ? <IconMessage size={12} /> : <IconZap size={12} />}
          <span className="chat-source-body">
            <span className="chat-source-label">{s.kind === 'note' ? s.label.replace(/^vault\//, '') : s.label}</span>
            <span className="chat-source-text">{s.text}</span>
          </span>
        </button>
      ))}
    </details>
  );
}

// One of the smaller commands as a row of the change card.
const chatPath = (space, path) => space ? `[${space}] ${path}` : path;

function actionRow(a) {
  if (a.type === 'rename') return { verb: 'Rename', path: `${a.path} → ${a.to}`, detail: '' };
  if (a.type === 'move') return { verb: 'Move', path: `${a.path} → ${chatPath(a.toSpace, (a.to || 'vault').replace(/\/+$/, '') + '/')}`, detail: '' };
  if (a.type === 'folder') return { verb: 'New folder', path: a.path, detail: '' };
  if (a.type === 'property') return { verb: a.value ? 'Set property' : 'Remove property', path: a.path, detail: a.value ? `${a.key}: ${a.value}` : a.key };
  if (a.type === 'edit-spark')
    return {
      verb: 'Edit spark',
      path: a.id,
      detail: [a.text != null && `text: ${a.text}`, a.category != null && `category: ${a.category || '(none)'}`, a.tags && `tags: ${a.tags.join(', ') || '(none)'}`, a.links && `links: ${a.links.join(', ') || '(none)'}`, a.images && `images: ${a.images.join(', ') || '(none)'}`, a.removeImages?.length && `remove images: ${a.removeImages.join(', ')}`].filter(Boolean).join('\n')
    };
  if (a.type === 'sort') return { verb: 'Save sort', path: a.name, detail: `${a.kinds || 'text'} sparks in ${a.categories}` };
  if (a.type === 'delete-sort') return { verb: 'Delete sort', path: a.name, detail: '' };
  if (a.type === 'delete-spark') return { verb: 'Delete spark', path: a.id, detail: '' };
  if (a.type === 'reorder-spark-categories') return { verb: 'Reorder spark categories', path: 'Sparks', detail: a.order.join('\n') };
  if (isFileEdit(a.type)) return editRow(a);
  return { verb: 'Add to dictionary', path: a.word, detail: '' };
}

// The changes a reply proposes: nothing is written until Apply.
function ChangeCard({ msg, onApply, onDismiss, onUndo }) {
  const { changes, changeState, results } = msg;
  const rows = [
    ...changes.creates.map((c) => ({ verb: 'Create', path: chatPath(c.space, c.path), detail: c.content })),
    ...changes.updates.map((u) => ({
      verb: 'Edit',
      path: chatPath(u.space, u.path),
      detail: u.changes.map((c) => `- ${c.search.split('\n').join('\n- ')}\n+ ${c.replace.split('\n').join('\n+ ')}`).join('\n\n')
    })),
    ...changes.deletes.map((d) => ({ verb: 'Delete', path: chatPath(d.space, d.path), detail: '' })),
    ...changes.sparks.map((s) => ({
      verb: 'Add spark',
      path: `${s.category || 'no category'}${s.tags.length ? ` · ${s.tags.join(', ')}` : ''}`,
      detail: s.text
    })),
    ...(changes.actions || []).map((a) => {
      const row = actionRow(a);
      return { ...row, path: chatPath(a.space, row.path) };
    })
  ];
  const busy = changeState === 'applying' || changeState === 'undoing';
  const checking = msg.links === 'checking';
  const links = Array.isArray(msg.links) ? msg.links : [];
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
      {changeState === 'pending' && (checking || links.length > 0) && (
        <div className="chat-links">
          <div className="chat-links-title">{checking ? 'Checking that the outside links load…' : 'Outside links'}</div>
          {links.map((l) => (
            <div key={l.url} className={`chat-result ${l.state === 'gone' ? 'error' : ''}`}>
              {l.state === 'ok' ? <IconCheck size={12} /> : null}
              <a className="chat-change-path" href={l.url} target="_blank" rel="noreferrer noopener">{l.url}</a>
              <span>{l.state === 'ok' ? 'Loads' : l.state === 'gone' ? 'No such page: link removed' : l.state === 'unknown' ? 'Could not be checked: open it yourself' : 'Not checked (needs Google sign-in)'}</span>
            </div>
          ))}
        </div>
      )}
      {msg.changeError && <div className="chat-result error">{msg.changeError}</div>}
      <div className="chat-changes-actions">
        {changeState === 'pending' || changeState === 'applying' ? (
          <>
            <button className="ui-btn primary" disabled={busy || checking} onClick={onApply}>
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

// Databases, boards, flowcharts and timelines already downloaded, by file id.
const docTexts = new Map(); // id -> { modifiedTime, content }

function ChatView({ tree, storeId, scopeId, lookups, sparks, sparkCategories, chats, markdown, getBody, getFileContent, getFileBlob, ensureIndexed, indexReady, onApplyChanges, onUndoChanges, onOpenNote, onOpenSparks, onOpenSettings, pasteRequest, onPasteRequestHandled }) {
  const [messages, setMessages] = useState(() =>
    savedFor !== storeId
      ? []
      : // A reply that was still running when Chat was closed was cancelled with it.
        savedMessages.map((m) => (m.pending ? { ...m, pending: false, thinking: false, notice: [m.notice, 'This reply was cancelled when Chat was closed.'].filter(Boolean).join(' ') } : m))
  );
  const [chat, setChat] = useState(() => (savedFor === storeId ? savedChat : { key: ++lastChatKey, id: '', title: '' }));
  const chatRef = useRef(chat);
  chatRef.current = chat;
  const [saveError, setSaveError] = useState('');
  const [input, setInput] = useState(() => (savedFor === storeId ? savedInput : ''));
  useEffect(() => {
    savedInput = input;
  }, [input]);
  const [status, setStatus] = useState(''); // what a running question is doing
  const [settings, setSettings] = useState(loadChatSettings);
  // Edited in Settings; every open Chat follows.
  useEffect(() => onChatSettingsChange(setSettings), []);
  const [limits, setLimits] = useState(loadLimits); // { [provider id]: { limits, at } }
  const noteLimits = (providerId, headers) => {
    const parsed = parseLimits(headers);
    if (!parsed.length) return;
    setLimits((prev) => {
      const next = { ...prev, [providerId]: { limits: parsed, at: Date.now() } };
      saveLimits(next);
      return next;
    });
  };
  const [sideTab, setSideTab] = useState(''); // '', 'chats', 'scope' or 'usage'
  const [ticks, setTicks] = useState(() => loadChatScope(storeId, scopeId));
  const [ticksFor, setTicksFor] = useState(`${storeId}:${scopeId}`);
  const [mention, setMention] = useState(null); // { query, start, index } while "@…" is being typed
  const inputRef = useRef(null);
  const [pasteFor, setPasteFor] = useState(null); // sources and question of the prompt copied for another assistant
  const [pasteText, setPasteText] = useState('');
  const [resume, setResume] = useState(null); // a reply paused at the lookup limit: { id, picked, prompt }
  const pasteFileRef = useRef(null);
  const [manualPrompt, setManualPrompt] = useState(''); // the prompt, when the clipboard refused it
  const abortRef = useRef(null);
  const listRef = useRef(null);
  const stickRef = useRef(true); // follow new text unless the user scrolled up

  useEffect(() => {
    savedMessages = messages;
    savedFor = storeId;
    savedChat = chat;
    const el = listRef.current;
    if (el && sideTab !== 'usage' && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages, status, chat, sideTab]);
  useEffect(() => () => abortRef.current?.abort(), []);

  // Saves the conversation to Drive once it has an answer, and again after
  // each change to it. The first save names it after the first question.
  // Each save is queued with the messages it was started for, so New, opening
  // another chat or closing the tab right after a reply still saves that reply.
  useEffect(() => {
    if (status || !messages.some((m) => m.role === 'assistant' && m.text && !m.pending && !m.error && !m.note)) return;
    const { key } = chat;
    saving = saving.then(async () => {
      const known = keyFiles.get(key) || { id: chat.id, title: chat.title };
      const title = known.title || chatTitleFrom(messages.find((m) => m.role === 'user')?.text);
      try {
        const id = await chats.save(known.id, title, messages, storeId);
        keyFiles.set(key, { id, title });
        setSaveError('');
        if (savedChat.key === key && !savedChat.id) savedChat = { ...savedChat, id, title };
        setChat((c) => (c.key === key && !c.id ? { ...c, id, title } : c));
      } catch (err) {
        if (chatRef.current.key === key) setSaveError(`This chat could not be saved to Drive: ${err.message || 'unknown error'}`);
      }
    });
  }, [messages, status, chat.key]);

  const startChat = (next, list = []) => {
    abortRef.current?.abort();
    setPasteFor(null);
    setResume(null);
    setSaveError('');
    setChat({ key: ++lastChatKey, id: '', title: '', ...next });
    setMessages(list.map((m) => ({ ...m, id: nextId++ })));
    stickRef.current = true;
  };
  const openChat = async (c) => {
    if (c.id === chatRef.current.id) return;
    const list = await chats.load(c.id);
    startChat({ id: c.id, title: c.title }, list);
  };
  const renameChat = async (id, title) => {
    await chats.rename(id, title);
    setChat((c) => (c.id === id ? { ...c, title } : c));
  };
  const deleteChat = async (c) => {
    await chats.remove(c.id);
    if (c.id === chatRef.current.id) startChat({});
  };

  // Another project (or store) has its own ticks.
  if (ticksFor !== `${storeId}:${scopeId}`) {
    setTicksFor(`${storeId}:${scopeId}`);
    setTicks(loadChatScope(storeId, scopeId));
  }
  const roots = useMemo(() => buildScopeTree(tree, sparks, sparkCategories), [tree, sparks, sparkCategories]);
  const scopeState = useMemo(() => resolveScope(roots, ticks), [roots, ticks]);
  const targets = useMemo(() => mentionTargets(roots, chats.list), [roots, chats.list]);
  const mentionHits = useMemo(() => (mention ? searchMentions(targets, mention.query) : []), [targets, mention?.query]);
  const cfg = providerSettings(settings);
  const provider = providerInfo(settings.provider);
  const picked = roots.reduce((n, r) => n + scopeState.get(r.key).picked, 0);
  const total = roots.reduce((n, r) => n + r.count, 0);

  const changeTicks = (next) => {
    setTicks(next);
    saveTicks(storeId, scopeId, next);
  };
  // `at` is when a prompt was sent and when a reply finished arriving.
  const patch = (id, fields) => setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, ...fields, ...(fields.pending === false && m.pending ? { at: Date.now() } : {}) } : m)));
  const push = (m) => setMessages((prev) => [...prev, { id: nextId++, at: Date.now(), ...m }]);

  // A finished reply as message fields: its prose, and the changes it proposes.
  const replyFields = (replyText, sources, allowChanges = true) => {
    const parsed = parseApplyXml(replyText);
    const hasChanges = allowChanges && !parsed.parseError;
    return {
      text: normalizeCitations(stripLookups(hasChanges ? parsed.prose : replyText)),
      sources,
      changes: hasChanges ? parsed : null,
      scopeId,
      changeState: hasChanges ? 'pending' : null
    };
  };
  const addReply = (replyText, sources) => push({ role: 'assistant', ...replyFields(replyText, sources) });

  // Outside links in a proposal are checked before it can be applied: one
  // whose page does not exist is taken out of the changes.
  const linkChecks = useRef(new Set());
  useEffect(() => {
    messages.forEach((m) => {
      if (!m.changes || m.changeState !== 'pending' || Array.isArray(m.links) || linkChecks.current.has(m.id)) return;
      const urls = newOutsideLinks(m.changes);
      if (!urls.length) {
        if (m.links !== undefined) patch(m.id, { links: [] });
        return;
      }
      linkChecks.current.add(m.id);
      patch(m.id, { links: 'checking' });
      checkOutsideLinks(urls).then((res) => {
        linkChecks.current.delete(m.id);
        const links = res || urls.map((url) => ({ url, state: 'unchecked' }));
        const kept = dropLinks(m.changes, links.filter((l) => l.state === 'gone').map((l) => l.url));
        const left = kept.updates.length + kept.creates.length + kept.deletes.length + kept.sparks.length + (kept.actions || []).length;
        patch(m.id, { links, changes: kept, ...(left ? {} : { changeState: 'dismissed', changeError: 'Nothing is left to change: every link it proposed points to a page that does not exist.' }) });
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages]);

  // A reply written elsewhere (to "Copy for Claude" or a Compile export) with no prompt of ours before it.
  const openPaste = () => {
    setManualPrompt('');
    setPasteText('');
    setPasteFor({ sources: [] });
  };
  useEffect(() => {
    if (!pasteRequest) return;
    setSideTab((tab) => tab === 'usage' ? '' : tab);
    openPaste();
    onPasteRequestHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pasteRequest]);

  // Finds the passages for `question` and builds the prompt around them.
  // `step(key, label, state)` reports each thing done, as it is done.
  const prepare = async (question, step, handOff = false) => {
    if (!indexReady) {
      step('load', 'Loading the text of every note…');
      await ensureIndexed();
    }
    const { files, folders, nodes } = flattenVaultTree(tree);
    step('load', `Note text ready (${files.length.toLocaleString()} notes in this project)`, 'done');
    // What is ticked in the scope panel, plus whatever the question references with @.
    const inScope = scopeFilters(roots, ticks);
    const named = resolveMentions(question, roots, chats.list);
    const notes = files.filter((f) => inScope.note(f.id) || named.note(f.id)).map((f) => ({ id: f.id, path: f.path, content: getBody(f.id) || '' }));
    // Databases, boards, flowcharts and timelines are downloaded when first
    // needed (and again after they change) and read as plain text.
    const docs = [];
    const names = new Map();
    const walkDocs = (node) => {
      if (node.doc && (inScope.note(node.id) || named.note(node.id))) docs.push(node);
      node.children.forEach(walkDocs);
    };
    walkDocs(roots[0]);
    // Every file's name, pictures and PDFs included: a board's file cards point at any of them.
    const walkNames = (nodes) => (nodes || []).forEach((n) => (n.type === 'folder' ? walkNames(n.children) : names.set(n.id, n.name.replace(/\.md$/i, ''))));
    walkNames(tree);
    const noteCount = notes.length;
    if (docs.length) {
      const stale = docs.filter((d) => docTexts.get(d.id)?.modifiedTime !== d.modifiedTime);
      let failed = 0;
      let unread = 0;
      if (stale.length) {
        step('docs', `Downloading ${stale.length.toLocaleString()} database, board, flowchart and timeline file${stale.length === 1 ? '' : 's'}…`);
        const queue = stale.slice();
        await Promise.all(
          Array.from({ length: Math.min(6, queue.length) }, async () => {
            for (let d = queue.shift(); d; d = queue.shift()) {
              try {
                docTexts.set(d.id, { modifiedTime: d.modifiedTime, content: await getFileContent(d.id) });
              } catch {
                failed++;
              }
            }
          })
        );
      }
      docs.forEach((d) => {
        // Turned into text on each question, so a file card on a board shows the file's current name.
        const saved = docTexts.get(d.id);
        let text = '';
        try {
          text = saved ? fileText(d.doc, saved.content, (id) => names.get(id) || '') : '';
        } catch {
          unread++;
        }
        if (text) notes.push({ id: d.id, path: `vault/${d.path} (${READABLE_KINDS[d.doc]})`, content: text });
      });
      step('docs', `Read ${docs.length.toLocaleString()} structured file${docs.length === 1 ? '' : 's'} (${stale.length.toLocaleString()} downloaded)${failed ? `; ${failed} could not be downloaded and ${failed === 1 ? 'was' : 'were'} left out` : ''}${unread ? `; ${unread} could not be read and ${unread === 1 ? 'was' : 'were'} left out` : ''}`, failed || unread ? 'warn' : 'done');
    }
    const pool = sparks.filter((s) => inScope.spark(s) || named.spark(s));
    const pinnedSparks = new Set(named.any ? sparks.filter(named.spark).map((s) => s.id) : []);
    // A referenced saved chat is read as its questions and answers.
    const chatTexts = new Map();
    if (named.chats.length) {
      step('chats', `Reading ${named.chats.length} saved chat${named.chats.length === 1 ? '' : 's'}…`);
      await Promise.all(named.chats.map(async (c) => chatTexts.set(c.id, { path: `saved chat "${c.title}"`, content: chatTranscript(c.id === chat.id ? messages : await chats.load(c.id)) })));
      step('chats', `Read ${named.chats.length} saved chat${named.chats.length === 1 ? '' : 's'}: ${named.chats.map((c) => c.title).join(', ')}`, 'done');
    }
    step('scope', `Searching ${noteCount.toLocaleString()} of ${files.length.toLocaleString()} notes${docs.length ? `, ${docs.length.toLocaleString()} other file${docs.length === 1 ? '' : 's'}` : ''} and ${pool.length.toLocaleString()} of ${sparks.length.toLocaleString()} sparks (scope panel${named.any ? ' plus your @ references' : ''})`, 'done');
    const { maxPassages, contextChars, historyTurns } = retrievalSettings(settings);
    const all = buildPassages([...notes, ...[...chatTexts].map(([id, c]) => ({ id, ...c }))], pool).map((p) => (chatTexts.has(p.id) ? { ...p, kind: 'chat' } : p));
    const limits = { maxPassages, contextChars };
    const find = (query, onStage) =>
      retrieve(query, all, (p) => step('score', p.total ? `${p.label} ${p.done.toLocaleString()}/${p.total.toLocaleString()}…` : `${p.label}…`), {
        pinned: (p) => p.kind === 'chat' || (p.kind === 'note' ? named.note(p.id) : pinnedSparks.has(p.id)),
        ...limits,
        onStage
      });
    const picked = await find(question, (name, d) => {
      if (name === 'split') step('split', `Cut into ${d.passages.toLocaleString()} passages (${d.fromNotes.toLocaleString()} from notes, ${d.sparks.toLocaleString()} sparks)`, 'done');
      if (name === 'scored') step('score', `Scored ${d.count.toLocaleString()} passages by meaning`, 'done');
      if (name === 'picked') step('pick', `Picked the best ${d.count} (${d.chars.toLocaleString()} characters; limits ${maxPassages} passages, ${contextChars.toLocaleString()} characters)${d.pinned ? `, ${d.pinned} of them referenced with @ and placed first` : ''}`, 'done');
    });
    const history = messages.filter((m) => m.text && !m.error && !m.note).map((m) => ({ role: m.role, text: m.text }));
    const referencedMedia = nodes.filter((n) => named.note(n.id) && chatMediaKind(n)).map((n) => `${n.path} (${chatMediaKind(n)})`);
    const prompt = buildMessages({ question, passages: picked, history, folders: folders.map((f) => f.path), historyTurns, rules: activeRules(settings), handOff, referencedMedia });
    return { picked, unknown: named.unknown, prompt, earlier: prompt.length - 2 };
  };

  // What the model's lookups read (chatTools.js): everything of this space that is ticked in the scope panel.
  const lookupStore = async (question = '') => {
    if (!indexReady) await ensureIndexed();
    const inScope = scopeFilters(roots, ticks);
    const named = resolveMentions(question, roots, chats.list);
    const shown = sparks.filter((s) => inScope.spark(s) || named.spark(s));
    const makeStore = (flat, space, current) => {
      const timeline = { id: BUILT_IN_TIMELINE, path: BUILT_IN_TIMELINE, name: 'Timeline.builtin', kind: 'timeline', doc: 'timeline', type: 'file' };
      // The active Chat saves ticks under the Drive root id, including General and Drafts.
      const filters = current ? inScope : scopeFilters(
        buildScopeTree([...space.tree, timeline], sparks, sparkCategories),
        loadChatScope(storeId, space.rootId || space.id)
      );
      const nodes = flat.nodes.filter((n) => filters.note(n.id) || (current && chatMediaKind(n) && named.note(n.id)));
      const names = new Map((current ? flat.nodes : nodes).map((n) => [n.id, n.name.replace(/\.md$/i, '')]));
      const linkIndex = space.linkIndex;
      const allowed = (record) => names.has(record.id);
      const scopedLinks = current ? linkIndex : {
        ...linkIndex,
        records: linkIndex.records.filter(allowed),
        byBasenameKey: new Map([...linkIndex.byBasenameKey].map(([key, records]) => [key, records.filter(allowed)])),
        byRelativePath: new Map([...linkIndex.byRelativePath].filter(([, record]) => allowed(record)))
      };
      const visibleSparks = current ? shown : shown.filter(filters.spark);
      let passages = null;
      return {
        ...lookups,
        ...space,
        linkIndex: scopedLinks,
        // The built-in Timeline page of this space is listed and read like a file, under a fixed path, when notes are ticked in the scope panel.
        nodes: [...nodes.map((n) => ({ ...n, doc: READABLE_KINDS[n.kind] ? n.kind : null })), ...(filters.note(BUILT_IN_TIMELINE) ? [timeline] : [])],
        folders: flat.folders.map((f) => f.path),
        getBody,
        sparks: visibleSparks,
        readMedia: (kind, id, from) => readChatMedia({ kind, id, from, readBlob: getFileBlob, readFile: getFileContent }),
        readDoc: async (n) => fileText(n.kind, n.id === BUILT_IN_TIMELINE ? JSON.stringify(space.timeline || emptyTimeline()) : await getFileContent(n.id), (id) => names.get(id) || '', { ids: true }),
        byMeaning: async (query) => {
          passages = passages || buildPassages(nodes.filter((n) => n.kind === 'note').map((n) => ({ id: n.id, path: n.path, content: getBody(n.id) || '' })), visibleSparks);
          return retrieve(query, passages, () => {}, { maxPassages: 8, contextChars: 5000 });
        },
        spell: async (text, markdown) => {
          const known = new Set(lookups.dictionary);
          names.forEach((n) => (n.toLowerCase().match(/[a-z']+/g) || []).forEach((w) => known.add(w)));
          return (await runSimilarityJob('spellDocs', { docs: [{ id: 'x', text, markdown }], known: [...known] }))[0]?.issues || [];
        }
      };
    };
    const current = makeStore(flattenVaultTree(tree), lookups, true);
    const cached = new Map([[lookups.spaceId, current]]);
    const forSpace = (name) => {
      const space = lookups.getSpaceData(name);
      if (!space) return null;
      if (!cached.has(space.id)) cached.set(space.id, makeStore(flattenVaultTree(space.tree), space, false));
      return cached.get(space.id);
    };
    return {
      ...current,
      forSpace,
      // Sparks are vault-wide, so count the selected sparks only once.
      allSpaces: () => lookups.allSpaceNames.map(({ id }) => {
        const store = forSpace(id);
        return store && (id === lookups.spaceId ? store : { ...store, sparks: [] });
      }).filter(Boolean)
    };
  };
  // Copies `text` for the other assistant and opens the box its reply is pasted into.
  const handToClipboard = async (text, context) => {
    const copied = await copyText(text);
    setManualPrompt(copied ? '' : text);
    setPasteFor(context);
    setPasteText('');
    return copied;
  };
  // A pasted reply: one that asks for lookups gets their results to carry back; any other is the answer.
  const usePasted = async () => {
    const wanted = parseHandoff(pasteText) == null ? parseLookupTags(pasteText) : [];
    if (!wanted.length || parseApplyXml(pasteText).parseError === null) {
      addReply(pasteText, pasteFor.sources);
      setPasteFor(null);
      setPasteText('');
      return;
    }
    setStatus('busy');
    try {
      const question = pasteFor.storeId === storeId && pasteFor.scopeId === scopeId ? pasteFor.question : '';
      const res = await runLookups(await lookupStore(question), wanted, { manual: true });
      const copied = await handToClipboard(res.text, pasteFor);
      push({
        role: 'assistant',
        note: true,
        steps: res.ran.map((r, i) => ({ key: `l${i}`, label: `Looked up ${r.label} (${r.chars.toLocaleString()} characters)`, state: r.failed ? 'warn' : 'done' })),
        text: copied
          ? `The reply asked for ${wanted.length} lookup${wanted.length === 1 ? '' : 's'}. The results are copied: paste them into the same conversation, then paste its next reply below.`
          : `The reply asked for ${wanted.length} lookup${wanted.length === 1 ? '' : 's'}. Could not copy the results automatically: copy them from the box below into the same conversation, then paste its next reply under it.`
      });
    } catch (err) {
      push({ role: 'assistant', error: true, text: err.message || 'The lookups failed.' });
    } finally {
      setStatus('');
    }
  };

  const mode = settings.sendMode;
  const sendMode = SEND_MODES.find((m) => m.id === mode) || SEND_MODES[0];
  // Asks the model with `convo`, runs the lookups its reply asks for, and asks
  // again, up to MAX_ROUNDS times. `convo` grows with each round.
  // -> { reply, limitHit }
  const askRounds = async (convo, step, { onAsk = () => {}, onDelta = () => {}, onReply = () => {}, onAgain = () => {}, key = 'look', question } = {}) => {
    let store = null;
    for (let round = 0; ; round += 1) {
      onAsk();
      abortRef.current = new AbortController();
      const reply = await askModel({
        providerId: settings.provider,
        cfg,
        messages: convo,
        signal: abortRef.current.signal,
        onLimits: (h) => noteLimits(settings.provider, h),
        onDelta
      });
      onReply(reply);
      const wanted = reply.finish && reply.finish !== 'length' && parseHandoff(reply.text) == null && parseApplyXml(reply.text).parseError !== null ? parseLookupTags(reply.text) : [];
      if (!wanted.length) return { reply, limitHit: false };
      step(`${key}${round}`, `Looking up: ${wanted.map((l) => l.name).join(', ')}…`);
      store = store || (await lookupStore(question));
      const used = convo.reduce((sum, m) => sum + (Array.isArray(m.content) ? m.content.reduce((n, p) => n + mediaSize(p), 0) : 0), 0);
      const res = await runLookups(store, wanted, { mediaBudget: MAX_MEDIA_BYTES - used });
      // Stop pressed while the lookups ran: no further request is sent.
      if (abortRef.current?.signal.aborted) throw new DOMException('Stopped', 'AbortError');
      step(`${key}${round}`, `Looked up ${res.ran.map((r) => `${r.label} (${r.chars.toLocaleString()} characters${r.failed ? ', failed' : ''})`).join(' · ')}`, res.ran.some((r) => r.failed) ? 'warn' : 'done');
      convo.push({ role: 'assistant', content: reply.text }, { role: 'user', content: res.content });
      if (round + 1 >= MAX_ROUNDS) return { reply, limitHit: true };
      onAgain();
    }
  };

  // A wait that Stop ends.
  const pause = (ms) =>
    new Promise((resolve, reject) => {
      abortRef.current = new AbortController();
      const t = setTimeout(resolve, ms);
      abortRef.current.signal.addEventListener('abort', () => {
        clearTimeout(t);
        reject(new DOMException('Stopped', 'AbortError'));
      });
    });

  // "Send for each note": the instruction is run once per note named with @,
  // each given whole, and every proposal lands in one list for one Apply.
  const runEach = async (question, id, step) => {
    if (!indexReady) {
      step('load', 'Loading the text of every note…');
      await ensureIndexed();
    }
    const { files, folders } = flattenVaultTree(tree);
    const named = resolveMentions(question, roots, chats.list);
    const notes = files.filter((f) => named.note(f.id));
    const instruction = question.replace(MENTION_RE, '').replace(/[ \t]+$/gm, '').trim();
    if (!notes.length || !instruction) {
      patch(id, { pending: false, note: true, text: !notes.length ? 'Name the notes to run this for with @: a note, or a folder (@[[Folder/]]) for every note in it.' : 'Write the instruction to run for each note, next to the @ references.' });
      return;
    }
    if (notes.length > 20 && !window.confirm(`This sends at least ${notes.length} requests to ${provider.label}, one per note. Go on?`)) {
      setMessages((prev) => prev.filter((m) => m.id !== id));
      return;
    }
    step('load', `Running once for each of ${notes.length.toLocaleString()} notes`, 'done');
    const merged = { updates: [], creates: [], deletes: [], sparks: [], actions: [], prose: '', parseError: null };
    const lines = [];
    let done = 0;
    let ended = '';
    for (let i = 0; i < notes.length && !ended; i += 1) {
      const f = notes[i];
      const key = `note${i}`;
      const tag = `${i + 1}/${notes.length} ${f.path}`;
      step(key, `${tag}…`);
      const prompt = buildMessages({
        question: `${instruction}\n\n(One run of a batch: this same instruction is run once for each of ${notes.length} notes. This run is for ${f.path} only, given whole above. Reply in one or two lines, plus commands if something should change.)`,
        passages: [{ kind: 'note', id: f.id, label: f.path, text: getBody(f.id) || '' }],
        folders: folders.map((x) => x.path),
        historyTurns: 0,
        rules: activeRules(settings)
      });
      try {
        let out = null;
        // One conversation across retries: a retry goes on from the lookups already answered.
        const convo = prompt.slice();
        for (let tries = 0; !out; tries += 1) {
          try {
            out = await askRounds(convo, step, { key: `${key}look${tries}-` });
          } catch (err) {
            // Paced to the service: wait out a rate limit it gave a time for, a few times.
            if (!(err.retryAfter > 0) || err.retryAfter > 120 || tries >= 3) throw err;
            step(key, `${tag}: waiting ${Math.ceil(err.retryAfter)} s for ${provider.label}'s limit…`);
            await pause((err.retryAfter + 1) * 1000);
          }
        }
        const { reply, limitHit } = out;
        const parsed = parseApplyXml(reply.text);
        const whole = !limitHit && !!reply.finish && reply.finish !== 'length';
        const count = whole && !parsed.parseError ? parsed.updates.length + parsed.creates.length + parsed.deletes.length + parsed.sparks.length + parsed.actions.length : 0;
        if (count) ['updates', 'creates', 'deletes', 'sparks', 'actions'].forEach((k) => merged[k].push(...parsed[k]));
        const said = normalizeCitations(stripLookups(parsed.parseError ? reply.text : parsed.prose)).trim().slice(0, 600);
        lines.push(`**${f.path}**: ${limitHit ? `stopped after ${MAX_ROUNDS} rounds of lookups.` : !whole ? 'the reply was cut short, so nothing is proposed.' : said || (count ? '' : 'nothing to say.')}${count ? ` (${count} change${count === 1 ? '' : 's'})` : ''}`);
        step(key, `${tag}: ${count ? `${count} change${count === 1 ? '' : 's'} proposed` : 'no changes'}`, whole ? 'done' : 'warn');
        done += 1;
      } catch (err) {
        const stopped = err.name === 'AbortError' || err.message === CANCELLED;
        step(key, `${tag}: ${stopped ? 'stopped by you' : 'failed'}`, 'warn');
        if (stopped) ended = 'Stopped by you';
        else {
          lines.push(`**${f.path}**: failed. ${err.message || ''}`);
          // A limit that will not clear soon, or a refused key, fails every later note the same way.
          if (err.retryAfter != null || /API key/.test(err.message || '')) ended = 'Stopped';
        }
      }
    }
    const found = merged.updates.length + merged.creates.length + merged.deletes.length + merged.sparks.length + merged.actions.length;
    if (found) step('changes', 'Collected the proposed changes; nothing is saved until you press Apply', 'done');
    patch(id, {
      pending: false,
      thinking: false,
      text: `${ended ? `${ended} after ${done} of ${notes.length} notes.` : `Ran for ${notes.length} note${notes.length === 1 ? '' : 's'}.`}\n\n${lines.join('\n\n')}`,
      sources: [],
      changes: found ? merged : null,
      scopeId,
      changeState: found ? 'pending' : null
    });
  };

  const [sendOpen, setSendOpen] = useState(false);
  const sendRef = useRef(null);
  useClickOutside(sendRef, () => setSendOpen(false));
  // `resume`: a reply that stopped at the lookup limit goes on from where it was.
  const run = async (resume = null) => {
    const viaCopy = mode === 'copy';
    const question = resume ? '' : input.trim();
    if ((!question && !resume) || status) return;
    // A local server may need no key; the hosted services all do.
    if (mode !== 'copy' && (!cfg.model || !cfg.baseUrl || (!cfg.key && settings.provider !== 'custom'))) {
      onOpenSettings('chat');
      return;
    }
    setResume(null);
    if (!resume) {
      setMention(null);
      setInput('');
    }
    setPasteFor(null);
    setStatus('busy');
    stickRef.current = true;
    const id = nextId++;
    setMessages((prev) => [...prev, ...(resume ? [] : [{ id: nextId++, role: 'user', text: question, at: Date.now() }]), { id, role: 'assistant', pending: true, text: '', steps: [{ key: 'start', label: 'Starting…' }] }]);
    const step = (key, label, state = 'run') =>
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== id) return m;
          const steps = m.steps.filter((st) => st.key !== 'start');
          const at = steps.findIndex((st) => st.key === key);
          const next = { key, label, state };
          return { ...m, steps: at < 0 ? [...steps, next] : steps.map((st, i) => (i === at ? next : st)) };
        })
      );
    let seen = { text: '', reasoning: '' }; // what has streamed in so far
    let frame = 0;
    let picked = [];
    let sentAt = performance.now();
    const info = { service: provider.label, asked: cfg.model };
    try {
      if (mode === 'each' && !resume) {
        await runEach(question, id, step);
        return;
      }
      const prep = resume || (await prepare(question, step, mode === 'hybrid'));
      picked = prep.picked;
      const pasteContext = { sources: picked, storeId, scopeId, question: resume?.question || question };
      const promptChars = prep.prompt.reduce((n, m) => n + (Array.isArray(m.content) ? m.content.reduce((sum, p) => sum + (p.text?.length || 0), 0) : m.content.length), 0);
      const unknownNote = prep.unknown.length ? `Nothing in this store is called ${prep.unknown.map((u) => `@[[${u}]]`).join(', ')}, so that reference was ignored.` : '';
      if (viaCopy) {
        const text = messagesToText(prep.prompt);
        const copied = await handToClipboard(text, pasteContext);
        step('send', copied ? `Copied the prompt (${text.length.toLocaleString()} characters: instructions, ${picked.length} passages, ${prep.earlier} earlier messages, your question)` : 'The browser refused to copy the prompt', copied ? 'done' : 'warn');
        patch(id, {
          pending: false,
          note: true,
          notice: unknownNote,
          text: copied
            ? 'Prompt copied. Paste it into Claude (or any assistant), then paste the reply below.'
            : 'Could not copy automatically. Copy the prompt from the box below into Claude (or any assistant), then paste the reply under it.',
          sources: picked
        });
        return;
      }
      const { model: _m, messages: _msgs, ...sent } = buildRequestBody(settings.provider, cfg, prep.prompt);
      info.sent = Object.entries(sent).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ');
      if (!resume) step('send', `Sent to ${provider.label}, model ${cfg.model}: ${promptChars.toLocaleString()} characters (instructions, ${picked.length} passages, ${prep.earlier} earlier messages, your question)${info.sent ? `, with ${info.sent}` : ''}`, 'done');
      step('wait', 'Waiting for the first words…');
      patch(id, { notice: unknownNote, sources: picked });
      abortRef.current = new AbortController();
      sentAt = performance.now();
      const show = () => {
        frame = 0;
        const { prose: raw, commands } = streamProse(seen.text);
        const prose = stripLookups(raw);
        step('wait', `First words after ${secs(firstAt - sentAt)}`, 'done');
        if (seen.reasoning) step('think', seen.text ? `Reasoned (${seen.reasoning.length.toLocaleString()} characters)` : 'Reasoning…', seen.text ? 'done' : 'run');
        if (seen.text) step('write', commands ? 'Writing the changes…' : 'Writing the answer…');
        patch(id, { text: prose, reasoning: seen.reasoning, thinking: !seen.text });
      };
      let firstAt = 0;
      const convo = prep.prompt.slice();
      const { reply, limitHit } = await askRounds(convo, step, {
        question: resume?.question || question,
        onAsk: () => {
          firstAt = 0;
          seen = { text: '', reasoning: '' };
          sentAt = performance.now();
        },
        onDelta: (v) => {
          seen = v;
          if (!firstAt) firstAt = performance.now();
          if (!frame) frame = requestAnimationFrame(show);
        },
        onReply: (r) => {
          cancelAnimationFrame(frame);
          frame = 0;
          seen = r;
        },
        onAgain: () => {
          step('wait', 'Waiting for the first words…');
          patch(id, { text: '', thinking: true });
        }
      });
      if (limitHit) {
        step('write', `Stopped after ${MAX_ROUNDS} rounds of lookups`, 'warn');
        setResume({ id, picked, prompt: convo, unknown: [], earlier: prep.earlier, question: resume?.question || question });
        patch(id, { pending: false, thinking: false, text: stripLookups(reply.text) || `Paused after ${MAX_ROUNDS} rounds of lookups, so a loop cannot use up the service's limit. Continue lets it go on.`, sources: picked, note: true });
        return;
      }
      const handoff = mode === 'hybrid' ? parseHandoff(reply.text) : null;
      if (handoff != null) {
        const text = `${messagesToText([...convo, { role: 'assistant', content: reply.text }])}\n\n---\n\nYou are the stronger assistant this was handed off to. Take over from here: finish the user's request using everything above. The same lookups and commands are open to you; the user carries your replies back to the app.`;
        const copied = await handToClipboard(text, pasteContext);
        step('write', `${provider.label} handed off: ${handoff.split('\n')[0].slice(0, 160)}`, 'done');
        step('send', copied ? `Copied the hand-off (${text.length.toLocaleString()} characters)` : 'The browser refused to copy the hand-off', copied ? 'done' : 'warn');
        patch(id, {
          pending: false,
          thinking: false,
          note: true,
          reasoning: reply.reasoning,
          text: `${handoff}\n\n${copied ? 'Handed off: the question, what was looked up and these notes are copied. Paste them into Claude (or any assistant), then paste the reply below.' : 'Handed off, but could not copy automatically. Copy the box below into Claude (or any assistant), then paste the reply under it.'}`,
          sources: picked
        });
        return;
      }
      const { text: _text, reasoning: _reasoning, ...rest } = reply;
      if (reply.firstMs != null) step('wait', `First words after ${secs(reply.firstMs)}`, 'done');
      if (reply.reasoning) step('think', `Reasoned (${reply.reasoning.length.toLocaleString()} characters)`, 'done');
      step('write', `Reply finished after ${secs(reply.totalMs)} (${FINISH[reply.finish] || reply.finish || 'no stop reason given'})`, reply.finish === 'length' ? 'warn' : 'done');
      // A reply that ran out of length, or whose stream ended without saying it was done, may stop mid-command: show it, propose nothing.
      const fields = replyFields(reply.text, picked, !!reply.finish && reply.finish !== 'length');
      if (fields.changes) step('changes', 'Read the changes it proposes; nothing is saved until you press Apply', 'done');
      patch(id, { ...fields, pending: false, thinking: false, reasoning: reply.reasoning, info: { ...info, ...rest } });
    } catch (err) {
      cancelAnimationFrame(frame);
      const stopped = err.name === 'AbortError' || err.message === CANCELLED;
      if (stopped && (seen.text || seen.reasoning)) {
        // Stopped part-way: keep what was written, as text only.
        step('write', 'Stopped by you before the reply was finished', 'warn');
        patch(id, { ...replyFields(streamProse(seen.text).prose, picked, false), pending: false, thinking: false, reasoning: seen.reasoning, info: { ...info, stopped: true, totalMs: performance.now() - sentAt } });
      } else if (stopped) {
        setMessages((prev) => prev.filter((m) => m.id !== id));
      } else {
        step('error', 'Failed', 'warn');
        patch(id, { pending: false, thinking: false, error: true, text: err.message || 'Something went wrong.' });
      }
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
        canUndo: !!u && Boolean(u.updates.length || u.created.length || u.deleted.length || u.sparkIds.length || u.folders.length || u.renames.length || u.moves.length || u.words.length || u.sparksBefore || u.timelines.length || u.categoryOrder || u.sorts.length)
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

  const openSource = (src) => {
    if (src.kind === 'note') onOpenNote(src.id);
    else if (src.kind === 'chat') openChat({ id: src.id, title: chats.list.find((c) => c.id === src.id)?.title || '' }).catch((err) => setSaveError(`That chat could not be opened: ${err.message || 'unknown error'}`));
    else onOpenSparks();
  };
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

  const showUsage = sideTab === 'usage';
  return (
    <div className={`chat-page ${sideTab && !showUsage ? 'with-side' : ''}`}>
      <div className={`chat-main${showUsage ? ' show-claude-usage' : ''}`}>
      <div className="chat-header">
        <IconMessage size={14} />
        <span className="chat-title" title={chat.title || 'Chat'}>{chat.title || 'Chat'}</span>
        <button className={`ui-btn ghost ${sideTab === 'chats' ? 'active' : ''}`} onClick={() => setSideTab((t) => (t === 'chats' ? '' : 'chats'))} title="Saved chats">
          <IconMessage size={13} /> {chats.list.length || ''}
        </button>
        <button className={`ui-btn ghost ${sideTab === 'scope' ? 'active' : ''}`} onClick={() => setSideTab((t) => (t === 'scope' ? '' : 'scope'))} title="Choose which notes and sparks the chat may read">
          <IconListTree size={13} /> <span className="chat-hdr-label">{picked === total ? 'Whole store' : `${picked}/${total}`}</span>
        </button>
        <button className="ui-btn ghost chat-model-btn" onClick={() => onOpenSettings('chat')} disabled={!!status} title={`${provider.label}: model, key and request settings (opens Settings)`}>
          <IconSliders size={13} /> <span className="chat-model-name">{cfg.model ? cfg.model.slice(cfg.model.lastIndexOf('/') + 1) : 'Model'}</span>
        </button>
        <button className={`ui-btn ghost ${showUsage ? 'active' : ''}`} onClick={() => setSideTab((t) => (t === 'usage' ? '' : 'usage'))} aria-label="Claude usage" aria-expanded={showUsage} title="Claude usage tracker">
          <IconChartBar size={14} /> <span className="chat-hdr-label">Claude usage</span>
        </button>
        <button className="ui-btn ghost" onClick={() => startChat({})} disabled={!messages.length} title="Start a new chat (this one stays in Chats)">
          <IconPlus size={13} /> <span className="chat-hdr-label">New</span>
        </button>
      </div>
      <ClaudeUsage shown={showUsage} onClose={() => setSideTab('')} />
      <LimitBars service={provider.label} entry={limits[settings.provider]} />
      {saveError && <div className="chat-result error chat-save-error">{saveError}</div>}
      <div
        className="chat-list"
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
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
              <>
                <QuestionText text={m.text} />
                <div className="chat-msg-actions"><MessageTime at={m.at} /><CopyButton text={m.text} label="Copy this prompt" /></div>
              </>
            ) : (
              <>
                {m.steps?.length > 0 && <Steps steps={m.steps} pending={m.pending} />}
                {m.notice && <div className="chat-notice">{m.notice}</div>}
                {m.error || m.note ? (
                  <>
                    <div className="chat-text">{m.text}</div>
                    {!m.pending && m.at && <div className="chat-msg-actions"><MessageTime at={m.at} /></div>}
                  </>
                ) : (
                  <>
                    {m.reasoning && (
                      <details className="chat-reasoning" open={m.thinking || undefined}>
                        <summary>Reasoning</summary>
                        <ReasoningText text={m.reasoning} pending={m.pending} />
                      </details>
                    )}
                    {m.text && <Answer text={m.text} pending={m.pending} sources={m.sources} onOpenSource={openSource} md={markdown} />}
                    {!m.pending && (m.text || m.at) && <div className="chat-msg-actions">{m.text && <CopyButton text={m.text} label="Copy this answer (the answer only)" />}<MessageTime at={m.at} /></div>}
                    {resume?.id === m.id && !status && (
                      <button className="ui-btn" onClick={() => run(resume)}>Continue</button>
                    )}
                    {m.changes && <ChangeCard msg={m} onApply={() => apply(m)} onDismiss={() => patch(m.id, { changeState: 'dismissed' })} onUndo={() => undo(m)} />}
                    {!m.pending && <Sources text={m.text || ''} sources={m.sources || []} onOpenSource={openSource} />}
                    {m.info && <ReplyInfo info={m.info} />}
                  </>
                )}
              </>
            )}
          </div>
        ))}
      </div>
      {pasteFor && (
        <div className="chat-paste">
          {manualPrompt && (
            <textarea className="ui-input chat-paste-input" readOnly value={manualPrompt} onFocus={(e) => e.target.select()} aria-label="Prompt to copy" />
          )}
          <textarea className="ui-input chat-paste-input" placeholder="Paste the assistant's reply here…" value={pasteText} onChange={(e) => setPasteText(e.target.value)} autoFocus />
          <div className="chat-paste-actions">
            <button className="ui-btn primary" disabled={!pasteText.trim() || !!status} onClick={usePasted}>
              Use reply
            </button>
            <button className="ui-btn" onClick={() => pasteFileRef.current?.click()} title="Read the reply from a saved .xml or text file">Upload file</button>
            <input
              ref={pasteFileRef}
              type="file"
              accept=".xml,.txt,.md,text/xml,text/plain"
              hidden
              onChange={(e) => {
                e.target.files?.[0]?.text().then(setPasteText);
                e.target.value = '';
              }}
            />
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
                {t.kind === 'note' ? <IconFile size={12} /> : t.kind === 'folder' ? <IconFolder size={12} /> : t.kind === 'chat' ? <IconMessage size={12} /> : <IconZap size={12} />}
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
          placeholder="Ask your store, or tell it what to change… (@ to reference a file)"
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
              run();
            }
          }}
        />
        <div className="chat-composer-actions">
          <select
            className="ui-select chat-prompt-select"
            value={settings.promptId || ''}
            disabled={!!status}
            title="Instructions the model is given. Write and save more in Settings."
            aria-label="Instructions"
            onChange={(e) => (e.target.value === MANAGE ? onOpenSettings('chat') : saveChatSettings({ ...loadChatSettings(), promptId: e.target.value || null }))}
          >
            <option value="">Default instructions</option>
            {settings.prompts.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
            <option value={MANAGE}>Edit instructions…</option>
          </select>
          {status ? (
            <button className="ui-btn" onClick={() => abortRef.current?.abort()} disabled={!abortRef.current}>Stop</button>
          ) : (
            <div className="chat-send" ref={sendRef}>
              <button className="ui-btn primary chat-send-main" onClick={() => run()} disabled={!input.trim()} title={sendMode.hint}>{sendMode.label}</button>
              <button className="ui-btn primary chat-send-more" onClick={() => setSendOpen((o) => !o)} aria-haspopup="menu" aria-expanded={sendOpen} aria-label="How to send" title="How to send">
                <IconChevronDown size={12} />
              </button>
              {sendOpen && (
                <div className="chat-send-menu ui-pop" role="menu">
                  {SEND_MODES.map((m) => (
                    <button key={m.id} role="menuitemradio" aria-checked={m.id === mode} className={`chat-send-option ${m.id === mode ? 'active' : ''}`} onClick={() => { saveChatSettings({ ...loadChatSettings(), sendMode: m.id }); setSendOpen(false); inputRef.current?.focus(); }}>
                      <span className="chat-send-check">{m.id === mode && <IconCheck size={12} />}</span>
                      <span>
                        <span className="chat-send-label">{m.label}</span>
                        <span className="muted chat-send-hint">{m.hint}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <button className="ui-btn ghost" onClick={openPaste} disabled={!!status || !!pasteFor} title="Paste a reply written by another assistant (for example to a Compile export); its changes are listed for you to approve">
            Paste a reply
          </button>
        </div>
      </div>
      </div>
      {sideTab && !showUsage && <ChatSidebar tab={sideTab} onTab={setSideTab} onClose={() => setSideTab('')} roots={roots} ticks={ticks} onTicks={changeTicks} chats={chats.list} currentChatId={chat.id} onOpenChat={async (c) => { await openChat(c); if (window.innerWidth <= 720) setSideTab(''); }} onRenameChat={renameChat} onDeleteChat={deleteChat} />}
    </div>
  );
}

export { ChatView };
