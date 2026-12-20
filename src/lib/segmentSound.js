import { DRUMS, INSTRUMENTS, STEPS_PER_BAR } from '../features/song/songState.js';

function segmentSound(segment) {
  const { bars, instrument, notes } = segment;
  const steps = bars * STEPS_PER_BAR;
  const active = new Int32Array(steps + 1);
  let pitchSum = 0, low = 127, high = 0, length = 0, velocity = 0;
  for (const note of notes) {
    const pitch = typeof note.pitch === 'number' ? Math.max(0, Math.min(127, note.pitch)) : 36 + (DRUMS.length - 1 - DRUMS.findIndex(({ id }) => id === note.pitch)) * 12;
    pitchSum += pitch;
    low = Math.min(low, pitch);
    high = Math.max(high, pitch);
    length += note.len;
    velocity += note.vel;
    active[note.step] += 1;
    active[note.step + note.len] -= 1;
  }
  let sounding = 0, overlap = 0;
  for (let i = 0; i < steps; i += 1) {
    sounding += active[i];
    overlap += Math.max(0, sounding - 1);
  }
  const count = notes.length;
  const brightness = count ? pitchSum / count / 127 : 0;
  const density = 1 - Math.exp(-count / bars / 8);
  const energy = count ? density * velocity / count : 0;
  const vector = [
    ...INSTRUMENTS.map((family) => Number(family === instrument)),
    brightness, count ? (high - low) / 127 : 0, density,
    count ? Math.min(1, length / count / STEPS_PER_BAR) : 0,
    1 - Math.exp(-overlap / steps), energy
  ];
  return { brightness, energy, vector };
}

function cosineSimilarity(a, b) {
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    aa += a[i] ** 2;
    bb += b[i] ** 2;
  }
  return aa && bb ? Math.min(1, dot / Math.sqrt(aa * bb)) : 0;
}

const byName = (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

function sortSegmentsBySound(segments) {
  const remaining = [...segments].sort(byName).map((segment) => ({ segment, vector: segmentSound(segment).vector }));
  if (!remaining.length) return [];
  let head = remaining.shift();
  const result = [head.segment];
  while (remaining.length) {
    let best = -1, index = 0;
    for (let i = 0; i < remaining.length; i += 1) {
      const score = cosineSimilarity(head.vector, remaining[i].vector);
      if (score > best) { best = score; index = i; }
    }
    [head] = remaining.splice(index, 1);
    result.push(head.segment);
  }
  return result;
}

function sortSegmentsBySimilarTo(segments, reference) {
  if (!reference) return [...segments].sort(byName);
  const vector = segmentSound(reference).vector;
  return segments.map((segment) => ({ segment, score: cosineSimilarity(vector, segmentSound(segment).vector) }))
    .sort((a, b) => Number(b.segment.id === reference.id) - Number(a.segment.id === reference.id) || b.score - a.score || byName(a.segment, b.segment))
    .map(({ segment }) => segment);
}

function sortSegments(segments, mode, reference) {
  if (mode === 'sound') return sortSegmentsBySound(segments);
  if (mode === 'similar') return sortSegmentsBySimilarTo(segments, reference);
  if (mode === 'brightness' || mode === 'energy') {
    return segments.map((segment) => ({ segment, score: segmentSound(segment)[mode] }))
      .sort((a, b) => b.score - a.score || byName(a.segment, b.segment)).map(({ segment }) => segment);
  }
  return [...segments].sort((a, b) => (mode === 'recent' && b.updatedAt.localeCompare(a.updatedAt)) || byName(a, b));
}

export { segmentSound, cosineSimilarity, sortSegmentsBySound, sortSegmentsBySimilarTo, sortSegments };
