// The passages Chat searches: notes cut into pieces, and sparks as they are.
// Shared by Chat (features/chat/chatEngine.js) and the background reading
// that scores them ahead of the first question (hooks/useEmbeddingWarmup.js),
// so both produce exactly the same text.
const PASSAGE_CHARS = 700;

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
    // Chat labels a database, board or the like with its kind; the vector is
    // of the same text as Search's and the background reading's.
    const name = n.path.slice(n.path.lastIndexOf('/') + 1).replace(/ \((database|board|flowchart|timeline|vector)\)$/, '').replace(/\.md$/i, '');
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

export { buildPassages };
