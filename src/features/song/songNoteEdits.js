const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function notesInBox(notes, pitches, firstStep, lastStep) {
  const result = [];
  notes.forEach((note, i) => {
    if (pitches.has(note.pitch) && note.step <= lastStep && note.step + note.len > firstStep) result.push(i);
  });
  return result;
}

function changeNotes(notes, selected, change) {
  let changed = false;
  const next = notes.map((note, i) => {
    if (!selected.has(i)) return note;
    const edited = change(note);
    if (edited.step === note.step && edited.pitch === note.pitch && edited.len === note.len && edited.vel === note.vel) return note;
    changed = true;
    return edited;
  });
  return changed ? next : notes;
}

function moveNotes(notes, selected, stepDelta, pitchDelta, steps) {
  if (!selected.size) return notes;
  let first = Infinity;
  let end = -Infinity;
  let low = Infinity;
  let high = -Infinity;
  for (const i of selected) {
    const note = notes[i];
    first = Math.min(first, note.step);
    end = Math.max(end, note.step + note.len);
    low = Math.min(low, note.pitch);
    high = Math.max(high, note.pitch);
  }
  const delta = clamp(stepDelta, -first, steps - end);
  const transpose = pitchDelta && low >= 0 && high <= 127 ? clamp(pitchDelta, -low, 127 - high) : 0;
  return changeNotes(notes, selected, (note) => ({
    ...note,
    step: note.step + delta,
    pitch: transpose ? note.pitch + transpose : note.pitch
  }));
}

function resizeNotes(notes, selected, delta, steps) {
  return changeNotes(notes, selected, (note) => ({ ...note, len: clamp(note.len + delta, 1, steps - note.step) }));
}

function setNoteVelocity(notes, selected, velocity) {
  return changeNotes(notes, selected, (note) => ({ ...note, vel: clamp(velocity, 0.05, 1) }));
}

function velocityBarSlots(notes) {
  const counts = new Map();
  const orders = notes.map(({ step }) => {
    const order = counts.get(step) ?? 0;
    counts.set(step, order + 1);
    return order;
  });
  return notes.map(({ step }, i) => ({ order: orders[i], count: counts.get(step) }));
}

function removeNotes(notes, selected) {
  return notes.filter((_, i) => !selected.has(i));
}

function copyNotes(notes, selected, instrument) {
  const group = notes.filter((_, i) => selected.has(i));
  if (!group.length) return null;
  let start = Infinity;
  let end = -Infinity;
  for (const note of group) {
    start = Math.min(start, note.step);
    end = Math.max(end, note.step + note.len);
  }
  return {
    drums: instrument === 'drums',
    notes: group.map((note) => ({ ...note, step: note.step - start })),
    end,
    length: end - start
  };
}

function pasteNotes(notes, phrase, instrument, step, steps) {
  if (!phrase || phrase.drums !== (instrument === 'drums') || step < 0 || step + phrase.length > steps) return notes;
  return [...notes, ...phrase.notes.map((note) => ({ ...note, step: step + note.step }))];
}

function legatoNotes(notes, selected) {
  const group = notes.filter((_, i) => selected.has(i));
  if (!group.length || group.some((note) => typeof note.pitch !== 'number')) return notes;
  const onsets = [...new Set(group.map((note) => note.step))].sort((a, b) => a - b);
  const lengths = new Map(onsets.slice(0, -1).map((step, i) => [step, onsets[i + 1] - step]));
  return changeNotes(notes, selected, (note) => ({ ...note, len: Math.max(note.len, lengths.get(note.step) ?? 0) }));
}

const SCALE_INTERVALS = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10]
};

function isScalePitch(pitch, root, scale) {
  return SCALE_INTERVALS[scale]?.includes(((pitch - root) % 12 + 12) % 12) ?? false;
}

export { notesInBox, moveNotes, resizeNotes, setNoteVelocity, velocityBarSlots, removeNotes, copyNotes, pasteNotes, legatoNotes, isScalePitch };
