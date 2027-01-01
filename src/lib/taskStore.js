// Shared checkbox task list, stored as JSON in `.store/tasks.json` beside
// sparks. It is app-internal data, not a vault note. Task rows carry an
// updatedAt clock and deletion is a tombstone, so two devices can be merged
// row-by-row instead of one whole-file save overwriting the other.

const TASKS_FILE_NAME = 'tasks.json';

function makeTaskId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

const cleanTaskText = (text) => String(text || '').replace(/[\t\n\r]+/g, ' ').trim();
// Exactly one optional tag per task. Kept as plain text without # or commas.
const cleanTaskTag = (tag) => String(tag || '').replace(/[\t\n\r,;]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^#+\s*/, '');

function cleanTask(task) {
  const text = cleanTaskText(task?.text);
  const id = String(task?.id || '').trim();
  if (!id || !text) return null;
  const createdAt = Number(task.createdAt) || Date.now();
  return {
    id,
    text,
    tag: cleanTaskTag(task.tag),
    done: !!task.done,
    deleted: !!task.deleted,
    createdAt,
    updatedAt: Number(task.updatedAt) || createdAt
  };
}

function parseTasksFile(raw) {
  if (!raw || !String(raw).trim()) return [];
  try {
    const data = JSON.parse(raw);
    const list = Array.isArray(data) ? data : data?.tasks;
    if (!Array.isArray(list)) return [];
    return list.map(cleanTask).filter(Boolean).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  } catch {
    return [];
  }
}

function serializeTasksFile(tasks) {
  const list = (Array.isArray(tasks) ? tasks : []).map(cleanTask).filter(Boolean).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  return `${JSON.stringify({ version: 1, tasks: list }, null, 2)}\n`;
}

// Row-wise three-way merge. Base is what this device last saw; the current
// row-wise clocks do the real work, while base keeps one side's unchanged
// copy from winning just because it was read later.
function mergeTasks(base, mine, theirs) {
  const byId = new Map();
  [base, mine, theirs].forEach((list) => (Array.isArray(list) ? list : []).forEach((task) => {
    const clean = cleanTask(task);
    if (clean) byId.set(clean.id, { base: byId.get(clean.id)?.base, mine: byId.get(clean.id)?.mine, theirs: byId.get(clean.id)?.theirs });
  }));
  (Array.isArray(base) ? base : []).forEach((task) => {
    const clean = cleanTask(task);
    if (clean) byId.get(clean.id).base = clean;
  });
  (Array.isArray(mine) ? mine : []).forEach((task) => {
    const clean = cleanTask(task);
    if (clean) byId.get(clean.id).mine = clean;
  });
  (Array.isArray(theirs) ? theirs : []).forEach((task) => {
    const clean = cleanTask(task);
    if (clean) byId.get(clean.id).theirs = clean;
  });
  const merged = [];
  byId.forEach(({ base: b, mine: m, theirs: t }, id) => {
    let row = null;
    if (m && t) {
      row = m.updatedAt === t.updatedAt ? t : m.updatedAt > t.updatedAt ? m : t;
    } else if (m || t) {
      // Adds survive. A genuinely removed non-tombstone row (old data only)
      // is a delete when it was in base and unchanged on the other side.
      const present = m || t;
      const absentSideKnew = b && b.updatedAt === (m ? t?.updatedAt : m?.updatedAt);
      row = absentSideKnew ? null : present;
    }
    if (row) merged.push(row);
  });
  return merged.sort((a, b2) => a.createdAt - b2.createdAt || a.id.localeCompare(b2.id));
}

function applyTaskMutation(tasks, mutation, now = Date.now()) {
  const list = (Array.isArray(tasks) ? tasks : []).map(cleanTask).filter(Boolean);
  if (mutation?.op === 'add') {
    const text = cleanTaskText(mutation.text);
    const id = cleanTaskText(mutation.id) || makeTaskId();
    if (!text || list.some((task) => task.id === id)) return list;
    return [...list, {
      id,
      text,
      tag: cleanTaskTag(mutation.tag),
      done: false,
      deleted: false,
      createdAt: now,
      updatedAt: now
    }];
  }
  if (mutation?.op === 'toggle') {
    return list.map((task) => task.id === mutation.id && !task.deleted ? { ...task, done: !!mutation.done, updatedAt: now } : task);
  }
  if (mutation?.op === 'delete') {
    return list.map((task) => task.id === mutation.id && !task.deleted ? { ...task, deleted: true, updatedAt: now } : task);
  }
  return list;
}

const visibleTasks = (tasks) => (Array.isArray(tasks) ? tasks : []).filter((task) => !task.deleted);

export { TASKS_FILE_NAME, makeTaskId, cleanTaskTag, cleanTaskText, parseTasksFile, serializeTasksFile, mergeTasks, applyTaskMutation, visibleTasks };
