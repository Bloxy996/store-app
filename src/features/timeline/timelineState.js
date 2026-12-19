// ---------------------------------------------------------------------------
// Timeline documents: a nonlinear timeline. The built-in Timeline page keeps
// one per scope (General, each project) in `.store/workspace.json`
// (lib/workspace.js); older `.timeline` files hold the same document.
//   { version: 1,
//     tracks: [{ id, name, from }],        from = id of the event this
//                                           track branches off, or ''
//     events: [{ id, track, title, when, note, link, file?, after: [eventId] }] }
//     (`link` is a note name; `file` is that note's id when it was picked from the list)
//
// Nothing has to sit on one dated line:
//   - tracks run in parallel, and a track can branch off an event;
//   - `when` is free text ("1042", "2024-03-05", "Era 2, year 14"); the
//     numbers in it order dated events against each other;
//   - an event with no `when` is placed only by its `after` links.
// layoutTimeline() turns those rules into a column per event.
// ---------------------------------------------------------------------------
const emptyTimeline = () => ({ version: 1, tracks: [{ id: 'main', name: 'Main', from: '' }], events: [] });
// The path Chat names the built-in timeline of the current space by (it is not a file).
const BUILT_IN_TIMELINE = 'vault/Timeline.builtin';
const text = (v) => (typeof v === 'string' ? v : '');

function parseTimeline(content) {
  let raw = null;
  try {
    raw = JSON.parse(content || '');
  } catch {
    raw = null;
  }
  if (!raw || typeof raw !== 'object') return emptyTimeline();
  const seen = new Set();
  const fresh = (id) => typeof id === 'string' && id && !seen.has(id) && seen.add(id);
  const tracks = (Array.isArray(raw.tracks) ? raw.tracks : []).filter((t) => t && fresh(t.id)).map((t) => ({ id: t.id, name: text(t.name) || 'Track', from: text(t.from) }));
  if (!tracks.length) tracks.push({ id: 'main', name: 'Main', from: '' });
  const trackIds = new Set(tracks.map((t) => t.id));
  const events = (Array.isArray(raw.events) ? raw.events : [])
    .filter((e) => e && fresh(e.id))
    .map((e) => ({
      id: e.id,
      track: trackIds.has(e.track) ? e.track : tracks[0].id,
      title: text(e.title),
      when: text(e.when),
      note: text(e.note),
      link: text(e.link),
      ...(e.file ? { file: text(e.file) } : {}),
      after: Array.isArray(e.after) ? e.after.filter((a) => typeof a === 'string') : []
    }));
  const eventIds = new Set(events.map((e) => e.id));
  events.forEach((e) => {
    e.after = Array.from(new Set(e.after.filter((a) => eventIds.has(a) && a !== e.id)));
  });
  tracks.forEach((t) => {
    if (!eventIds.has(t.from)) t.from = '';
  });
  return { version: 1, tracks, events };
}

// "Era 2, year 14" -> [2, 14]; "2024-03-05" -> [2024, 3, 5]; "-300" -> [-300].
// Returns null when there is no number to order by.
function whenKey(when) {
  const s = String(when || '').trim();
  const nums = s.match(/\d+(\.\d+)?/g);
  if (!nums) return null;
  const key = nums.map(Number);
  if (/^(-|−)\s*\d/.test(s) || /\b(bc|bce)\b/i.test(s)) key[0] = -key[0];
  return key;
}

function compareKeys(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

// Ordering edges [beforeId, afterId] implied by the document.
function orderEdges(doc) {
  const edges = [];
  doc.events.forEach((e) => e.after.forEach((a) => edges.push([a, e.id])));
  // A branch starts after the event it forks from.
  doc.tracks.forEach((t) => {
    if (t.from) doc.events.filter((e) => e.track === t.id).forEach((e) => edges.push([t.from, e.id]));
  });
  // Dated events follow one another by date; equal dates share a column.
  const dated = doc.events.map((e) => ({ id: e.id, key: whenKey(e.when) })).filter((e) => e.key).sort((a, b) => compareKeys(a.key, b.key));
  let prevGroup = [];
  let group = [];
  dated.forEach((e, i) => {
    if (i > 0 && compareKeys(dated[i - 1].key, e.key) !== 0) {
      prevGroup = group;
      group = [];
    }
    group.push(e.id);
    prevGroup.forEach((p) => edges.push([p, e.id]));
  });
  return edges;
}

// Would "event `id` happens after `afterId`" contradict the existing order?
function wouldLoop(doc, id, afterId) {
  if (id === afterId) return true;
  const next = new Map();
  orderEdges(doc).forEach(([a, b]) => {
    if (!next.has(a)) next.set(a, []);
    next.get(a).push(b);
  });
  const stack = [id];
  const seen = new Set();
  while (stack.length) {
    const cur = stack.pop();
    if (cur === afterId) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    (next.get(cur) || []).forEach((n) => stack.push(n));
  }
  return false;
}

// Places every event: { columns, rows: [{ track, height, cells }],
// pos: Map(eventId -> { col, trackIndex, slot }) }. An event's column is
// one past the latest thing it must follow, so unrelated events on
// different tracks can share a column (they are parallel).
function layoutTimeline(doc) {
  const col = new Map(doc.events.map((e) => [e.id, 0]));
  const edges = orderEdges(doc).filter(([a, b]) => col.has(a) && col.has(b));
  // Longest-path relaxation; the pass cap keeps a contradictory document
  // (a loop made by hand-editing the file) from spinning forever.
  for (let pass = 0; pass < doc.events.length; pass++) {
    let changed = false;
    edges.forEach(([a, b]) => {
      if (col.get(b) < col.get(a) + 1 && col.get(a) + 1 <= doc.events.length) {
        col.set(b, col.get(a) + 1);
        changed = true;
      }
    });
    if (!changed) break;
  }
  const pos = new Map();
  const rows = doc.tracks.map((track, trackIndex) => {
    const perCol = new Map();
    doc.events
      .filter((e) => e.track === track.id)
      .forEach((e) => {
        const c = col.get(e.id);
        const slot = perCol.get(c) || 0;
        perCol.set(c, slot + 1);
        pos.set(e.id, { col: c, trackIndex, slot });
      });
    return { track, height: Math.max(1, ...perCol.values()) };
  });
  const columns = Math.max(0, ...col.values()) + 1;
  return { columns, rows, pos };
}
// `from`'s tracks and events added to `into`, under new ids so nothing
// collides. `label` prefixes the track names to say where they came from.
function mergeTimelines(into, from, label, newId) {
  const ids = new Map();
  const swap = (id, prefix) => ids.get(id) || ids.set(id, newId(prefix)).get(id);
  from.events.forEach((e) => swap(e.id, 'ev'));
  const tracks = from.tracks.map((t) => ({ id: swap(t.id, 'tr'), name: label ? `${label}: ${t.name}` : t.name, from: t.from ? ids.get(t.from) || '' : '' }));
  const events = from.events.map((e) => ({ ...e, id: ids.get(e.id), track: ids.get(e.track), after: e.after.map((a) => ids.get(a)).filter(Boolean) }));
  // A timeline that is still just its empty starting track is replaced, not added to.
  const untouched = !into.events.length && into.tracks.length === 1 && into.tracks[0].id === 'main';
  return { version: 1, tracks: [...(untouched ? [] : into.tracks), ...tracks], events: [...into.events, ...events] };
}

export { BUILT_IN_TIMELINE, emptyTimeline, parseTimeline, whenKey, compareKeys, orderEdges, wouldLoop, layoutTimeline, mergeTimelines };
