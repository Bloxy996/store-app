// "Open this note at this text": the caller parks the text, the note's editor
// takes it once the note's content is there. One pending jump at a time.
let pending = null;

function requestNoteJump(fileId, texts) {
  pending = { fileId, texts: texts.filter(Boolean), at: Date.now() };
  window.dispatchEvent(new Event('store:note-jump'));
}

// -> { from, to } of the first text found in `doc`, or null. The jump is kept
// until it is found (the note may still be loading) or 15s old.
function takeNoteJump(fileId, doc) {
  if (!pending || pending.fileId !== fileId) return null;
  if (Date.now() - pending.at > 15000) {
    pending = null;
    return null;
  }
  for (const t of pending.texts) {
    const from = doc.indexOf(t);
    if (from >= 0) {
      pending = null;
      return { from, to: from + t.length };
    }
  }
  return null;
}

export { requestNoteJump, takeNoteJump };
