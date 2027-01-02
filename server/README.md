# store backend

Holds the Google OAuth refresh token server-side and proxies Drive REST
calls for the frontend, replacing the old client-side Google Identity
Services token-client flow (see `CLAUDE.md` section 2 for why).

## What this does (and doesn't) change

- The refresh token and client secret stay on this server, so sign-in
  lasts. The frontend holds no token in `localStorage`; it calls
  `/api/drive/*` with `credentials: 'include'`, and the session cookie
  (set by `/auth/callback`) authorizes those calls.
- File bytes are the exception, to save the host's transfer allowance: the
  frontend takes a short-lived access token from `/auth/picker-token`, keeps
  it in memory and downloads from Google itself (`/content` and `/blob` are
  the fallback). Uploads go to one-time Drive URLs from `upload-session`.
- **Known security risk:** that token has the app's whole Drive scope (all
  of the user's Drive) and lasts up to an hour. Malicious script running in
  the app could copy it and use it elsewhere until it expires, which the
  relay alone did not allow. So: no untrusted scripts in the frontend, and
  never store or log the token. To undo the trade-off, drop `downloadDirect`
  in `src/lib/driveApi.js` (downloads then count against the host's
  transfer allowance again).
- The Apps Script proxy mode (`isProxy`/`proxy*` in `driveApi.js`) is a
  separate, still-supported way to run store without standing up this
  server at all; its deployment covers the same Drive-backed operations
  and the Android phone routes itself.
- Note **content** still never touches this server's disk — requests are
  proxied through in memory (or streamed, for `/blob`), matching the
  zero-local-storage rule in `CLAUDE.md` section 3.1. This server has
  no database; the only thing it persists is the session cookie
  (encrypted, held in the browser) containing the refresh token.

## Setup

1. In the Google Cloud project already used for the OAuth client ID
   (`CLAUDE.md` / README's "Getting started" section), open that
   OAuth client's settings and add this server's `/auth/callback` URL
   under **Authorized redirect URIs** (e.g.
   `http://localhost:8787/auth/callback` for local dev). You'll also need
   the client secret now, since this is a server-side (authorization code)
   flow rather than the old browser-only implicit flow — grab it from the
   same OAuth client page.
2. `cp .env.example .env` and fill in `GOOGLE_CLIENT_ID`,
   `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `FRONTEND_URL`, and a
   random `SESSION_SECRET`.
3. `npm install`
4. `npm run dev` (or `npm start`)

## Frontend wiring

Set `VITE_BACKEND_URL` in the frontend's `.env` (e.g.
`http://localhost:8787` for local dev) — see `src/lib/vaultConfig.js`.

## Deploying

**Stand-in host (e.g. Render, while Vercel is paused).** Make a Node web
service from the repo with the root directory left empty (the server imports
`src/lib/sparkStore.js`), build command `cd server && npm install`, start
command `cd server && npm start`. Set `GOOGLE_CLIENT_ID`,
`GOOGLE_CLIENT_SECRET`, `SESSION_SECRET` (the same as on Vercel, to keep the
phone linked), `GOOGLE_REDIRECT_URI` (`https://<service>/auth/callback`, also
added to the Google OAuth client), `FRONTEND_URL`
(`https://<user>.github.io`) and `NODE_ENV=production`. Then set the repo's
`VITE_BACKEND_URL` secret to the service's address and run the deploy
workflow.

The backend runs on Vercel. `src/index.js` (local dev) and
`api/index.js` (Vercel) are two thin entrypoints onto the same
route/middleware code (`src/app.js`), so behavior can't drift between
them.

- **Vercel (frontend + this Node backend together, one project):**
  the root `/vercel.json` builds the Vite frontend as a static site and
  `server/api/index.js` as one Node serverless function in the same
  project, so both deploy from a single `vercel push`/Git-connected
  deploy. Set as Vercel project env vars: `GOOGLE_REDIRECT_URI` to
  `https://<your-app>.vercel.app/auth/callback`, `FRONTEND_URL` to
  `https://<your-app>.vercel.app`, and `VITE_BACKEND_URL` to an empty
  string (frontend and backend share one origin, so calls are relative).
  Verified against a real deployment.
- **GitHub Pages (a second copy of the frontend, same backend):**
  `.github/workflows/deploy.yml` builds the frontend and publishes it to
  Pages (repo Settings → Pages → Source: "GitHub Actions"). Pages can't
  run the backend, so that build calls the Vercel one cross-origin: set
  the repo's `VITE_BACKEND_URL` Actions secret to
  `https://<your-app>.vercel.app`, and add the Pages origin to the
  Vercel project's `FRONTEND_URL`, comma-separated after the Vercel
  address (`https://<your-app>.vercel.app,https://<user>.github.io`).
  The cross-site session cookie is `sameSite: 'none'` in production
  (`src/session.js`); browsers that block third-party cookies won't
  stay signed in on the Pages copy.

There used to be a third piece here — a separate Python process
(`server/python/`) that needed its own persistent host regardless of
which path above was in use, since its embedding model had to stay
loaded in memory across requests. That's gone: the Statements spark
category now runs entirely client-side (`src/lib/statementsEngine.js`
and friends, on the frontend) instead of calling out to a Python
service, so there's nothing left that needs a long-running host outside
the two paths above.
