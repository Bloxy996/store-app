import compression from 'compression';
import cors from 'cors';
import express from 'express';

import { config } from './config.js';
import { authRouter } from './routes/auth.js';
import { chatRouter } from './routes/chat.js';
import { linksRouter } from './routes/links.js';
import { driveRouter } from './routes/drive.js';
import { drivesRouter } from './routes/drives.js';
import { sparksRouter } from './routes/sparks.js';
import { tasksRouter } from './routes/tasks.js';
import { specialNotesRouter } from './routes/specialNotes.js';

// Factored out of index.js so both the long-running Node entrypoint
// (index.js, for local dev or any plain Node host) and the Vercel serverless
// entrypoint (api/index.js) construct the exact same app — no route/CORS
// config duplicated or drifting between the two.
//
// There used to be a third router here (statementsRouter) proxying to a
// separate Python process for phrase-similarity/spellcheck. That's gone —
// the Statements spark category now runs entirely
// client-side (src/lib/statementsEngine.js and friends), so this backend
// no longer has any compute-heavy route, just auth + Drive proxying.
function createApp() {
  const app = express();

  // credentials:true is required for the session cookie to travel with
  // cross-origin fetches from the frontend (e.g. GitHub Pages calling the Vercel
  // backend, two different domains). When frontend and backend are deployed together
  // on Vercel (same origin, see /vercel.json) this is harmless — same-origin
  // requests aren't subject to CORS in the first place.
  app.use(
    cors({
      origin: config.frontendUrls,
      credentials: true,
      // Read by driveApi.js's driveGetFileBlob when a file comes in parts.
      exposedHeaders: ['Content-Range', 'ETag']
    })
  );

  // gzip/brotli for JSON and text (file lists, note bodies): typically a
  // 70-80% cut on the wire. Images and other already-compressed types are
  // skipped by the default filter.
  app.use(compression());

  app.get('/healthz', (req, res) => res.json({ ok: true }));

  app.use(authRouter);
  app.use(driveRouter);
  app.use(drivesRouter);
  app.use(sparksRouter);
  app.use(tasksRouter);
  app.use(specialNotesRouter);
  app.use(chatRouter);
  app.use(linksRouter);

  app.use((err, req, res, next) => {
    console.error('Unhandled error:', err);
    if (res.headersSent) {
      next(err);
      return;
    }
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

export { createApp };
