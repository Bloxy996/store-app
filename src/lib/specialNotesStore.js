// Shared state for notes surfaced as special: bookmarks are synchronized
// across devices, while each device also publishes the notes its own
// offline rules currently cover. Both live in `.store/special-notes.json` so
// the Android companion can list the same notes without reading browser
// IndexedDB.

const SPECIAL_NOTES_FILE_NAME = 'special-notes.json';

function emptySpecialNotes() {
  return { version: 1, bookmarks: {}, offlineDevices: {} };
}

function cleanName(name) {
  return String(name || '').trim();
}

function parseSpecialNotesFile(raw) {
  if (!raw || !String(raw).trim()) return emptySpecialNotes();
  try {
    const data = JSON.parse(raw);
    const out = emptySpecialNotes();
    Object.entries(data?.bookmarks || {}).forEach(([id, row]) => {
      if (id) out.bookmarks[id] = { on: !!row?.on, updatedAt: Number(row?.updatedAt) || 0 };
    });
    Object.entries(data?.offlineDevices || {}).forEach(([device, row]) => {
      if (!device) return;
      out.offlineDevices[device] = {
        updatedAt: Number(row?.updatedAt) || 0,
        notes: (Array.isArray(row?.notes) ? row.notes : []).map((note) => ({ id: String(note?.id || ''), name: cleanName(note?.name) })).filter((note) => note.id)
      };
    });
    return out;
  } catch {
    return emptySpecialNotes();
  }
}

function serializeSpecialNotesFile(data) {
  const clean = emptySpecialNotes();
  Object.entries(data?.bookmarks || {}).forEach(([id, row]) => {
    if (id) clean.bookmarks[id] = { on: !!row?.on, updatedAt: Number(row?.updatedAt) || 0 };
  });
  Object.entries(data?.offlineDevices || {}).forEach(([device, row]) => {
    const notes = (Array.isArray(row?.notes) ? row.notes : []).map((note) => ({ id: String(note?.id || ''), name: cleanName(note?.name) })).filter((note) => note.id);
    if (device && notes.length) clean.offlineDevices[device] = { updatedAt: Number(row?.updatedAt) || 0, notes };
  });
  return `${JSON.stringify(clean, null, 2)}\n`;
}

// Bookmark rows merge key-by-key by their clocks. Offline device sections
// are owned by one device each, so the newer whole section wins.
function mergeSpecialNotes(base, mine, theirs) {
  const out = emptySpecialNotes();
  const keys = new Set([...Object.keys(base?.bookmarks || {}), ...Object.keys(mine?.bookmarks || {}), ...Object.keys(theirs?.bookmarks || {})]);
  keys.forEach((id) => {
    const m = mine?.bookmarks?.[id];
    const t = theirs?.bookmarks?.[id];
    const row = m && t ? (m.updatedAt === t.updatedAt ? t : m.updatedAt > t.updatedAt ? m : t) : m || t || base?.bookmarks?.[id];
    if (row) out.bookmarks[id] = { on: !!row.on, updatedAt: Number(row.updatedAt) || 0 };
  });
  const devices = new Set([...Object.keys(base?.offlineDevices || {}), ...Object.keys(mine?.offlineDevices || {}), ...Object.keys(theirs?.offlineDevices || {})]);
  devices.forEach((device) => {
    const b = base?.offlineDevices?.[device];
    const m = mine?.offlineDevices?.[device];
    const t = theirs?.offlineDevices?.[device];
    let row = null;
    if (m && t) row = m.updatedAt === t.updatedAt ? t : m.updatedAt > t.updatedAt ? m : t;
    else if (m) row = m;
    else if (t) {
      // A section present unchanged in base and theirs but absent in mine was
      // deliberately removed by this device; without this, any unrelated
      // merge would resurrect its last offline mirror.
      if (!(b && b.updatedAt === t.updatedAt)) row = t;
    }
    if (row?.notes?.length) out.offlineDevices[device] = { updatedAt: Number(row.updatedAt) || 0, notes: row.notes };
  });
  return out;
}

function withBookmark(data, id, on, now = Date.now()) {
  const next = parseSpecialNotesFile(serializeSpecialNotesFile(data));
  next.bookmarks[id] = { on: !!on, updatedAt: now };
  return next;
}

function withOfflineDeviceNotes(data, device, notes, now = Date.now()) {
  const next = parseSpecialNotesFile(serializeSpecialNotesFile(data));
  const clean = (Array.isArray(notes) ? notes : []).map((note) => ({ id: String(note?.id || ''), name: cleanName(note?.name) })).filter((note) => note.id);
  if (clean.length) next.offlineDevices[device] = { updatedAt: now, notes: clean };
  else delete next.offlineDevices[device];
  return next;
}

function withoutSpecialNote(data, id) {
  const next = parseSpecialNotesFile(serializeSpecialNotesFile(data));
  if (next.bookmarks[id]) next.bookmarks[id] = { on: false, updatedAt: Date.now() };
  Object.keys(next.offlineDevices).forEach((device) => {
    next.offlineDevices[device].notes = next.offlineDevices[device].notes.filter((note) => note.id !== id);
    if (!next.offlineDevices[device].notes.length) delete next.offlineDevices[device];
  });
  return next;
}

function bookmarkedIds(data) {
  return Object.entries(data?.bookmarks || {}).filter(([, row]) => row.on).map(([id]) => id);
}

// Union of the offline notes every device published, latest name winning.
function offlineMirrorNotes(data) {
  const byId = new Map();
  Object.values(data?.offlineDevices || {}).forEach((device) => (device.notes || []).forEach((note) => byId.set(note.id, note)));
  return Array.from(byId.values());
}

export { SPECIAL_NOTES_FILE_NAME, emptySpecialNotes, parseSpecialNotesFile, serializeSpecialNotesFile, mergeSpecialNotes, withBookmark, withOfflineDeviceNotes, withoutSpecialNote, bookmarkedIds, offlineMirrorNotes };
