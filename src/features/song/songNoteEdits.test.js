import assert from 'node:assert/strict';
import test from 'node:test';
import { copyNotes, isScalePitch, legatoNotes, moveNotes, notesInBox, pasteNotes, removeNotes, resizeNotes, setNoteVelocity, velocityBarSlots } from './songNoteEdits.js';
import { schedulePattern } from './songState.js';

const note = (step, pitch, len = 1, vel = 0.8) => Object.freeze({ step, pitch, len, vel });
const group = (...indices) => new Set(indices);

test('marquee intersects notes by pitch and full duration with inclusive cells', () => {
  const notes = [note(1, 60, 4), note(2, 61, 2), note(5, 60), note(7, 60)];
  assert.deepEqual(notesInBox(notes, group(60), 4, 5), [0, 2]);
  assert.deepEqual(notesInBox(notes, group(60), 6, 6), []);
  assert.deepEqual(notesInBox([note(3, 'kick')], group('kick'), 3, 3), [0]);
});

test('group movement clamps as a group at pattern and MIDI boundaries', () => {
  const notes = Object.freeze([note(1, 4, 3), note(8, 125, 2, 0.4), note(1, 70)]);
  assert.deepEqual(moveNotes(notes, group(0, 1), 16, 12, 16), [note(7, 6, 3), note(14, 127, 2, 0.4), notes[2]]);
  assert.deepEqual(moveNotes(notes, group(0, 1), -16, -12, 16), [note(0, 0, 3), note(7, 121, 2, 0.4), notes[2]]);
  assert.equal(moveNotes(notes, group(), 1, 1, 16), notes);
  assert.equal(moveNotes(notes, group(0, 1), 0, 0, 16), notes);
});

test('drums can nudge in time without transposing', () => {
  const notes = [note(0, 'kick'), note(4, 'snare')];
  assert.deepEqual(moveNotes(notes, group(0, 1), 1, 12, 16), [note(1, 'kick'), note(5, 'snare')]);
  assert.equal(moveNotes(notes, group(0, 1), 0, 12, 16), notes);
});

test('resize uses the same delta but respects each note’s own bounds', () => {
  const notes = [note(2, 62, 2), note(14, 60), note(4, 63, 4)];
  assert.deepEqual(resizeNotes(notes, group(0, 1), 4, 16), [note(2, 62, 6), note(14, 60, 2), notes[2]]);
  assert.deepEqual(resizeNotes(notes, group(0, 2), -3, 16), [note(2, 62), notes[1], note(4, 63)]);
  assert.equal(resizeNotes(notes, group(1), -1, 16), notes);
});

test('copy and duplicate preserve timing, durations, pitch, velocity and source notes', () => {
  const notes = Object.freeze([note(7, 62, 3), note(3, 60, 2, 0.3), note(1, 55)]);
  const phrase = copyNotes(notes, group(0, 1), 'piano');
  assert.deepEqual(phrase, { drums: false, notes: [note(4, 62, 3), note(0, 60, 2, 0.3)], end: 10, length: 7 });
  assert.deepEqual(pasteNotes([], phrase, 'bass', 2, 16), [note(6, 62, 3), note(2, 60, 2, 0.3)]);
  assert.deepEqual(pasteNotes(notes, phrase, 'piano', phrase.end, 32), [...notes, note(14, 62, 3), note(10, 60, 2, 0.3)]);
  assert.deepEqual(removeNotes(notes, group(0, 1)), [notes[2]]);
  assert.equal(copyNotes(notes, group(), 'piano'), null);
});

test('paste is atomic at bounds and compatible only with the same note type', () => {
  const notes = [note(0, 60, 2)];
  const phrase = copyNotes(notes, group(0), 'piano');
  assert.equal(pasteNotes(notes, phrase, 'piano', -1, 16), notes);
  assert.equal(pasteNotes(notes, phrase, 'piano', 15, 16), notes);
  assert.equal(pasteNotes(notes, phrase, 'drums', 0, 16), notes);
  const drums = copyNotes([note(0, 'kick')], group(0), 'drums');
  assert.equal(pasteNotes(notes, drums, 'piano', 0, 16), notes);
  assert.deepEqual(pasteNotes([], drums, 'drums', 15, 16), [note(15, 'kick')]);
  assert.deepEqual(pasteNotes([], phrase, 'sample-x', 14, 16), [note(14, 60, 2)]);
});

test('velocity updates only selected notes and feeds playback', () => {
  const notes = [note(2, 60), note(1, 62)];
  const edited = setNoteVelocity(notes, group(0), 0.35);
  assert.deepEqual(edited, [note(2, 60, 1, 0.35), notes[1]]);
  assert.deepEqual(schedulePattern({ instrument: 'piano', notes: edited }).map((event) => event.vel), [0.8, 0.35]);
  assert.equal(setNoteVelocity(notes, group(1), 2)[1].vel, 1);
  assert.equal(setNoteVelocity(notes, group(1), 0)[1].vel, 0.05);
  assert.equal(setNoteVelocity(notes, group(1), 0.8), notes);
});

test('velocity slot assignment separates unsorted chord notes even at equal velocities', () => {
  const notes = [note(4, 60), note(1, 60), note(4, 64), note(2, 65), note(4, 67), note(1, 67)];
  assert.deepEqual(velocityBarSlots(notes), [
    { order: 0, count: 3 }, { order: 0, count: 2 }, { order: 1, count: 3 },
    { order: 0, count: 1 }, { order: 2, count: 3 }, { order: 1, count: 2 }
  ]);
  assert.deepEqual(velocityBarSlots([]), []);
});

test('legato fills gaps to the next selected onset without shortening sustained notes', () => {
  const notes = [note(9, 64, 2), note(1, 60), note(1, 67, 4), note(4, 62), note(5, 63)];
  assert.deepEqual(legatoNotes(notes, group(0, 1, 2, 3)), [notes[0], note(1, 60, 3), notes[2], note(4, 62, 5), notes[4]]);
  assert.equal(legatoNotes(notes, group(1, 2)), notes);
  const drums = [note(1, 'kick'), note(3, 'snare')];
  assert.equal(legatoNotes(drums, group(0, 1)), drums);
});

test('scale membership handles accidentals and repeats across octaves', () => {
  assert.equal(isScalePitch(61, 1, 'major'), true);
  assert.equal(isScalePitch(49, 1, 'major'), true);
  assert.equal(isScalePitch(0, 1, 'major'), true);
  assert.equal(isScalePitch(64, 1, 'major'), false);
  assert.equal(isScalePitch(64, 1, 'minor'), true);
  assert.equal(isScalePitch(60, 0, 'off'), false);
});
