# CLAUDE.md

Read automatically by Claude Code at the start of every session here.
Holds durable architecture facts so they don't need re-explaining.
Task tracking lives in `TODO.md` (workflow: section 9), not here.

## 1. What this project is

**store** (lowercase) — a local-first note/file app for `.md` notes
(and `.base` database, `.canvas` board, `.vec` vector art,
`.timeline`, `.song` MIDI song files). It opens into browser-local
storage with no sign-in; the user can attach Google Drive storage from
Settings when they want cloud sync. React SPA + PWA, backed by a real
Node/Express server (`server/`) — see section 2's "Hosting" bullet for
where it deploys. The backend is not limited to being an OAuth relay — it's a
normal app server and fair game for new routes, server-side logic,
caching, or anything else that's a better fit there than in the browser.

## 2. Tech stack

- **Frontend:** React 18 + Vite, client-rendered (no SSR).
  `vite-plugin-pwa` handles the service worker/manifest.
- **Editor:** CodeMirror 6, driving a live "WYSIWYG-ish" markdown editor
  (`features/editor/`).
- **Storage:** local IndexedDB is the default vault (`lib/localDrive.js`).
  Optional Google Drive spaces use the Drive REST API through the backend
  or an Apps Script proxy. `lib/driveApi.js` dispatches the same file
  operations across those backends; IndexedDB and an in-memory `Map` are
  caches for Drive-backed vaults (3.1).
