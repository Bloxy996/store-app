// ---------------------------------------------------------------------------
// Store chatbot, logic only (no React, no Drive): cutting notes and sparks
// into passages, picking the ones closest to a question, building the
// prompt, and calling the model. The reply's commands use the Compile/Apply
// XML (compile/compileVault.js), so the same prompt works pasted into any
// other assistant.
// ---------------------------------------------------------------------------
import { APPLY_FORMAT_PROMPT } from '../compile/compileVault.js';
import { runSimilarityJob } from '../../lib/similarity.js';

const OLD_KEY_STORAGE = 'store-chat-groq-key';
const OLD_MODEL_STORAGE = 'store-chat-model';
const SETTINGS_STORAGE = 'store-chat-settings';

// Services reached with the OpenAI chat-completions request shape. `models`
// is what the model box offers before the live list is loaded; `defaults`
// are request settings the service needs to work well out of the box.
const PROVIDERS = [
  {
    id: 'groq',
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    keyHint: 'gsk_…',
    help: 'Free key at console.groq.com → API Keys. The free plan allows about 8,000 tokens a minute, question and reply together.',
    models: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'],
    // Low reasoning and a short reply keep one question inside the free plan's minute.
    defaults: { model: 'openai/gpt-oss-120b', reasoningEffort: 'low', maxTokens: '2000', temperature: '0.2' }
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyHint: 'sk-or-…',
    help: 'Key at openrouter.ai → Keys. Models whose id ends in :free cost nothing.',
    models: [],
    defaults: {}
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyHint: 'AIza…',
    help: 'Key at aistudio.google.com → Get API key.',
    models: [],
    defaults: {}
  },
  {
    id: 'custom',
    label: 'Other (OpenAI-compatible)',
    baseUrl: '',
    keyHint: '',
    help: 'Any service or local server that accepts OpenAI chat-completions requests. Enter its base URL, ending before /chat/completions.',
    models: [],
    defaults: {}
  }
];
const REASONING_LEVELS = ['none', 'default', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const REASONING_FORMATS = ['hidden', 'raw', 'parsed'];
const SERVICE_TIERS = ['auto', 'on_demand', 'flex', 'performance'];
// A provider's request settings. '' means "leave it out of the request",
// so the service's own default applies.
const BLANK_PROVIDER = { key: '', model: '', baseUrl: '', temperature: '', topP: '', maxTokens: '', reasoningEffort: '', includeReasoning: '', reasoningFormat: '', frequencyPenalty: '', presencePenalty: '', stop: '', serviceTier: '', seed: '', extra: '', modelList: [] };
// How much of the store and the conversation goes with each question.
// The defaults keep a question near 5,000 tokens (Groq's free plan allows 8,000 a minute).
const DEFAULT_RETRIEVAL = { maxPassages: 14, contextChars: 9000, historyTurns: 4 };
const PASSAGE_CHARS = 700;
// Note passages embedded per question; the rest are dropped by word match
// first, so a first question on a big store doesn't embed all of it.
const MAX_NOTE_CANDIDATES = 800;

const readSetting = (k) => {
  try {
    return localStorage.getItem(k) || '';
  } catch {
    return '';
  }
};
const writeSetting = (k, v) => {
  try {
    if (v) localStorage.setItem(k, v);
    else localStorage.removeItem(k);
  } catch {
    // Storage unavailable: the setting lasts for this page only.
  }
};

const providerInfo = (id) => PROVIDERS.find((p) => p.id === id) || PROVIDERS[0];
// One provider's settings with its defaults filled in.
const providerSettings = (settings, id = settings.provider) => {
  const info = providerInfo(id);
  return { ...BLANK_PROVIDER, baseUrl: info.baseUrl, ...info.defaults, ...settings.providers?.[id] };
};
const clampInt = (v, lo, hi, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && String(v).trim() !== '' ? Math.min(hi, Math.max(lo, n)) : dflt;
};
const retrievalSettings = (settings) => ({
  maxPassages: clampInt(settings.retrieval?.maxPassages, 1, 200, DEFAULT_RETRIEVAL.maxPassages),
  contextChars: clampInt(settings.retrieval?.contextChars, 500, 2000000, DEFAULT_RETRIEVAL.contextChars),
  historyTurns: clampInt(settings.retrieval?.historyTurns, 0, 50, DEFAULT_RETRIEVAL.historyTurns)
});

// { provider, providers: { [id]: {...} }, retrieval }. Kept in this browser
// only; keys go nowhere but to their own provider.
function loadChatSettings() {
  let saved = null;
  try {
    saved = JSON.parse(readSetting(SETTINGS_STORAGE) || 'null');
  } catch {
    saved = null;
  }
  if (saved && typeof saved === 'object' && saved.providers) {
    return { provider: providerInfo(saved.provider).id, providers: saved.providers, retrieval: saved.retrieval || {} };
  }
  // Before there were settings there was one Groq key and model.
  const groq = {};
  if (readSetting(OLD_KEY_STORAGE)) groq.key = readSetting(OLD_KEY_STORAGE);
  if (readSetting(OLD_MODEL_STORAGE)) groq.model = readSetting(OLD_MODEL_STORAGE);
  return { provider: 'groq', providers: { groq }, retrieval: {} };
}
function saveChatSettings(settings) {
  writeSetting(SETTINGS_STORAGE, JSON.stringify(settings));
}

// Cuts a note into passages of whole paragraphs, each an exact slice of
// the note so an <update> can quote it. A heading starts a new passage.
function splitNote(content) {
  const out = [];
  let cur = '';
  const flush = () => {
    if (cur.trim()) out.push(cur.replace(/^\n+|\s+$/g, ''));
    cur = '';
  };
  content.split(/(\n\s*\n)/).forEach((part) => {
    if (cur && (cur.length + part.length > PASSAGE_CHARS || /^#{1,6}\s/.test(part))) flush();
    // A single paragraph longer than a passage is cut at line ends.
    if (part.length > PASSAGE_CHARS) {
      part.split(/(?<=\n)/).forEach((line) => {
        if (cur && cur.length + line.length > PASSAGE_CHARS) flush();
        cur += line.length > PASSAGE_CHARS * 2 ? line.slice(0, PASSAGE_CHARS * 2) : line;
      });
    } else cur += part;
  });
  flush();
  return out;
}

// `notes`: [{ id, path, content }]; `sparks`: the spark list.
// -> [{ kind, id, label, text, embedText }]
function buildPassages(notes, sparks) {
  const passages = [];
  notes.forEach((n) => {
    const name = n.path.slice(n.path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
    splitNote(n.content || '').forEach((text) => {
      passages.push({ kind: 'note', id: n.id, label: n.path, text, embedText: `${name}: ${text}`.slice(0, 1000) });
    });
  });
  sparks.forEach((s) => {
    if (!s.text) return;
    passages.push({
      kind: 'spark',
      id: s.id,
      label: `spark${s.category ? ` in ${s.category}` : ''}${s.tags?.length ? ` [${s.tags.join(', ')}]` : ''}`,
      text: s.text,
      embedText: s.text
    });
  });
  return passages;
}

const STOP = new Set('the a an and or of to in on for with is are was were be it this that my me i you do does what which how why when where can about from at as by have has not any all some note notes spark sparks add make create edit'.split(' '));
const words = (s) => (s.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || []).filter((w) => !STOP.has(w));

// Share of the question's words found in the passage, with a word in the
// note's own name counting double (so "in Boss ideas, add…" finds it).
function wordScore(qWords, p) {
  if (!qWords.length) return 0;
  const text = p.text.toLowerCase();
  const label = p.kind === 'note' ? p.label.toLowerCase() : '';
  let hit = 0;
  qWords.forEach((w) => {
    if (label.includes(w)) hit += 2;
    else if (text.includes(w)) hit += 1;
  });
  return Math.min(1, hit / (qWords.length * 2) + (hit ? 0.25 : 0));
}

// The passages closest to `question`, best first, within the prompt budget.
// `pinned(p)` marks passages the user referenced by name: they go in first.
// `onStage(name, data)` reports each step as it finishes: 'split', 'cut', 'scored', 'picked'.
async function retrieve(question, passages, onProgress, { pinned = () => false, maxPassages = DEFAULT_RETRIEVAL.maxPassages, contextChars = DEFAULT_RETRIEVAL.contextChars, onStage = () => {} } = {}) {
  const fromNotes = passages.filter((p) => p.kind === 'note').length;
  onStage('split', { passages: passages.length, fromNotes, sparks: passages.length - fromNotes });
  if (!passages.length) return [];
  const qWords = words(question);
  let pool = passages.map((p) => ({ p, w: wordScore(qWords, p), pin: pinned(p) }));
  const notePool = pool.filter((x) => x.p.kind === 'note' && !x.pin);
  if (notePool.length > MAX_NOTE_CANDIDATES) {
    const keep = new Set([...notePool].sort((a, b) => b.w - a.w).slice(0, MAX_NOTE_CANDIDATES));
    pool = pool.filter((x) => x.p.kind !== 'note' || x.pin || keep.has(x));
    onStage('cut', { kept: MAX_NOTE_CANDIDATES, of: notePool.length });
  }
  const scores = await runSimilarityJob('rank', { query: question, texts: pool.map((x) => x.p.embedText) }, onProgress);
  onStage('scored', { count: pool.length });
  const ranked = pool
    .map((x, i) => ({ p: x.p, pin: x.pin, score: scores[i] * 0.65 + x.w * 0.35 }))
    .sort((a, b) => b.pin - a.pin || b.score - a.score);
  const picked = [];
  let used = 0;
  let pins = 0;
  for (const { p, pin } of ranked) {
    if (picked.length >= maxPassages) break;
    if (used + p.text.length > contextChars) continue;
    picked.push(p);
    used += p.text.length;
    if (pin) pins += 1;
  }
  onStage('picked', { count: picked.length, chars: used, pinned: pins });
  return picked;
}

const RULES = `You are the assistant built into "store", a personal notes app for game development. You answer from the user's own store and can change it.

Answering:
- Use only the numbered sources given with the question. They are passages from the user's notes and sparks (one-line ideas).
- After each fact, cite its source number in square brackets, like [2]. Several: [1][4]. Use exactly that form: plain square brackets with only the number, no line ranges and no other bracket style.
- If the sources do not contain the answer, say so plainly. Do not use outside knowledge to fill the gap unless the user asks for your own ideas.
- Be brief. Plain text or simple markdown.

Changing the store:
- Only when the user asks for a change, output commands in the XML format below, after one short sentence saying what they do. Never output commands otherwise.
- The user sees a preview and must approve it, so do not ask for confirmation first.
- A <search> block must be copied exactly from a source passage of that note. If the text to change is not in the sources, say you could not find it instead of guessing.
- New notes go in a folder from the folder list.`;

// The whole prompt as [{ role, content }]. `history` is earlier turns
// ({ role, text }), `folders` the folder paths a note can be created in.
function buildMessages({ question, passages, history = [], folders = [], historyTurns = DEFAULT_RETRIEVAL.historyTurns }) {
  const sources = passages.length
    ? passages.map((p, i) => `[${i + 1}] ${p.kind === 'note' ? `note ${p.label}` : p.label}\n${p.text}`).join('\n\n')
    : '(nothing in the part of the store the user selected matches)';
  const folderList = ['vault', ...folders].slice(0, 80).join('\n');
  const system = `${RULES}\n\n--- Command format ---\n${APPLY_FORMAT_PROMPT}\n\n--- Folders ---\n${folderList}`;
  const past = (historyTurns > 0 ? history.slice(-historyTurns) : []).map((h) => ({ role: h.role, content: h.text.slice(0, 1200) }));
  return [
    { role: 'system', content: system },
    ...past,
    { role: 'user', content: `Sources:\n\n${sources}\n\nQuestion: ${question}` }
  ];
}

// The same prompt as one block of text, for pasting into another assistant.
function messagesToText(messages) {
  return messages
    .map((m) => (m.role === 'system' ? m.content : `${m.role === 'user' ? 'User' : 'Assistant'}:\n${m.content}`))
    .join('\n\n---\n\n');
}

function waitText(res) {
  const s = Number(res.headers.get('retry-after'));
  return s > 0 ? ` Try again in ${s < 90 ? `${Math.ceil(s)} seconds` : `${Math.ceil(s / 60)} minutes`}.` : '';
}

const trimUrl = (u) => String(u || '').trim().replace(/\/+$/, '');

// The "extra request fields" box: '' or a JSON object. -> { value, error }
function parseExtra(text) {
  if (!String(text || '').trim()) return { value: {}, error: '' };
  try {
    const v = JSON.parse(text);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return { value: {}, error: 'Must be a JSON object, like {"top_k": 40}.' };
    // The app owns these: the prompt and commands live in `messages`, and replies are always streamed.
    const owned = ['messages', 'model', 'stream'].filter((k) => k in v);
    if (owned.length) return { value: {}, error: `${owned.join(', ')} cannot be set here.` };
    return { value: v, error: '' };
  } catch (err) {
    return { value: {}, error: `Not valid JSON: ${err.message}` };
  }
}

// The request body for one question. Only settings the user filled in are
// sent; the extra fields go last so they can override any setting above
// (parseExtra refuses `messages`, `model` and `stream`).
function buildRequestBody(providerId, cfg, messages) {
  const body = { model: cfg.model, messages };
  const num = (v) => (String(v).trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined);
  if (num(cfg.temperature) !== undefined) body.temperature = num(cfg.temperature);
  if (num(cfg.topP) !== undefined) body.top_p = num(cfg.topP);
  // Groq has retired `max_tokens`; the other services still expect it.
  if (num(cfg.maxTokens) !== undefined) body[providerId === 'groq' ? 'max_completion_tokens' : 'max_tokens'] = Math.round(num(cfg.maxTokens));
  if (num(cfg.seed) !== undefined) body.seed = Math.round(num(cfg.seed));
  if (num(cfg.frequencyPenalty) !== undefined) body.frequency_penalty = num(cfg.frequencyPenalty);
  if (num(cfg.presencePenalty) !== undefined) body.presence_penalty = num(cfg.presencePenalty);
  if (cfg.reasoningEffort) body.reasoning_effort = cfg.reasoningEffort;
  if (cfg.includeReasoning) body.include_reasoning = cfg.includeReasoning === 'yes';
  if (cfg.reasoningFormat) body.reasoning_format = cfg.reasoningFormat;
  if (cfg.serviceTier) body.service_tier = cfg.serviceTier;
  const stop = String(cfg.stop || '').split('\n').filter((l) => l.trim());
  if (stop.length) body.stop = stop;
  return { ...body, ...parseExtra(cfg.extra).value };
}

async function providerFetch(label, url, init) {
  try {
    return await fetch(url, init);
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new Error(`Could not reach ${label}. Check your connection and the base URL.`);
  }
}
const authHeaders = (key) => (key ? { Authorization: `Bearer ${key}` } : {});

// The model ids this key can use, from the provider's own list.
async function listModels(providerId, cfg) {
  const label = providerInfo(providerId).label;
  const base = trimUrl(cfg.baseUrl);
  if (!base) throw new Error('Enter the base URL first.');
  const res = await providerFetch(label, `${base}/models`, { headers: authHeaders(cfg.key) });
  const data = await res.json().catch(() => null);
  if (res.status === 401 || res.status === 403) throw new Error(`${label} did not accept this API key.`);
  if (!res.ok) throw new Error(data?.error?.message || `${label} returned an error (${res.status}).`);
  const ids = (data?.data || data?.models || []).map((m) => String(m.id || m.name || '').replace(/^models\//, '')).filter(Boolean);
  if (!ids.length) throw new Error(`${label} returned no models.`);
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}

// A model told to return its reasoning "raw" writes it as <think>…</think>
// ahead of the answer. -> { text, reasoning }
function splitThink(text) {
  const m = /^\s*<think>/.exec(text);
  if (!m) return { text, reasoning: '' };
  const end = text.indexOf('</think>', m[0].length);
  return end < 0 ? { text: '', reasoning: text.slice(m[0].length) } : { text: text.slice(end + 8).replace(/^\s+/, ''), reasoning: text.slice(m[0].length, end).trim() };
}

const KNOWN_CHUNK = new Set(['choices', 'usage', 'model', 'id', 'object', 'created', 'system_fingerprint', 'x_groq', 'service_tier']);
const KNOWN_CHOICE = new Set(['delta', 'message', 'index', 'finish_reason']);
const KNOWN_DELTA = new Set(['content', 'reasoning', 'reasoning_content', 'role']);
const hasValue = (v) => v != null && v !== '' && !(Array.isArray(v) && !v.length);

// Sends the prompt with the user's own key and reads the reply as it is
// written. `onDelta({ text, reasoning })` gets what has arrived so far.
// -> { text, reasoning, usage, finish, model, id, fingerprint, tier, limits,
//      other, firstMs, totalMs }; `other` is every field of the reply the app
// has no use of its own for, kept so it can be shown.
async function askModel({ providerId, cfg, messages, signal, onDelta = () => {} }) {
  const label = providerInfo(providerId).label;
  const base = trimUrl(cfg.baseUrl);
  if (!base) throw new Error('Enter the base URL in the model settings.');
  if (!cfg.model) throw new Error('Choose a model in the model settings.');
  const extra = parseExtra(cfg.extra);
  if (extra.error) throw new Error(`Extra request fields: ${extra.error}`);
  const body = buildRequestBody(providerId, cfg, messages);
  const send = (b) =>
    providerFetch(label, `${base}/chat/completions`, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', ...authHeaders(cfg.key) },
      body: JSON.stringify({ ...b, stream: true })
    });
  const started = performance.now();
  // `include_usage` asks for the token counts at the end of the stream; a
  // service that does not know the field gets the request again without it.
  let res = await send({ stream_options: { include_usage: true }, ...body });
  if (res.status === 400 && !('stream_options' in body)) res = await send(body);
  if (res.status === 401) throw new Error(`${label} did not accept this API key. Check it in the model settings.`);
  if (res.status === 429) throw new Error(`${label}'s rate limit was reached.${waitText(res)}`);
  if (res.status === 413) throw new Error(`The question and its sources were too large for ${label}. Ask something narrower, or send fewer passages (model settings).`);
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new Error(data?.error?.message || data?.[0]?.error?.message || `${label} returned an error (${res.status}).`);
  }
  const out = { text: '', reasoning: '', usage: null, finish: '', model: '', id: '', fingerprint: '', tier: '', limits: {}, other: {}, firstMs: null, totalMs: 0 };
  res.headers.forEach((v, k) => {
    if (/^x-ratelimit-/i.test(k)) out.limits[k.toLowerCase().replace('x-ratelimit-', '')] = v;
  });
  let raw = '';
  let rawReasoning = '';
  const view = () => {
    const t = splitThink(raw);
    return { text: t.text, reasoning: [rawReasoning, t.reasoning].filter(Boolean).join('\n\n') };
  };
  const take = (chunk) => {
    if (!chunk || typeof chunk !== 'object') return;
    if (chunk.error) throw new Error(chunk.error.message || `${label} returned an error.`);
    const choice = chunk.choices?.[0];
    const d = choice?.delta || choice?.message || {};
    const content = typeof d.content === 'string' ? d.content : '';
    const reasoning = [d.reasoning, d.reasoning_content].find((r) => typeof r === 'string') || '';
    if ((content || reasoning) && out.firstMs == null) out.firstMs = performance.now() - started;
    raw += content;
    rawReasoning += reasoning;
    if (choice?.finish_reason) out.finish = choice.finish_reason;
    const usage = chunk.usage || chunk.x_groq?.usage;
    if (usage) out.usage = usage;
    if (chunk.model) out.model = chunk.model;
    if (chunk.id) out.id = chunk.id;
    if (chunk.system_fingerprint) out.fingerprint = chunk.system_fingerprint;
    if (chunk.service_tier) out.tier = chunk.service_tier;
    // A list sent in pieces across chunks is joined; anything else keeps its latest value.
    const keep = (name, v) => {
      if (!hasValue(v)) return;
      out.other[name] = Array.isArray(v) && Array.isArray(out.other[name]) ? [...out.other[name], ...v] : v;
    };
    Object.keys(chunk).forEach((k) => !KNOWN_CHUNK.has(k) && keep(k, chunk[k]));
    Object.keys(choice || {}).forEach((k) => !KNOWN_CHOICE.has(k) && keep(`choice.${k}`, choice[k]));
    Object.keys(d).forEach((k) => !KNOWN_DELTA.has(k) && keep(`message.${k}`, d[k]));
    if (content || reasoning) onDelta(view());
  };
  if (!/event-stream/i.test(res.headers.get('content-type') || '') || !res.body) {
    // A service that ignored `stream` and answered in one piece.
    take(await res.json().catch(() => null));
  } else {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    const line = (l) => {
      if (!l.startsWith('data:')) return;
      const payload = l.slice(5).trim();
      if (!payload || payload === '[DONE]') return;
      let chunk;
      try {
        chunk = JSON.parse(payload);
      } catch {
        return;
      }
      take(chunk);
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split(/\r?\n/);
      buf = lines.pop();
      lines.forEach(line);
    }
    line(buf);
  }
  Object.assign(out, view(), { totalMs: performance.now() - started });
  if (!out.text) {
    throw new Error(
      out.finish === 'length'
        ? `${label} used the whole reply length before answering. Raise the reply length or lower the reasoning level (model settings).`
        : `${label} returned an empty answer. Try again.`
    );
  }
  return out;
}

// gpt-oss often cites in its own notation, 【2†L1-L4】; the app shows [2].
// Only that form is rewritten: a plain [1, 4] may be the user's own text (coordinates, an array).
function normalizeCitations(text) {
  return String(text || '').replace(/【\s*(\d+)[^】]*】/g, '[$1]');
}

export {
  PROVIDERS,
  REASONING_LEVELS,
  REASONING_FORMATS,
  SERVICE_TIERS,
  DEFAULT_RETRIEVAL,
  providerInfo,
  providerSettings,
  retrievalSettings,
  loadChatSettings,
  saveChatSettings,
  parseExtra,
  buildRequestBody,
  listModels,
  normalizeCitations,
  splitNote,
  buildPassages,
  retrieve,
  buildMessages,
  messagesToText,
  askModel
};
