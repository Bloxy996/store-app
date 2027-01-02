// Saved Chat conversations. Each is one JSON file in `.store/`, named
// `<title>.chat.json`, so the list comes from file names alone and only an
// opened or referenced conversation is downloaded.
const CHAT_FILE_SUFFIX = '.chat.json';
const REASONING_KEPT = 20000; // a looping model can write far more than is worth keeping

// Older Apps Script proxies added `.md` to every file they created, so that tail is still accepted.
const CHAT_FILE_RE = /\.chat\.json(\.md)?$/i;
const isChatFile = (name) => CHAT_FILE_RE.test(name || '');
const chatTitleOfFile = (name) => name.replace(CHAT_FILE_RE, '');

// A title from the first question: one line, no @[[ ]] marks, no characters a file name dislikes.
function chatTitleFrom(text) {
  const line = String(text || '')
    .replace(/@\[\[(?:chat:|sparks:)?(.+?)\]\]/g, '$1')
    .replace(/[\\/:*?"<>|\[\]\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (line.length > 60 ? `${line.slice(0, 57).trim()}…` : line) || 'Chat';
}

// What is kept of a conversation: the words, their sources and what a change
// did. Live state (steps, a running reply, undo data) is left out.
function serializeChat(messages) {
  const kept = messages
    .filter((m) => !m.pending && (m.text || m.changes))
    .map((m) => {
      const out = { role: m.role, text: m.text || '' };
      if (m.at) out.at = m.at;
      if (m.error) out.error = true;
      if (m.note) out.note = true;
      if (m.notice) out.notice = m.notice;
      if (m.reasoning) out.reasoning = m.reasoning.length > REASONING_KEPT ? `${m.reasoning.slice(0, REASONING_KEPT)}\n… (the rest was not saved)` : m.reasoning;
      if (m.sources?.length) out.sources = m.sources.map((s) => ({ kind: s.kind, id: s.id, label: s.label, text: s.text }));
      if (m.info) out.info = m.info;
      if (m.changes) {
        out.changes = m.changes;
        out.scopeId = m.scopeId;
        // A proposal still waiting is not offered again from a saved copy.
        out.changeState = m.changeState === 'applied' || m.changeState === 'undoing' ? 'applied' : m.changeState === 'undone' ? 'undone' : 'dismissed';
        if (m.results) out.results = m.results;
      }
      return out;
    });
  return JSON.stringify({ version: 1, messages: kept });
}

function parseChat(raw) {
  try {
    const data = JSON.parse(raw);
    return Array.isArray(data?.messages) ? data.messages.filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string') : [];
  } catch {
    return [];
  }
}

// A conversation as plain text, for when another question references it.
function chatTranscript(messages) {
  return messages
    .filter((m) => m.text && !m.error && !m.note)
    .map((m) => `${m.role === 'user' ? 'Question' : 'Answer'}: ${m.text}`)
    .join('\n\n');
}

export { CHAT_FILE_SUFFIX, isChatFile, chatTitleOfFile, chatTitleFrom, serializeChat, parseChat, chatTranscript };
