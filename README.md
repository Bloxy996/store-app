# store

A minimalist, Notion/Obsidian-hybrid local-first file store for `.md`
notes (plus `.base` database, `.canvas` board, and `.vec` vector art
files). It opens straight into browser-local storage with no sign-in.
Google Drive storage can be attached later from Settings, either through
Google OAuth or the included Apps Script proxy. The React SPA is packaged
as an installable PWA; the optional Node backend only brokers Google auth,
Drive access, chat relays and phone links.

## Features

- Markdown notes with a live "WYSIWYG-ish" CodeMirror 6 editor
  (wikilinks, tags, columns, callouts, toggles, tables)
- Notion-style `.base` databases (table/board/gallery views, typed
  columns, filtering/sorting)
- `.canvas` boards and an Obsidian-style local/full graph view
- A topological (node/edge graph) vector art editor (`.vec` files) that
  compiles straight to SVG
- Full-text search and a wikilink-based backlink index
- Multi-pane/tab editing with split panes
- Installable as a PWA; local vault content persists in browser IndexedDB
  by default, with Google Drive available as optional cloud storage
  (see `CLAUDE.md` section 3.1)

## Getting started

```bash
npm install
npm run dev       # start the dev server
npm run build     # production build
npm run preview   # preview a production build locally
```

No Google setup is needed for local storage. To attach Drive through the
backend, you'll need a Google Cloud project with the Drive API enabled and
an OAuth client ID. Alternatively, use the included Apps Script proxy.

## Apps Script proxy setup

If you prefer not to manage OAuth client credentials, you can deploy
the included Google Apps Script as a proxy. It runs under your own
Google identity, so visitors never need their own OAuth grant. The proxy
supports the same Drive-backed store features as Google sign-in: every file kind,
uploads/downloads, moves, deletion and phone linking.

1. Open `google/appscript.gs` in the Apps Script editor.
2. In the left sidebar, click Services (+) and add the **Drive API**
   (version 3). Enable it in the linked Cloud project when prompted.
3. Replace `YOUR_SECRET_HERE` in the `setSecret()` function with a
   long random string (e.g., from `uuidgenerator.net` or run
   `openssl rand -hex 24` locally). Select the `setSecret` function
   in the toolbar dropdown and click **Run** once. This stores the
   secret in Script Properties.
4. Deploy the script as a **Web App** (Execute as: Me, Who has access:
   Anyone). Copy the deployment URL (ends in `/exec`).
5. In the app’s Settings → Store page, choose “Connect Apps Script” and
   enter the URL and your secret. Test by visiting
   `<WebAppURL>?action=ping&secret=<your secret>` – you should see
   `{"ok":true}`.

The shared secret is the only thing protecting a web deployment open to
"Anyone": anyone who learns both it and the script address can use the
script's Drive access. Keep both private. Large uploads do not expose the
script's Google token; the script opens a one-time Drive upload address
and the browser or phone sends bytes straight there. **Link phone** gives
Android a separate restricted key for spark, task and special-note routes;
signing out of proxy mode revokes those keys.

Whenever you edit `appscript.gs`, you must push a new version of the
deployment for changes to take effect.

## Architecture

See [`CLAUDE.md`](./CLAUDE.md) for the full set of architecture
decisions and conventions (tech stack, storage backends, file layout,
performance notes).

## License

MIT — see [`LICENSE`](./LICENSE).
