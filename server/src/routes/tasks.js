import express, { Router } from 'express';

import { requireLinkKey, sparkFail } from './sparks.js';
import * as drive from '../driveClient.js';
import { TASKS_FILE_NAME, applyTaskMutation, mergeTasks, parseTasksFile, serializeTasksFile, visibleTasks } from '../../../src/lib/taskStore.js';

// The Android companion's access to the shared checkbox task list. The list
// itself lives in `.store/tasks.json` in Drive (same file the PWA writes);
// these routes only let a linked phone read it and apply one small mutation
// without holding a browser session cookie.
const router = Router();

async function readTasks(req) {
  const file = await drive.findChildFile(req.accessToken, req.link.f, TASKS_FILE_NAME);
  if (!file) return { file: null, tasks: [] };
  return { file, tasks: parseTasksFile(await drive.getFileContent(req.accessToken, file.id)) };
}

// Re-read immediately before writing and merge the mutation into any row
// another device wrote since our first read. A same-instant write can still
// race at Drive, but the common phone/web overlap no longer drops rows.
async function writeMergedTasks(req, file, base, mine) {
  if (!file) {
    const appeared = await drive.findChildFile(req.accessToken, req.link.f, TASKS_FILE_NAME);
    if (!appeared) {
      await drive.createFile(req.accessToken, req.link.f, TASKS_FILE_NAME, serializeTasksFile(mine), 'application/json');
      return mine;
    }
    file = appeared;
  }
  const raw = await drive.getFileContent(req.accessToken, file.id);
  const remote = parseTasksFile(raw);
  const next = raw === serializeTasksFile(base) ? mine : mergeTasks(base, mine, remote);
  await drive.updateFileContent(req.accessToken, file.id, serializeTasksFile(next), 'application/json');
  return next;
}

router.get('/api/tasks', requireLinkKey, async (req, res) => {
  try {
    const { tasks } = await readTasks(req);
    res.json({ tasks: visibleTasks(tasks) });
  } catch (err) {
    sparkFail(res, err, 'Tasks load failed');
  }
});

// { op: 'add', text, tag } / { op: 'toggle', id, done } / { op: 'delete', id }.
router.post('/api/tasks/mutate', express.json({ limit: '64kb' }), requireLinkKey, async (req, res) => {
  const op = String(req.body?.op || '');
  if (!['add', 'toggle', 'delete'].includes(op)) {
    res.status(400).json({ error: 'Unknown task change' });
    return;
  }
  try {
    const { file, tasks } = await readTasks(req);
    const mine = applyTaskMutation(tasks, { ...req.body, op });
    const next = await writeMergedTasks(req, file, tasks, mine);
    res.json({ tasks: visibleTasks(next) });
  } catch (err) {
    sparkFail(res, err, 'Task save failed');
  }
});

export { router as tasksRouter };