- **Backend (`server/`):** Node/Express. Holds the OAuth refresh token
  server-side and proxies `/api/drive/*` calls for the frontend
  (session-cookie authed — see `server/README.md`). This is its current
  job, not a ceiling on its job — extend it for anything that benefits
  from running server-side. There used to be a second, optional Python
  process (`server/python/`) behind `/api/statements/*` for phrase
  similarity/spellcheck (sentence-transformers/torch) — that's gone; the
  Statements spark category (3.9) now runs entirely client-side instead
  (`lib/statementsEngine.js`, `lib/statementsEmbeddings.js`,
  `lib/similarityWorker.js` — `@huggingface/transformers` running
  snowflake-arctic-embed-s as an ONNX build in a Web Worker (the one
  meaning model for Sparks and Chat; a retrieval model, so questions get
  a prefix and phrase scores are stretched, see
  `statementsEmbeddings.js`'s header), plus
  `string-similarity-js`, and `nspell`/`dictionary-en` for spell check).
  Scoring differs from the old Python version
  (Dice vs Ratcliff/Obershelp; see `statementsEngine.js`'s header). The
  model weights load at runtime on first use, not precached, so first
  use needs network once. The build (`scripts/fetch-model.mjs`) puts them
  and the ONNX runtime's `.wasm` files under `public/models/` and
  `public/ort/` (git-ignored, downloads kept in
  `node_modules/.cache/store-models`) so the site serves them itself;
  `vite.config.js`'s `__HOSTED_MODEL__` tells `lib/embedModel.js` what
  was published. It uses that copy first, and huggingface.co / jsDelivr
  when the build could not fetch it or it fails to load. Where WebGPU has
  `shader-f16`, the models run on the graphics chip from fp16 files fetched
  from huggingface.co (not published: too big for Pages), falling back to
  the 8-bit CPU files on any failure (`embedModel.js`'s `openModel`/`runOn`);
  one model copy then, not several. The half that reads a typed phrase for
  media search always runs on the processor. Phones (`lib/device.js`) get one copy of
  each model and no graphics chip: more ran out of memory. `.npmrc` skips onnxruntime-node's CUDA
  download (server-side package, unused). The library is
  only in the worker's own chunk, not the main bundle. This backend has no
  compute-heavy route anymore, and no reason to reach for Python again
  unless something genuinely needs a library with no JS/browser
  equivalent.
- **Auth:** Google Identity Services via the backend's authorization-code
  flow (`hooks/useAuth.js`). A client-only Apps Script proxy mode also
  exists — `lib/driveApi.js`'s `isProxy`/`proxy*` functions and
  `google/appscript.gs`. It covers the same Drive-backed features. Its shared secret is the master credential; file
  bytes use one-time Drive upload URLs and ranged downloads, and Android
  uses separate restricted `as1` phone keys stored hashed in Script
  Properties rather than that secret.
- **Hosting:** Vercel — frontend as a static build + backend as one
  serverless function (`server/api/index.js`) in the same project, via
  the root `vercel.json`. GitHub Pages serves a second copy of the
  frontend (`deploy.yml`) that calls the same Vercel backend
  cross-origin. `server/src/index.js` is the plain-Node entrypoint for
  local dev; both entrypoints share one Express app
  (`server/src/app.js`). See `server/README.md`'s "Deploying" section
  for the env vars.
- **Styling:** plain CSS, one stylesheet per component/feature (section
  5). Global tokens in `styles/theme.css`. Neutral greys only, no
  colour tint in chrome; the user's accent marks links and the active
  thing. Floating surfaces use `--bg-float`, `--shadow-pop`/
  `--shadow-modal`, `--scrim`; shared controls are `.ui-btn`, `.ui-input`,
  `.ui-select`, `.ui-label`, `.ui-card`, `.ui-pop` (bottom of `theme.css`)
  — use them for new UI instead of restating button/field CSS.
- **Android companion:** `android/` — standalone Gradle project. Its
  accessibility service draws a floating bubble that opens a native
  capture panel; the Quick Settings tile opens the same panel, while the
  home-screen widget shows cached recent sparks plus task/special-note
  quick actions and its add button opens the panel. The panel queues sparks
  on the phone and posts them to the server
  (3.9, "Phone link"). The older Chrome sheet (`?embed=spark`) stays for
  Find, edit and image sparks. `deploy.yml` (builds `dist` on every push to `main` and publishes it to
  GitHub Pages, alongside the Vercel deploy; Pages' source must be
  "GitHub Actions") builds a debug APK best-effort
  (never blocks the site deploy; only when the push touched `android/`
  or the workflow file, or on a manual run) and publishes it as `store-sparks.apk`;
  `SparksPanel.jsx` links to it when present.
  **Keep the Sparks app and the site in step:** a way of capturing a
  spark (text, picture, photo, screenshot, recording, share, and
  whatever comes next) that one of them gets, the other gets too, in the
  same piece of work where the platform allows it; where it cannot, say
  so in `android/README.md` and the Sparks Help entry. Add a
  `TODO.md` Backlog entry for any half left undone.

## 3. Architecture notes

### 3.1 Local storage of note content

Store is local-first. With no cloud space attached, the vault folder is the
virtual `local` root and file/folder metadata plus note/media bytes live in
the dedicated `store-local-vault` IndexedDB database (`lib/localDrive.js`).
That database is the source of truth, not a cache: clearing it deletes the
local vault. The active vault record stored under `STORE_META`'s
`vaultFolder` carries a `type` (`local`, `google`, or `proxy`); legacy
typeless Drive folder records are kept as `legacyVaultFolder` but no longer
decide where startup goes.

For a Drive-backed vault, note content primarily lives in Drive. IndexedDB
and offline rules remain caches there: files/folders marked "Available
offline" use `hooks/useOfflineSync.js`, `lib/offlineRules.js`, and the
`STORE_OFFLINE_NOTES`/`STORE_OFFLINE_ASSETS` stores. Keep
`useOfflineSync.js`'s unsynced-edit warning working for offline files so
people don't silently lose local edits. App settings (accent color,
frontmatter schema, graph view settings) live in `localStorage` in both
modes.

Every note's body is also kept in IndexedDB (`STORE_BODIES`, written by
`useVaultIndex.js`'s `rememberBody` with the storage backend's
`modifiedTime` it was read at, seeded back by `seedBodiesFromDevice`), so a
page load only fetches notes that changed. Longer rows are gzip-compressed
(`lib/bodyEncoding.js`) and rows for files the backend no longer lists are
pruned. It is cleared on sign-out and vault switch.

### 3.2 Drive access layer

Frontend storage calls go through `lib/driveApi.js`, despite the Drive
name: it dispatches among local IndexedDB (`lib/localDrive.js`), the
backend's Google relay, and Apps Script proxy mode. Backend Drive calls go
through `server/src/driveClient.js`. Keeping storage calls centralized in
those files (rather than scattered `fetch`s) makes it easy to see
everywhere persistence is touched — worth keeping as a pattern, not a rule
to route around.

File bytes do not pass through the server: `driveApi.js` downloads from
Google with a short-lived token from `/auth/picker-token` (the relay routes
are the fallback) and uploads through `upload-session` URLs. Vercel's free
plan allows 10 GB a month between its functions and the network, so keep it
that way.

Multi-drive (`server/src/drives.js`, `routes/drives.js`,
`lib/drives.js`, `lib/driveParts.js`): one folder tree in the signed-in account; a folder's
`storeDrive` Drive property names a linked account whose token creates new
files under it (so it owns them). Reads and saves stay on the main token.
Trash/delete retry with linked tokens (owner only). Any new server route
that creates files should pick its token with `tokenForFolder`.

### 3.3 MVC-ish separation

- **Model** = `lib/` (pure functions + `driveApi.js`) and the
  data-shaping hooks (`useVaultSync`, `useVaultIndex`,
  `useDriveImageUrl`).
- **Controller** = the top of `App.jsx` (state, effects, the `handlers`
  object) plus feature-level hooks.
- **View** = `components/` (generic) and `features/*` (feature-specific).
  Views reach Model functions through props/hooks from `App.jsx`.

### 3.4 One source of truth per calculation

| Calculation | Lives in |
|---|---|
| Markdown → tags/frontmatter/wikilinks parsing | `lib/markdownParse.js` |
| Markdown → React elements rendering | `lib/markdownRender.jsx` |
| `query`/`dataview` language | `lib/queryEngine.js` |
| Backlink/wikilink graph | `lib/linkGraph.js` |
| Unmade links (near-duplicate names grouped), unlinked mentions, and the rewrites that repoint or link them (the Details sidebar's Links tab, `features/rightbar/LinkReports.jsx`; saved through `App.jsx`'s `rewriteNote`) | `lib/linkReports.js` |
| Search matching + ranking (notes, structured files via `lib/fileText.js`, sparks; Meaning mode ranks `lib/passages.js` passages in the similarity worker) | `lib/search.js` |
| Find and replace across notes (Search's Replace mode: `buildFindRegex`, `findMatches`, `replaceMatches`; `App.jsx`'s `rewriteNote` does the write) | `lib/search.js` |
| Spell check: the dictionary and the checks (`spellcheckPhrases` for sparks, `spellcheckDocs` for files; run in the similarity worker) | `lib/spellcheck.js` |
| Which words of a file are checked, replacing one (`proseWords`, `replaceWord`; skips what `markdownParse.js`'s `maskNonProse` masks). The user's dictionary is `dictionary` in `.store/workspace.json` | `lib/spellText.js` |
| Split-pane tree math | `lib/paneTree.js` |
| File-kind classification | `lib/vaultConfig.js` |
| Offline root expansion / conflict-copy names | `lib/offlineRules.js` |
| DB row group-by/aggregate | `dbState.js`'s `aggregateDbRows` |
| Notes as database rows (a `.base` with `source`), and writing a cell back as a note property | `features/database/dbNotes.js` (also behind `features/query/QueryTable.jsx`, the table a `TABLE` query draws) |
| Frontmatter schema (device-local properties) | `lib/frontmatterSchema.js` |
| Note types (one list for Codex and `type:` autocomplete, in `.store/workspace.json`) | `lib/workspace.js` kinds; folded into the schema by `schemaWithNoteTypes` |
| Writing one frontmatter property | `lib/markdownParse.js`'s `setFrontmatterProperty` |
| Note checkbox tasks (`- [ ]` parsing/flipping) | `lib/noteTasks.js` (reading view, editor clicks, TASK queries and the Note tasks page) |
| Three-way text merge for sync conflicts | `lib/merge3.js` (used by `lib/conflict.js`) |
| Projects / General / Drafts scope (Drafts: unfinished write-ups in an app-managed `.drafts/` folder at the vault root, made on first use; its scope id is `drafts`) | `lib/workspace.js` + `hooks/useWorkspace.js` |
| Spark line format, categories | `lib/sparkStore.js` |
| Saved spark-search membership/result data | `lib/sparkSearches.js` |
| Graph layout | `features/graph/useForceGraph.js` (d3-force) |

New cross-cutting calculations: one file in `lib/`, imported where
needed, rather than copy-pasted.

### 3.5 Shared UI, floating menus

Icons live in `components/icons.jsx`. Floating/toggleable menus are
usually a local `open` boolean + a block in normal document flow, closed
via `useClickOutside`; `DbPopover` (`features/database/DbCells.jsx`) is a
portal-based approach used where an anchor's scroll position is
unpredictable — a reasonable pattern to reuse, not a one-off to avoid
copying. `PaletteModal` is a centered modal (summon from anywhere).
Settings is a page, not a modal (`features/settings/SettingsView.jsx`,
pseudo-file `__settings__`, per 3.6): appearance, note properties, Chat
model, store folder, and the Help pages; `DbRowDetailModal`/
`DbManageColumnsModal` (right-docked slide-overs) follow the shape that
fits their interaction, not a fixed rule.

### 3.6 Kind-aware routing

`features/editor/EditorContent.jsx` switches on `file.kind` to render
`DatabaseView`/`CanvasView`/`VectorEditorView`/`GraphView`/the markdown
editor. `GraphView` is backed by a singleton pseudo-file
(`graphPaneFile.js`, id `__graph__`) that's injected into `filesById` but
not `sync.filesMeta`. New file kinds: extend this switch; anything not
backed by a real Drive file can follow the same pseudo-file pattern.

### 3.7 File length

Large files (`App.jsx` ~2300 lines, `VectorEditorView.jsx` ~3090,
`markdownRender.jsx` ~790) exist because splitting them means extracting
stateful hooks by hand with no test suite yet — real work, not a "must
never grow" line. Split when it's convenient or when a section is
genuinely reusable elsewhere; don't block a feature on a refactor first.

### 3.8 Internal (non-vault) data: `.store/`

A root-level Drive folder, `.store` (`lib/sparkStore.js`'s
`SPARK_FOLDER_NAME`), holds app-internal data (currently sparks, 3.9)
that shouldn't show up as a browsable note (sparks, 3.9; shared checkbox tasks, 3.12; bookmark/offline special-note state, 3.13). `useVaultSync.js`'s
`splitInternalVaultData` strips it from `foldersMeta`/`filesMeta` in one
place. New internal data: a subfolder under `.store/` keeps that single
strip point working.

### 3.9 Sparks

Sparks are also the raw-idea inbox. A spark line may carry an optional
`~meta` field (`sparkStore.js` header): `untriaged` (in the Inbox; set on capture and import) and
`noteId` (the note it was promoted to). `features/sparks/SparkTriage.jsx`
holds the selection bar (mark as, which adds one of the `SPARK_KINDS` tags:
a spark's kind is an ordinary tag, and an old `k=` field is read as one; move, merge, Make note, Send to game,
delete) and the Word importer (`lib/docxImport.js`, no unzip dependency).
Ideas are plain notes in General's `Ideas/` folder, not a data structure;
games reference them with wikilinks. Each captioned picture in an import (text right after it, or a Caption-style line)
becomes an image spark; every picture is separate by default, with an import option to combine a heading's uncaptioned pictures. (An older import put them in `Spark images/<category>/`
in General; the Images view offers to make image sparks from those.) The Drive-touching parts come from
`App.jsx`'s `sparkTriage` (`handlers.sparksPage.triage`).

Categories are not stored on their own: they are the distinct `category`
paths of the sparks (`buildSparkCategoryTree`). Their display order among
siblings is a JSON array of full paths in `.store/spark-categories.json`
(`useSparks.js`'s `saveCategoryOrder`; unlisted ones follow
alphabetically). Renaming or moving a category rewrites the `category`
prefix of its sparks (`renameSparkCategory`), leaving their array order
alone so a similarity-sorted order survives. The Word importer nests a
sub-heading's category under the heading above it.

The Sparks list is built for thousands of rows: `SparkRow` is memoized,
rows mount `PAGE_SIZE` (200) at a time via an `IntersectionObserver`
sentinel, `.spark-row` uses `content-visibility: auto`, and image fetches
start only near the viewport. Spark writes are serialized in `useSparks`;
background captures/imports pass functional updates so concurrent writes do
not overwrite one another. Density
tokens for the whole app (`--radius-*`, `--ctl-h`, `--icon-btn`,
`--bar-h`, `--row-py`) live in `styles/theme.css`, with larger touch
values under its 720px breakpoint — size new controls from them.

A "spark" is a one-line quick-capture, filed under a nested category,
optionally linked to vault files — not a full vault note. An **image
spark** is the same thing with one or more pictures as its main content
(`imageFileIds`, `sparkStore.js`'s `isImageSpark`) and its text as their
caption. Both are stored tab-separated in `.store/spark.txt`
(`lib/sparkStore.js`; the image ids sit in the field that used to hold
one screenshot id, so old screenshot sparks are image sparks); pictures
go to `.store/spark-attachments/` as normal Drive image uploads
(`useSparks.js`'s `uploadSparkImages`). The Sparks list has a Text /
Images / Audio / Video switch for the current selection; image sparks render as a card
grid with a full-size viewer (`features/sparks/SparkImages.jsx`). An
**audio spark** has one or more clips (`audioFileIds`, kept in the `~meta`
field as `a=id,id`; `isAudioSpark`), recorded in the capture form or
picked as files, uploaded to the same attachments folder and shown as
rows with a player per clip, fetched on Play
(`features/sparks/SparkAudio.jsx`). A **video spark** is the same with
videos (`videoFileIds`, `v=id,id` in `~meta`; `isVideoSpark`), picked,
or recorded from the screen or the camera; it reuses the audio picker,
recorder and card (`kind="video"`). A spark
holds one kind (`sparkMediaKind`): pictures, clips or videos. Bulk captures
can group its files or make one spark per file (`buildSparksFromCapture`'s
`groupMedia`); `splitMediaSparks` separates grouped sparks later and
`mergeSparks` combines them again. A file is
at most `SPARK_MAX_FILE_BYTES` (200 MB, the server's limit too). The
Lookup and Spelling only see text sparks. In the Images, Audio and Video views
sorts, Similar and Dedupe go by the files themselves:
`lib/mediaSimilarity.js` (main thread: fetches blobs, decodes clips to
mono 48 kHz, at most three 10-second stretches, and samples up to five
frames per video) hands them to
`lib/mediaWorker.js`, which runs CLIP (`Xenova/clip-vit-base-patch32`)
for images and video frames, or CLAP (`Xenova/clap-htsat-unfused`) for
audio through `lib/mediaModel.js`. It averages the frame vectors for a video and
reads several files at once in up to
three copies of the worker, and reads newly added files straight from the
upload (`readAhead`). It keeps one vector per file in IndexedDB (`store-media-vectors`, keyed by
model id and file id). A spark's vector is the mean of its files'.
Devices share
these vectors through write-once `.store/media-vectors-*.json` files
(`lib/sharedVectors.js`, pulled and pushed by `readFiles`). Both models are
hosted by the build like the text one. `COPY_FLOOR`
holds the Dedupe thresholds and what they were measured on. A spark's tags (any number, `spark.tags`)
live in the line's optional `~meta` field as `t=a,b`, never in its text;
`features/sparks/SparkTags.jsx` is the one chip editor used by rows, the
selection bar and the capture form. `hooks/useSparks.js` handles its own
load/save outside the main sync loop. UI:
`features/sparks/SparksPanel.jsx` (browse — a full page in a tab, not a
sidebar panel: pseudo-file `__sparks__`, kind `sparks`, per 3.6; opened
from the Home card, the activity bar or `handlers.onOpenSparks`, with
its props in `handlers.sparksPage`) + `SparkCaptureForm.jsx`
(capture — also a configurable Home-page widget and behind the
`#/spark-quick-add` deep link, and
`SparkQuickCapture.jsx`, the compact `?embed=spark` view the Android
entry points show in a floating Custom Tab sheet; `server/src/routes/
auth.js` appends `?auth=` via the URL API so sign-in survives that query).
See `android/README.md` for the Android entry points.

Phone link: the Android panel has no browser session, so
`server/src/routes/sparks.js` gives it a key (`POST /api/sparks/link`,
cookie-authed: the refresh token, the `.store` folder id and
`spark.txt`'s id sealed with
`SESSION_SECRET`) and accepts `POST /api/sparks/append`,
`GET /api/sparks/categories` and `GET /api/sparks/recent` with that key as
a Bearer token. The recent route reads `spark.txt` plus the newest inbox
files and returns only widget-safe metadata (never attachment ids); the
widget renders it from a phone-local cache beside still-queued sparks. An image, audio or video spark from the panel
(photo, screenshot, picked file, microphone or phone-sound recording, camera video, screen recording:
`SparkMediaActivity.kt`, `SparkRecordService.kt`) first uploads each file
through `POST /api/sparks/upload-session` (a one-time Drive upload URL
into `.store/spark-attachments/`; the bytes never pass through the
server), then names the ids in the append. Each append
creates a new `.store/spark-inbox-*.txt` file, never touching `spark.txt`,
because the web app rewrites `spark.txt` whole. Inbox files are written
once and never changed, so no save can overwrite another. `useSparks.js`
folds them into the sparks (one copy per spark id, then `dedupeCapture`)
and permanently deletes a file only after `spark.txt` is saved (they are
write-once internal data); on any failure the files stay and it tries again. Keep it that way: no shared file that both
sides rewrite. Every web save of `spark.txt` (`useSparks.js`'s `persist`)
first re-reads it and, if it changed since this tab last read or wrote it,
merges by spark id (`sparkStore.js`'s `reconcileSparks`) so two tabs or
devices don't overwrite each other. `SparkLinkPhone.jsx` is the `?link=phone` page that
hands the key to the app through `storesparks://link`.
The compact view also has a Find tab (`SparkFinder.jsx`: search, edit,
delete existing sparks). While a spark is typed, `SparkCaptureForm.jsx`
lists the closest existing sparks (`useSparkSimilarity.js`'s
`suggestSimilar`, a quiet worker lookup with no progress bar). Pictures,
audio files or text shared to the installed PWA (manifest `share_target`) are caught by
`public/share-target-sw.js` (pulled into the generated worker with
workbox `importScripts`, so caching stays with `generateSW`), parked in
Cache entries and handed to the capture form by
`lib/sharedScreenshot.js`. The form's Screenshot and "Record what's
playing" buttons go through `lib/screenCapture.js` (`getDisplayMedia`,
so computers only); Photo is a file input with `capture`, shown on
touch devices.

**Sorts** (`lib/sparkSorts.js`, `hooks/useSparkSorts.js` owned by
`App.jsx`, `.store/spark-sorts.json`) are named similarity orderings of
the sparks in some categories, one order per kind. The hook watches the
sparks and places new or changed ones (`plan`: keep, fresh), then stores
each neighbour pair's likeness (the workers' `chain` op); every write
re-reads the file and changes one sort. **Saved searches**
(`lib/sparkSearches.js`, `hooks/useSparkSearches.js`,
`.store/spark-searches.json`) are the same kind of synced, continuously
updated list, but rank their whole membership against one saved phrase and
store each result's score; phones read those results instead of loading a
model. Chat reads them with its `searches` lookup. Outside a sort the list is newest
first. On the list toolbar, acting on the ticked sparks or else the whole
filtered list: **Similar** ranks against the typed phrase (view only,
nothing saved), **Lookup** opens `SparkLookupPanel.jsx` (several phrases
at once, N closest sparks each).
**Spelling** checks the same set (`lib/spellcheck.js`, nspell +
`dictionary-en`, also run in the worker) and lists fixes in
`SparkSpellPanel.jsx`; nothing is saved until one is clicked. A row's
pencil swaps it for `SparkEditRow.jsx` (text, category, linked files). Capturing checks for
duplicates on the main thread (`sparkStore.js`'s `dedupeCapture`, keys
from `lib/phraseText.js`): a line that is already a spark anywhere is
reported and skipped, or replaces the stored text when it is the more
carefully written one; `addSparkCapture` returns `{ added, report }`. All of it runs in a Web
Worker (`lib/similarityWorker.js` → `lib/statementsEngine.js` +
`lib/statementsEmbeddings.js`, reached through `lib/similarity.js`);
`hooks/useSparkSimilarity.js` (owned by `App.jsx`, so a job outlives the
Sparks tab) exposes `{ job, findSimilar, cancel }` and the
page draws `job` as a progress bar. Embeddings are cached per phrase in
the `store-embeddings-arctic-s` IndexedDB database (Chat's passages too). The
model runs in up to four helper workers (`lib/embedWorker.js` →
`lib/embedModel.js`) started by the page (`lib/similarity.js`) when the similarity worker asks
and wired to it by a MessagePort, fed groups of
similar-length texts; `hooks/useEmbeddingWarmup.js` sends every note
passage (`lib/passages.js`, the same cut Chat uses) and spark through a
quiet `warm` job once the store is loaded, which yields to any job the
user starts. Devices share those vectors through Drive: write-once
`.store/embeddings-arctic-s-*.bin` files (vectors under a hash of their
text; format in `statementsEmbeddings.js`, rules in
`useEmbeddingWarmup.js`), downloaded by a device that is missing many,
so only the first device runs the model over the whole store. Not in
proxy mode. Phones (`lib/device.js`) load no model unasked: warm only
takes shared vectors, sorts aren't updated (`useSparkSorts.js`) and added
files aren't read ahead. The warm job also covers the text of databases, boards and
timelines, whose files are kept on the device like note bodies
(`useVaultIndex.js`'s `loadDocs`, shared by it, Search and Chat).

### 3.12 Shared checkbox tasks

`.store/tasks.json` is one serialized JSON row list (`lib/taskStore.js`):
a task has text, one optional tag, done, timestamps, and a tombstoned
`deleted` flag. Rows merge independently by id and newest `updatedAt`, so
two devices may rewrite the same whole file safely; mutations are
client-generated ids (web: `useTasks.js`) and idempotent. The same reducer
backs `server/src/routes/tasks.js` (`GET /api/tasks`,
`POST /api/tasks/mutate`) for the Android launcher (`TaskSync.kt`).

### 3.13 Special notes

A note is special when it is bookmarked or currently covered by Available
offline. `.store/special-notes.json` (`lib/specialNotesStore.js`) holds
shared bookmark tombstones plus per-device mirrors of the note ids/names
that browser's offline rules cover (offline roots themselves stay
device-local). `useSpecialNotes.js` serializes writes and re-read/merges
like sparks. Home lists special notes but they stay ordinary vault notes:
clicking one opens its normal tab in the web app. The Android launcher
uses `server/src/routes/specialNotes.js` to list/create/delete them and
`NoteEditorActivity.kt` to view, edit and rename them natively. Deletes
trash the note and remove its special state; there is no move operation.

### 3.10 Import / Export panel

`features/tools/ToolsPanel.jsx` is the one sidebar panel for moving
content in or out of the store. It shows the store's Compile
(`compile/CompilePanel.jsx`'s `CompileSections`; the reply is applied in
Chat, whose "Paste a reply" box the panel opens), ZIP export, and three
utilities that operate outside the
Drive vault: a local-folder counterpart to Compile/Apply
(`lib/localFs.js`, File System Access API, reuses `compile/
compileVault.js`'s XML format rather than having its own), images→PDF
(`lib/imagesToPdf.js`, client-side via jsPDF), and extracting embedded
base64 images out of the open note (`lib/embeddedImages.js`). (A fourth,
a YouTube-audio-to-vault downloader via yt-dlp/ffmpeg, was removed.)
`features/imageutil/ImageUtilityView.jsx` is a separate full-page utility
(pseudo-file `__image_utility__`, kind `imageutility`, opened by the
activity bar/command palette or `#/image-utility`): images come from the
store/image sparks, the device, a screenshot or the camera, and canvas
editing (`lib/imageEdit.js`) crops, cleans, draws/erases and writes text;
`tesseract.js` OCR is dynamically imported on first use.

### 3.11 Chat (store-scoped assistant)

`features/chat/` — a full page in a tab (pseudo-file `__chat__`, kind
`chat`, per 3.6; props in `handlers.chatPage`). `chatEngine.js` (no
React) splits notes into ~700-character passages that are exact slices
of the note, adds every spark, ranks them against the question by meaning only
(the similarity worker's `rank` op — the same model as 3.9, no second
model, no word score) and builds one prompt with numbered sources,
capped by default at 14 passages / ~9,000 characters because Groq's free
plan allows about 8,000 tokens a minute. `ChatView.jsx` sends it straight
from the browser to an OpenAI-compatible `/chat/completions` endpoint
with the user's own key; there is no shared key. Never add a key to the
repo or the build. One exception to "straight from the browser": Groq
does not let a web page read its `x-ratelimit-*` headers, so Groq
requests go through `server/src/routes/chat.js`
(`POST /api/chat/relay/groq`, cookie-authed, fixed target list), which
forwards the user's key without storing or logging it, streams the
reply back and exposes those headers; `askModel` falls back to the
direct request when the relay is unreachable. `chatLimits.js` parses
the headers into the limit bars under the Chat header (kept per service
in `localStorage`, `store-chat-limits`) and holds `foldRepeats`, which
collapses back-to-back repeated lines for display only; the Copy
buttons under a prompt and an answer copy the raw text.

Conversations are saved: `lib/chatStore.js` defines the format (one
`<title>.chat.json` per conversation, directly in `.store/`, so the list
is just file names from `sync.internalFiles`), `hooks/useChats.js`
(owned by `App.jsx`, passed as `chatPage.chats`) lists, saves, loads,
renames and trashes them, and `ChatView.jsx` saves after each finished
reply. `@[[chat:Title]]` references one: its transcript is downloaded
for that question and added as pinned passages of kind `chat`.

Chat also reads `.base`, `.canvas`, `.flow` and `.timeline` files:
`lib/fileText.js` turns each into plain text, `chatScope.js` lists them
as note nodes carrying `doc: <kind>`, and `ChatView.jsx`'s `prepare`
downloads the ones in scope (kept in memory by `modifiedTime`) and adds
them as note passages labelled read-only. Apply never matches them.

Services are the `PROVIDERS` list in `chatEngine.js` (Groq, OpenRouter,
Gemini, a custom base URL); a new one is a row there, not a new code
path. All settings sit in one `localStorage` entry, `store-chat-settings`
(`loadChatSettings` migrates the older Groq-only keys): per service a
key, base URL, model, cached model list (`listModels`, `GET /models`)
and request settings, plus the retrieval limits. `buildRequestBody`
sends only the settings the user filled in, then the user's extra JSON
fields; `parseExtra` refuses `messages`, `model` and `stream`, which the
app owns. The answering rules (`DEFAULT_RULES`) can be replaced by the
user's own text (`settings.rules`, Settings → Chat model, shown as "Default"), or by
one of the saved instructions (`settings.prompts`, the one in use is
`settings.promptId`; `activeRules` picks); the command format and
folder list are always appended by `buildMessages`. Sources under an
answer lists every passage sent, the cited ones marked.

One send control, three ways out (`SEND_MODES`, `settings.sendMode`):
`key` asks the model; `copy` copies the prompt for another assistant,
whose reply is pasted back; `hybrid` asks the model, which may write a `<handoff>`
(`HANDOFF_PROMPT`, `parseHandoff`): the conversation so far, lookups
included, is then copied as `copy` does. When it hands off is the user's
to steer in their instructions. A new way of sending is one more entry
in `SEND_MODES`. `each` (`runEach`) runs the instruction once per note
named with @, the note given whole as the only source, and merges every
reply's commands into one proposal; a 429 that names a wait
(`err.retryAfter`, set by `askModel`) is waited out and retried.

Outside links: `lib/outsideLinks.js` lists the web addresses a proposal
would add (`newOutsideLinks`) and asks the backend's `POST
/api/links/check` or the Apps Script `checkLinks` action (public
addresses only, never a private network) whether each loads. `ChatView.jsx` does this for
every pending proposal, holds Apply meanwhile, and takes a link whose page
does not exist out of the changes (`dropLinks`). A new command that
carries text must be added to both functions.

Chat works in steps. `chatTools.js` (no React) holds `LOOKUPS`, the one
list of what the model can read by itself (`<lookup name="…" …/>` tags:
files, read, search, meaning, links, tags, properties, sparks,
categories, sorts, unmade, mentions, spelling, spaces, dictionary), each an
entry `{ name, args, about, run(store, args) }`; `LOOKUP_PROMPT` is built
from the list and added by `buildMessages`. `ChatView.jsx`'s `askRounds` asks,
runs the lookups of the reply (`runLookups` over `lookupStore()`), sends
the results back and asks again, up to `MAX_ROUNDS`, then offers
Continue. A pasted reply that holds lookups gets their results copied to
carry back (`usePasted`). Lookups run without approval; every change
still waits for Apply. What Chat may change is the command list in
`compileVault.js` (`APPLY_FORMAT_PROMPT`, `parseApplyXml`; the
single-tag ones are `ACTION_TAGS`, those with a text body `BODY_TAGS`,
both parsed into `actions`), carried out
and undone by `App.jsx`'s `applyCompiledChanges` /
`undoAppliedChanges`. Structured edits cover database rows, columns,
attachments and views; board and flowchart cards, geometry and arrows;
timeline tracks and events; vector canvases and shapes; and song
settings, patterns and clips. `lib/fileEdits.js`'s
`editFile(kind, content, action, { resolveFile })` returns the new
content or throws the reason. Apply writes each edited document once
and Undo restores its previous content. `read` shows the ids the
commands use (`fileText`'s `ids` option or `songText`); `inspect`
renders vectors as images. Open editors re-read content they did not
send themselves (`hooks/useOutsideContent.js`, via `useDiagramDoc`
for songs and timelines).

Space-scoped lookups and file commands accept a space name or id:
General, Drafts, or a game project. Files, search, tags and properties
also accept `space="*"` for lookups. Moves can name a different
`to-space`. `App.jsx` builds each space with `buildScope` and makes
the Drafts root when needed. The built-in Timeline is listed and edited
as `vault/Timeline.builtin` in each space; Apply and Undo write that
space's document through `workspaceStore.update`. Spark edits can
replace links and pictures by reference, and category order is saved
and restored through `sparks.saveCategoryOrder`.

**Standing rule: Chat keeps up with the app.** A feature that adds
information to the store gets a lookup in `LOOKUPS` (or is covered by
an existing one); a feature that adds something a person can do gets a
command (format in `APPLY_FORMAT_PROMPT`, parsing in `parseApplyXml`,
apply and undo in `App.jsx`, a row in `ChatView.jsx`'s `actionRow`), in
the same PR as the feature, with the Chat Help entry updated. Not yet
reachable from Chat (add when touched): uploads, app settings, music
segments and their ramps.

What may be read is `chatScope.js` (no React): a tree of folders/notes
and spark categories, ticks stored per store and project in
`localStorage` (`store-chat-scope:<store>:<project>`) holding only what
the user set, each item following its nearest ticked/unticked ancestor
so new notes are included by default. `@[[Folder/Note]]`, `@[[Folder/]]`,
`@[[sparks:Category]]` and `@[[sparks:*]]` in a question
(`resolveMentions`) add their notes and sparks to the pool even when
unticked and pin them ahead of ranked passages (`retrieve`'s `pinned`).
`ChatSidebar.jsx` is the Chats/Scope panel; `ChatModelSettings.jsx` is the
model section of Settings (`chatEngine.js`'s `onChatSettingsChange` keeps open Chats in step). Answers render through
`renderMarkdownBlocks`; `withCitations` then walks the rendered tree
and swaps each `[n]` in its text for a source button, skipping code.

Every reply is streamed (`askModel`, SSE, `stream_options.include_usage`
with one retry without it; a service that answers in one piece is read
the same way). `askModel` returns the text, the reasoning (a `reasoning`
/`reasoning_content` delta, or a leading `<think>` block), usage, stop
reason, timings, rate-limit headers and, in `other`, every reply field
the app does not use itself; `ReplyInfo` shows all of it. A question is
one assistant message from the start: `steps` (filled by `prepare` and
`retrieve`'s `onStage`) list what was done, and stay under the answer.
While streaming, `streamProse` hides the command blocks; changes are
parsed only from a finished reply (not one stopped or cut by length).

The model never writes. It replies with the Compile/Apply commands
(`compile/compileVault.js`: `<update>`, `<create>`, `<delete>`, plus
`<spark>`), `parseApplyXml` (tolerant of prose and code fences around
the blocks) turns them into a preview, and only the user's Apply calls
`App.jsx`'s `applyCompiledChanges`, the same function Compile/Apply
uses. It returns undo data that `undoAppliedChanges` reverses. "Copy
for Claude" copies the identical prompt, and a pasted reply goes
through the same parser, so the command format has one definition
(`APPLY_FORMAT_PROMPT`) for the app, Groq and any other assistant.

Chat’s **Claude usage** tracker is separate from model/API usage. It
stores email, plan, reset times and short notes on this browser only;
accounts aren’t sent to models or stored with conversations. [Claude
Free](https://support.claude.com/en/articles/8114491-get-started-with-claude)
documents a five-hour session and a variable allowance, not a fixed
message or token count. [The session](https://support.claude.com/en/articles/11647753-how-do-usage-and-length-limits-work)
starts at the first message. [Pro](https://support.claude.com/en/articles/8325606-what-is-the-pro-plan)
and [Max](https://support.claude.com/en/articles/11049741-what-is-the-max-plan)
also have account-specific weekly resets; Max’s separate Fable limit
doesn’t make the whole account unavailable. Record a weekly reset only
when Claude reports it. [Limit notices](https://support.claude.com/en/articles/12466728-troubleshoot-claude-error-messages)
include a time (and a weekday for weekly limits); the tracker converts
explicit time zones to the browser's local time and never estimates a
weekly reset from sign-up. For accounts with paid usage credits enabled,
the tracker shows included allowance, not whether paid requests can still run.
Optional reset alerts work on any Store tab while the app is open, even
when Chat is closed.

## 4. Mobile performance

Priority, not just a desktop app: code-split anything outside the
note-editing hot path (each view in `EditorContent.jsx`, the help modal,
palette, Compile and Tools panels are `React.lazy` and build to their own
chunks; KaTeX is fetched the first time a note shows math, see
`components/RichBlocks.jsx`; the service worker precaches every chunk, so
they still work offline). Code splitting was off until Dec 2026 for a
Rolldown init-order bug that blanked the login screen; if a "Cannot
access before initialization" error shows up in a built app, that is the
first suspect;
CodeMirror already virtualizes; prefer CSS
transforms over layout-triggering properties in hot UI (status bar, pane
header, query blocks); keep large lists virtualized/paginated as vaults
grow. Touch-action on drag surfaces (canvas) only narrows, never loosens,
down the tree — see `canvas.css`/`CanvasView.jsx`'s `beginMove`. On
short notes the on-screen keyboard can cover the last lines — see the
bottom-pad fix in `CodeMirrorEditor.css`'s mobile breakpoint; apply the
same pattern to other mobile text-input surfaces if needed.

Long fixed-height lists (file tree, tags) render through
`components/WindowedList.jsx`; the file tree is flattened to its visible
rows first (`ExplorerPanel.jsx`'s `flattenVisibleRows`; row 0 is the
vault/project root itself, a drop target for "move to top level"). Tree
multi-select lives in `ExplorerPanel`; batch moves/deletes must go
through `useVaultSync`'s `moveMany`/`removeMany` (one state update), not
a loop over the single-item functions, which close over stale lists. Lists with
variable-height rows page instead (Sparks rows, search results). The
server gzips responses (`compression` in `server/src/app.js`).

## 5. File structure

```
index.html                          — Vite entry; loads Google Identity script, mounts src/main.jsx
vite.config.js                      — Vite + vite-plugin-pwa; GitHub Pages base path; build-time __APP_VERSION__
public/                             — PWA icons, _nojekyll
scripts/fetch-model.mjs             — pre-build: meaning model + ONNX runtime into public/

src/
  main.jsx, App.jsx                 — root + composition root (auth, pane tree, buffers, modals, handlers — 3.7)

  lib/                              — pure functions + driveApi.js (3.2, 3.3)
    vaultConfig.js, concurrency.js, indexedDb.js, driveApi.js,
    markdownParse.js, markdownRender.jsx, queryEngine.js, linkGraph.js,
    search.js, paneTree.js, zipExport.js, frontmatterSchema.js, offlineRules.js,
    workspace.js, conflict.js, merge3.js, sparkSorts.js,
    sparkStore.js, sparkSearches.js, imageEdit.js, docxImport.js, mathUtils.js, localFs.js,
    imagesToPdf.js, embeddedImages.js, similarity.js, similarityWorker.js,
    statementsEngine.js, statementsEmbeddings.js, embedWorker.js, embedModel.js,
    passages.js, spellcheck.js, phraseText.js

  hooks/
    useAuth.js, useVaultSync.js, useVaultIndex.js, useDriveImageUrl.js,
    useClickOutside.js, useOutsideContent.js, useFrontmatterSchema.js, useAppUpdate.js,
    useOfflineSync.js, useSparks.js, useSparkSimilarity.js, useSparkSorts.js, useSparkSearches.js, useWorkspace.js

  components/                       — generic View pieces: icons.jsx, DropdownMenu.css,
    ActivityBar, StatusBar, PropertiesPanel, InlineMentions, LinkEmbeds,
    RichBlocks (KaTeX math + CDN-loaded Mermaid, used by markdownRender),
    ImageViewer.css, MiniMarkdownEditor, ResizeHandle

  features/
    onboarding/     OnboardingFlow, ProxyFolderBrowser (proxy-mode folder pick)
    sidebar/        ExplorerPanel (file tree, add menu); search/ SearchPanel; tags/ TagsPanel;
                     bookmarks/ BookmarksPanel
    sparks/         sparkStore-backed SparksPanel.jsx, SparkCaptureForm.jsx, SparkQuickCapture.jsx,
                     SparkTriage.jsx, SparkFileMentions.jsx, SparkLookupPanel.jsx, SparkFinder.jsx (3.9)
    tools/          ToolsPanel.jsx — the Import / Export panel (3.10)
    panes/          PaneNode.jsx (recursive split-pane), TabBar.jsx (pin, drag between panes;
                     layout saved per vault in localStorage `store_layout_<folderId>`),
                     ConflictBanner, PopoutWindow + PopoutNotePane (note in its own window)
    rightbar/       RightSidebar.jsx — outline/links/local graph/info for the active file
    editor/         CodeMirrorNoteEditor, EditorContent (3.6), NoteTitleField,
                     inlinePreviewPlugin, wysiwygBlocks, wikilinkCompletion,
                     frontmatterCompletion, slashCommands, cmIndent, TaskCheckboxWidget
    query/          QueryBlock.jsx
    assets/         AssetPane.jsx
    database/       dbState.js (3.4), DbCells.jsx, DbViews.jsx,
                     DbCalendarView/DbChartView/DbTimelineView, dbDateUtils,
                     DbViewPanel, DbModals, DatabaseView
    diagram/        useDiagram.js (JSON doc + undo, pan/zoom/pinch), exportSvg.js,
                     diagram.css — shared by timeline/ and song/. Flowcharts are
                     boards now: a `.flow` file opens in CanvasView and
                     canvasState.js's flowToCanvas converts it on read
    projects/       workspacePaneFiles.js, projectIcons.jsx, HomeView, ProjectForm, ScopeSwitcher,
                     workspace.css (3.11)
    codex/          CodexView: typed notes as a DbTableView or cards (3.11)
    timeline/       timelineState.js (timeline document + layout), TimelineView,
                     TimelinePage: the built-in Timeline, a page in a tab
                     (pseudo-file `__timeline__`, kind `timelinepage`), one
                     document per scope in `.store/workspace.json`'s
                     `timelines` (`handlers.timelinePage`). `.timeline` files
                     still open but can't be created; "Add to Timeline"
                     copies one into the built-in timeline. Search and Chat
                     read `.timeline` files only, not the built-in one.
    song/           songState.js (.song schema: patterns of notes, clips placing a
                     pattern on a lane with repeat/volume/reverb/transpose; note
                     scheduling; .mid export), songAudio.js (Web Audio synths +
                     look-ahead scheduler, no samples, no library), SongEditorView.
                     Voice takes are ordinary audio files uploaded next to the
                     song; lib/pitchDetect.js (hand-rolled YIN, monophonic) turns
                     one into notes
    assetlib/       assetLibraryPaneFile.js (pseudo-file `__assets__`, 3.6),
                     AssetLibraryView — browses non-page files already in the vault
    canvas/         canvasState.js, CanvasToolbar, CanvasFilePickerModal,
                     CanvasNode, CanvasView
    vector/         vectorState.js, vectorTopology.js, vectorGeometry.jsx,
                     VectorToolbar, ColorAlphaPopup, VectorEditorView (3.7)
    graph/          useForceGraph.js (d3-force simulation, Barnes-Hut repulsion,
                     so thousands of nodes stay smooth), graphSettings.js, graphPaneFile.js (3.6),
                     GraphView.jsx
    chat/           chatEngine.js (passages, ranking, prompt, Groq call), chatTools.js (the lookups Chat runs by itself), ChatView.jsx
    compile/        compileVault.js (vault <-> XML for LLM mass-editing), CompilePanel.jsx
    palette/        PaletteModal.jsx
    help/           HelpPages.jsx — keep in sync, section 6
    offline/        OfflineConflictsPanel.jsx
    settings/       SettingsView.jsx, FrontmatterSchemaSettings.jsx
    accent/         accentColor.js, AppearanceSettings.jsx
    theme/          themeMode.js — system/light/dark; sets `data-theme` on <html>, light
                     palette is `:root[data-theme='light']` in styles/theme.css

  styles/           index.css (import order matters), theme.css, layout.css,
                     modal.css, responsive.css

server/                              — Node/Express backend (2)
  src/app.js                         — Express app factory (routes/CORS), shared by both entrypoints below
  src/index.js                       — long-running entrypoint (local dev / any plain Node host)
  api/index.js                       — Vercel serverless entrypoint (no .listen())
  src/config.js, session.js, googleAuth.js, driveClient.js
  src/routes/auth.js, drive.js, chat.js (Groq relay for Chat's limit bars), links.js (does a web address load: Chat's outside links)
  README.md                          — setup/deploy

vercel.json                          — Vercel build+rewrite config for hosting frontend + the Node
                                        backend half together (2)

android/                             — separate Gradle project (3.9)
  README.md
  app/src/main/kotlin/.../MainActivity.kt, SparkCaptureActivity.kt, SparkConfig.kt,
    SparkWidgetProvider.kt, SparkTileService.kt, SparkAccessibilityService.kt,
    SparkPanel.kt, SparkPanelActivity.kt, SparkQueue.kt
  app/src/main/res/                  — widget layout, icon, strings
```

A CSS file next to a component/feature file with the same name is that
piece's styles; some features share one stylesheet instead
(`canvas.css`, `vector.css`, `database.css`, `sidebar.css`).

## 6. Keep the in-app help in sync

`features/help/HelpPages.jsx` (`HELP_SHORTCUTS`, `HELP_MARKDOWN`,
`HELP_FEATURES`) is the in-app reference. Update it in the same piece of
work when a shortcut, markdown syntax, or feature behavior changes.

## 7. Notes

- Prefer extending an existing `lib/` module over duplicating part of it
  (3.4).
- `TODO.md` holds all open work; follow section 9 for how tasks move.
- Token-budget passes (trimming file size for `compile/`'s LLM export,
  not just humans): `components/icons.jsx` is done. Largest remaining,
  if it's ever worth doing: `features/vector/VectorEditorView.jsx`
  (~3090), `App.jsx` (~2300), `features/vector/vectorState.js` (~1140),
  `lib/markdownRender.jsx` (~790), `features/vector/vectorTopology.js`
  (~730).
- Library audit (hand-rolled vs a package), so it isn't redone blind.
  Swapped: graph layout to `d3-force` (O(n log n) repulsion; ~78 to ~14
  ms/tick at 3,000 nodes, +13 kB / +5 kB gzip). Kept hand-rolled on
  purpose: `markdownRender.jsx`/`markdownParse.js` (wikilinks, embeds,
  queries, inline fields are app-specific; markdown-it/remark plus plugins
  would be larger and still need most of this code), `queryEngine.js` (own
  language), `vectorTopology.js`/`vectorGeometry.jsx` (tied to the `.vec`
  planar-graph model), `merge3.js`, `zipExport.js`, `docxImport.js`
  (each ~100-150 lines; a package would cost more bytes than it saves).
  Revisit `zipExport.js` -> `fflate` only if exports need compression.

## 8. Standing audits

Apply on every pass through touched code, making major/minor changes as
needed:

- Remove bugs and logic errors.
- Performance/UI optimizations, for both desktop and mobile.
- Keep the app as lightweight as possible.
- Keep code as concise as possible: remove dead code, avoid repetition.
- Keep documentation concise and up to date, in both `CLAUDE.md` and
  in-script comments.

**Important:** favor reducing token usage in everything above.

## 9. Task workflow (`TODO.md`)

`TODO.md` has exactly four sections, in this order: **Backlog**, **Pending**,
**Active**, **Verify**. It is a live queue, not a changelog: no completed-work
logs, no "moved to ___" stubs, no leftover markers. A task exists in exactly
one section at a time.

- **Backlog:** when the user requests work, add it here. Flesh out the
  wording as needed, but never cut functionality the user specified.
- **Pending:** only when the user asks, move the named/suggested backlog
  tasks here. Order matters: top tasks are done first.
- **Active:** when the user says to start, move the first few Pending tasks
  here and work on them.
- **Verify:** once a task is fully complete and self-checked (build, logic
  review), move it here with numbered steps the user can follow in the app
  to confirm it. Note anything not machine-checked (e.g. uncompiled Android).
- **Done:** when asked, walk the user through the Verify steps. Only when
  the user says a task is verified, delete it from `TODO.md` entirely.

Moves cut the whole entry from one section and paste it into the next,
leaving nothing behind. Durable facts learned along the way (architecture,
constraints, tradeoffs) go into the relevant `CLAUDE.md` section, not
`TODO.md`.
