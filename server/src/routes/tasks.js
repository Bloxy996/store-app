import express, { Router } from 'express';

import { requireLinkKey, sparkFail } from './sparks.js';
import * as drive from '../driveClient.js';
import { TASKS_FILE_NAME, applyTaskMutation, parseTasksFile, serializeTasksFile, visibleTasks } from '../../../src/lib/taskStore.js';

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
    let { file, tasks } = await readTasks(req);
    const next = applyTaskMutation(tasks, { ...req.body, op });
    const body = serializeTasksFile(next);
    if (file) await drive.updateFileContent(req.accessToken, file.id, body, 'application/json');
    else file = await drive.createFile(req.accessToken, req.link.f, TASKS_FILE_NAME, body, 'application/json');
    res.json({ tasks: visibleTasks(next) });
  } catch (err) {
    sparkFail(res, err, 'Task save failed');
  }
});

export { router as tasksRouter };
