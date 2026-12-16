// ---------------------------------------------------------------------------
// Store chatbot, logic only (no React, no Drive): cutting notes and sparks
// into passages, picking the ones closest to a question, building the
// prompt, and calling the model. The reply's commands use the Compile/Apply
// XML (compile/compileVault.js), so the same prompt works pasted into any
// other assistant.
// ---------------------------------------------------------------------------
import { APPLY_FORMAT_PROMPT } from '../compile/compileVault.js';
import { runSimilarityJob } from '../../lib/similarity.js';

const KEY_STORAGE = 'store-chat-groq-key';
const MODEL_STORAGE = 'store-chat-model';
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const MODELS = [
  { id: 'openai/gpt-oss-120b', label: 'GPT OSS 120B (best answers)' },
  { id: 'openai/gpt-oss-20b', label: 'GPT OSS 20B (faster)' },
  { id: 'qwen/qwen3.8-27b', label: 'Qwen 3.8 27B' }
];

// Groq's free plan allows 8,000 tokens a minute, prompt and reply together.
// These keep one question near 5,000, leaving the rest for the reply.
const PASSAGE_CHARS = 700;
const CONTEXT_CHARS = 9000;
const MAX_PASSAGES = 14;
const MAX_REPLY_TOKENS = 2000;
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
const getChatKey = () => readSetting(KEY_STORAGE);
const setChatKey = (v) => writeSetting(KEY_STORAGE, v.trim());
const getChatModel = () => {
  const m = readSetting(MODEL_STORAGE);
  return MODELS.some((x) => x.id === m) ? m : MODELS[0].id;
};
const setChatModel = (v) => writeSetting(MODEL_STORAGE, v);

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
async function retrieve(question, passages, onProgress) {
  if (!passages.length) return [];
  const qWords = words(question);
  let pool = passages.map((p) => ({ p, w: wordScore(qWords, p) }));
  const notePool = pool.filter((x) => x.p.kind === 'note');
  if (notePool.length > MAX_NOTE_CANDIDATES) {
    const keep = new Set([...notePool].sort((a, b) => b.w - a.w).slice(0, MAX_NOTE_CANDIDATES));
    pool = pool.filter((x) => x.p.kind !== 'note' || keep.has(x));
  }
  const scores = await runSimilarityJob('rank', { query: question, texts: pool.map((x) => x.p.embedText) }, onProgress);
  const ranked = pool.map((x, i) => ({ p: x.p, score: scores[i] * 0.65 + x.w * 0.35 })).sort((a, b) => b.score - a.score);
  const picked = [];
  let used = 0;
  for (const { p } of ranked) {
    if (picked.length >= MAX_PASSAGES) break;
    if (used + p.text.length > CONTEXT_CHARS) continue;
    picked.push(p);
    used += p.text.length;
  }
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
function buildMessages({ question, passages, history = [], folders = [] }) {
  const sources = passages.length
    ? passages.map((p, i) => `[${i + 1}] ${p.kind === 'note' ? `note ${p.label}` : p.label}\n${p.text}`).join('\n\n')
    : '(the store has no matching notes or sparks)';
  const folderList = ['vault', ...folders].slice(0, 80).join('\n');
  const system = `${RULES}\n\n--- Command format ---\n${APPLY_FORMAT_PROMPT}\n\n--- Folders ---\n${folderList}`;
  const past = history.slice(-4).map((h) => ({ role: h.role, content: h.text.slice(0, 1200) }));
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

// Sends the prompt to Groq with the user's own key; returns the reply text.
async function askGroq({ key, model, messages, signal }) {
  const body = { model, messages, max_completion_tokens: MAX_REPLY_TOKENS, temperature: 0.2 };
  if (model.includes('gpt-oss')) body.reasoning_effort = 'low';
  let res;
  try {
    res = await fetch(GROQ_URL, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(body)
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new Error('Could not reach Groq. Check your connection.');
  }
  if (res.status === 401) throw new Error('Groq did not accept this API key. Check it in the chat settings.');
  if (res.status === 429) throw new Error(`Groq's free limit was reached.${waitText(res)}`);
  if (res.status === 413) throw new Error('The question and its sources were too large for Groq\'s free limit. Ask something narrower.');
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error?.message || `Groq returned an error (${res.status}).`);
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error('Groq returned an empty answer. Try again.');
  return text;
}

// gpt-oss often cites in its own notation, 【2†L1-L4】; the app shows [2].
// Only that form is rewritten: a plain [1, 4] may be the user's own text (coordinates, an array).
function normalizeCitations(text) {
  return String(text || '').replace(/【\s*(\d+)[^】]*】/g, '[$1]');
}

// The model cites a passage, not a sentence. For each cited source, pick the
// sentence in its passage that shares the most words with the answer
// sentences carrying that citation. -> { [n]: sentence } (absent when no
// sentence shares at least two words).
function citedSentences(answer, sources) {
  const claims = {};
  String(answer || '').split(/(?<=[.!?\]])\s+(?=[^\[])|\n+/).forEach((sent) => {
    const nums = (sent.match(/\[(\d+)\]/g) || []).map((c) => Number(c.slice(1, -1)));
    const w = words(sent.replace(/\[\d+\]/g, ' '));
    nums.forEach((n) => { claims[n] = (claims[n] || []).concat(w); });
  });
  const out = {};
  Object.entries(claims).forEach(([n, w]) => {
    const src = sources?.[n - 1];
    if (!src) return;
    const want = new Set(w);
    let best = null;
    let bestScore = 1;
    // Sentences as exact slices of the passage, so they can be found in the note.
    (src.text.match(/[^\n]+?(?:[.!?]+(?=\s|$)|$)/gm) || []).forEach((raw) => {
      const s = raw.trim();
      if (s.length < 12) return;
      const score = new Set(words(s).filter((x) => want.has(x))).size;
      if (score > bestScore) { best = s; bestScore = score; }
    });
    if (best) out[n] = best;
  });
  return out;
}

export {
  citedSentences,
  normalizeCitations, MODELS, getChatKey, setChatKey, getChatModel, setChatModel, splitNote, buildPassages, retrieve, buildMessages, messagesToText, askGroq };
