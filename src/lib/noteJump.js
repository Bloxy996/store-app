// "Open this note at this text": the caller parks the text, the note's editor
// takes it once the note's content is there. One pending jump at a time.
let pending = null;

// `passage`: the exact slice of the note the text sits in; `sentence`: the
// part of it to select (optional).
function requestNoteJump(fileId, { passage, sentence }) {
  pending = { fileId, passage, sentence, at: Date.now() };
  window.dispatchEvent(new Event('store:note-jump'));
}

// -> { from, to } in `doc`, or null. The jump is kept until its text is found
// (the note may still be loading) or it is 15s old.
function takeNoteJump(fileId, doc) {
  if (!pending || pending.fileId !== fileId) return null;
  if (Date.now() - pending.at > 15000) {
    pending = null;
    return null;
  }
  const { passage, sentence } = pending;
  // Search from the passage on, so the same words earlier in the note are not picked.
  const start = Math.max(0, doc.indexOf(passage));
  const firstLine = passage.split('\n')[0];
  for (const t of [sentence, firstLine]) {
    const from = t ? doc.indexOf(t, start) : -1;
    if (from >= 0) {
      pending = null;
      return { from, to: from + t.length };
    }
  }
  return null;
}

export { requestNoteJump, takeNoteJump };
