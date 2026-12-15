# TODO

Workflow: see `CLAUDE.md` section 9. Sections: Backlog → Pending → Active → Verify.
A task lives in exactly one section; verified tasks are deleted.

## Backlog

- **Vector editor: frame-by-frame animation + onion skinning.** The
  `.vec` format/editor (`features/vector/`) currently holds one static
  document. Add a way to define a sequence of frames and play/step
  through them, with onion skinning (previous/next frame(s) shown faint,
  behind the current one, while editing) as the drawing aid while doing
  it. Needs a real design pass before starting, not just a straight
  build — in particular: how a frame relates to the current single-`doc`
  model (each frame a full `parseVectorContent`-shaped snapshot? a diff
  against the previous frame? a new top-level array alongside
  `layers`?), how onion-skinning is rendered (how many frames back/
  forward, opacity falloff, toggle vs. always-on), how this interacts
  with existing layers/groups, and whether frame data changes the `.vec`
  JSON schema in a way that needs a version field for backward
  compatibility with existing saved files.
- **Vector files: embeddable "linked" view with an edit button.** When a
  vector (`.vec`) file is referenced/embedded for *viewing* (as opposed
  to opened directly in the vector editor), show it as a rendered image
  (presumably from `compileVectorSvg`'s SVG output — see `vectorState.js`)
  with an edit button pinned to the bottom-right corner of the image that
  jumps to opening the actual file in the vector editor. Needs scoping:
  where this view lives (a new embed type inside markdown notes,
  alongside however `LinkEmbeds.jsx` handles other embedded file kinds
  today? a reusable component other features could also use?), and
  whether it's live (re-renders if the source file changes) or a
  point-in-time snapshot.
- **MIDI DAW editor for melodies/drum sequences.** Record voice input and
  store the audio file; convert recorded audio to MIDI. Instruments:
  piano, drum, synth (customizable), bass. Sequences are built as blocks
  placed on a timeline and repeated; per-block markers on the timeline
  adjust volume, reverb, etc. for that block. Needs a design pass:
  audio-to-MIDI approach (library vs. hand-rolled pitch detection),
  timeline/block data model, and audio-engine choice (Web Audio API
  scheduling, latency).
- **Image utility app.** View images; on mobile, capture photos of paper
  documents directly in-app. Square-select a region to save as its own
  image file with increased contrast applied (paper-to-PDF-style
  cleanup) — likely extends `ToolsPanel.jsx`'s existing images→PDF
  pipeline (`lib/imagesToPdf.js`) rather than a new one. A drawing-pen
  tool (color from a color picker) to draw/erase on the selection. OCR
  so any text on the page can be copied out. Also wants some kind of
  screenshot extractor — undecided/unscoped, needs the user's decision
  before design starts.
- **Store-scoped chatbot.** Answers questions using only this vault's
  own content (files + sparks), citing which file/spark each answer
  draws from. Needs scoping: retrieval approach (likely reuses/extends
  the Statements embeddings pipeline — `lib/statementsEngine.js`/
  `statementsEmbeddings.js` — rather than building a new one), where it
  runs (client-side like Statements, or a `server/` route), and UI
  placement.
- **General audit: convert hand-rolled logic to libraries where
  reasonable.** Not scoped to one feature — a pass across the codebase
  looking for hand-written implementations of things a well-maintained
  library already does well (parsing, diffing, layout math, etc.),
  the same kind of tradeoff already made deliberately for the Statements
  engine (`lib/statementsEngine.js`'s header: `string-similarity-js`
  over hand-rolled Ratcliff/Obershelp, `@xenova/transformers` over a
  from-scratch embedding model, `nspell`/`dictionary-en` over a
  hand-rolled spellchecker). Needs its own pass to identify candidates
  (e.g. `vectorTopology.js`'s geometry helpers, `markdownParse.js`/
  `markdownRender.jsx`'s hand-rolled parsing, `queryEngine.js`) and weigh
  each one's bundle-size cost against what it'd actually replace, rather
  than converting anything sight-unseen.
- **Compress `server/` responses.** No `compression` middleware in
  `server/src/app.js`; JSON/text typically shrinks 70-80%. Mechanical,
  backend-only, direct mobile-data win.
- **Persist note bodies in IndexedDB.** `useVaultIndex.js`'s RAM-only
  `noteBodyCache` is rebuilt from Drive every page load because only
  metadata/link graph are cached locally (CLAUDE.md 3.1 permits more).
  Persist bodies diffed by `modifiedTime`, as `useVaultSync.js` does for
  the link graph, so only changed notes are refetched.
- **Virtualize the file tree and other large lists.** CLAUDE.md section 4
  asks for it, but `ExplorerPanel.jsx` (and `features/search/`,
  `features/tags/`) render every node as real DOM, so DOM/memory grow with
  vault size, worst on mobile.
- **Trim the critical-path bundle (lowest priority).** The main bundle is
  large (~1.5 MB+ min; jspdf, `@xenova/transformers`) and can't be split
  while `vite.config.js` has code splitting disabled (Rolldown bug).
  Revisit splitting once fixed upstream.
- **Full CLAUDE.md audit.** Read every `lib/`, `hooks/`, `features/*` file
  (not just ones touched by a task) to bring CLAUDE.md fully up to date
  and file anything else found here.
- **Vector editor: free-draw tool + edge tool that creates its own
  vertices.** (1) Add a freehand draw tool to the vector editor. Decision:
  build it as a new tool inside `features/vector/`, not a separate app,
  since it needs the same layers, colors/weight, snapping, undo/redo, and
  `.vec` save/export. Design points to settle: how the freehand stroke is
  stored (sampled points simplified into vertices + edges, e.g. curve
  fitting/smoothing, vs. a new stroke primitive that would change the
  `.vec` schema), a smoothing/simplification-strength setting, and whether
  it snaps its start/end to existing vertices/axes. (2) Let the Edge tool
  draw an edge between two empty spots without pre-existing vertices, the
  way `polyline` already creates vertices as you click: drag or click from
  empty canvas to empty canvas and both endpoint vertices plus the edge
  are created in one undoable step, still snapping to vertices/edges/axes
  when near them.

## Pending

_(none)_

## Active

- **New file kinds: flowchart, whiteboard, asset library.** Flowchart
  (node-and-edge diagrams), whiteboard (pen, highlighter, eraser, text,
  media, image export), and an asset library browsing the store's
  images, video and audio.
- **Whole-app restyle.** Cleaner styling throughout, keeping the current
  greys (no blue), with particular work on the vector editor and graph
  view; mobile layout must stay very good on every screen.

## Verify

- **Sparks categories: rename, reorder, move, nested Word headings, Dedupe.** Checked in a browser against a stub backend with 442 sparks at desktop width: move up/down, rename with a `/`, drag a category onto another, drag a spark onto a category (drag events were scripted, not real mouse drags), the order after a reload, Dedupe. Phone width only looked at. Not checked: importing a Word file with sub-headings end to end, real touch drag, real Drive.
  1. Sparks page → click a category: arrows and a pencil appear. Arrows move it among its neighbours; reload: the order is kept.
  2. Pencil (or double-click), type `machines/robots`: the category nests under `machines` with its sparks and subcategories.
  3. Drag a category onto another: it nests there. Drag a spark by the dotted handle at its left edge onto a category: it moves; with several ticked, all move.
  4. Import a .docx with a Heading 2 under a Heading 1: the preview shows the sub-heading indented and it imports as `heading/sub-heading`.
  5. Add the same spark twice with different capitals (in two categories), All sparks → Dedupe: it asks, then one remains.
- **Sparks capture: similar sparks while typing, Find and edit in the quick sheet, share a screenshot.** Checked in a browser against a stub backend at phone width: similar sparks appear under the text box, Find lists and edits a spark, and the built service worker stores a POSTed picture and redirects to the capture form. Not checked: on a real Android device (accessibility button sheet, the share sheet of an installed app), the shared picture arriving in the form, delete from Find, real Drive.
  1. Sparks page → New spark, type a few words: after a moment up to 5 "Similar sparks you already have" show with their category and score, following the line the caret is on.
  2. On Android, tap the accessibility button (or widget / tile): the sheet has Add and Find. Find → type words → tap a spark → change its text or category → Save; Delete removes it.
  3. Install the site as an app on Android (Chrome → Install app; reinstall if it was installed before this change). Take a screenshot → Share → store: the capture form opens with the picture attached; add a caption and category and save.
- **Compact density (Sparks page and whole app).** Checked in a browser against a stub backend with 441 sparks at desktop and phone widths, dark theme: Sparks rows, All sparks, load-more on scroll, Shift-click range, click-to-expand, Home, Codex, a note, a database. Light theme, the vector/canvas/graph/timeline editors, modals and real touch are unverified.
  1. Sparks page → All sparks: 200 rows load first and more appear on scrolling to the end.
  2. Type in Filter: the list and the count narrow. Tick one row, Shift-click another: the rows between are ticked.
  4. On a phone: category rows, tab bar, icon buttons and menu items are still easy to tap; nothing scrolls sideways.
  5. Walk the rest of the app (file tree, tabs, database table, Codex, Home, modals, menus) in both themes for anything cramped or clipped.
- **Sparks import and triage.** Checked in a browser against a stub backend with a real 23-heading Word file: import (text only), Inbox, mark as, merge, Make note, Send to game. Image import, the topic image board and real Drive are unverified (uploads need Google sign-in).
  1. Sparks page → Import → choose a .docx. Each heading shows as an editable category with its line and image counts. Import: the lines appear under Inbox and under their categories.
  2. With Google sign-in, leave "Import images" on: images land in `Spark images/<category>/` in General, and a category's list shows "N images", which opens the asset library on that folder.
  3. In Inbox, tick sparks: "Mark as" sets a kind badge and removes them from Inbox; Move changes the category; Merge combines them into the first.
  4. Make note creates `Ideas/<text>.md` in General (frontmatter kind/status/topics) plus `Ideas/Ideas index.md` on first use; the spark gets a chip that opens the note.
  5. Send to game → pick a project and Codex kind: a Codex entry appears in that project with the spark text.
  6. Open an old `.store/spark.txt` vault: existing sparks load unchanged and are not in Inbox.
- **Sparks page.**
  1. Open Home: a Sparks card sits next to General and shows the spark count. Click it: Sparks opens as a tab with categories on the left and the picked category's sparks on the right.
  2. The lightning icon in the left bar and "Open Sparks" in the command palette open the same tab; the sidebar no longer has a Sparks panel.
  3. Press New spark, add one, pick its category: it is listed. Delete it.
  4. In a note with linked sparks, click the "N sparks" indicator: the Sparks tab opens filtered to that note.
  5. On a phone-width window the categories stack above the spark list.
  Not machine-checked: the `#/spark-quick-add` deep link from the Android app, the note indicator (step 4), the similarity sorter and screenshots on the page.

- **Restyle, vector tool rail, graph view.**
  1. Open a vector file: tools are in a rail on the left, and the top bar shows Stroke and Canvas. Pick Circle or Text: that tool's settings appear in the bar and go away on another tool. Select a circle with the Select tool: Circle settings appear.
  2. On a phone-width window the vector tools run along the bottom, the top bar scrolls sideways on one line, and Layers/Description slide over the canvas.
  3. Open Graph view: the graph is centered and fills the pane. Zoom with the bottom-left buttons, press Fit. Hover a node: its links brighten, the rest dim. The sliders button opens a floating settings panel (a bottom sheet on a phone).
  4. Switch theme to Light, then System: every screen stays grey with no tinted panels, and menus and modals share the same border, radius and shadow.
  5. Tab through the app with the keyboard: the focused control shows a grey ring.
  6. On a phone: the status bar is one line, and the note title lines up with the note text.
  Not machine-checked: light theme; real touch gestures; database, canvas, sparks and tools screens were only spot-checked.

- **Game projects, configurable Codex, nonlinear Timeline.**
  1. Click the house button in the left ribbon, then "New project": enter a name, pick an icon, save. The sidebar switches to the project with an empty file list, and no project folder appears under General.
  2. Create a note in the project, switch back to General with the switcher at the top of the sidebar: the note is not listed or found by search. In a General note type `[[Project name/Note]]`: the link opens the project note.
  3. Home → edit the project (rename, new icon), then delete it: Undo brings it back.
  4. Click the book button: the Codex opens. "New entry" → Character → a name: a note opens with the character properties and headings, and is listed in the Codex. "Entry kinds": add a kind and a property, then create an entry of it.
  5. Add menu → New timeline. Add events with and without a "When", add a track that branches from an event, set "Happens after" on an undated event: cards line up in order and arrows join them. Reload: it is all still there.
  6. On a phone: the switcher, Home cards, Codex and the timeline inspector fit the screen and inputs don't zoom the page.
  Not machine-checked: nothing here was run in a browser (build and the timeline layout function only); real Drive; the Apps Script proxy.

- **Shell: details sidebar, tabs, undo delete, themes, ZIP and PNG export.**
  1. Click the panel button at the right of a pane header: a sidebar opens with Outline, Links, Graph and Info for the open note. On a phone it slides over from the right and closes by tapping outside.
  2. Open three notes, pin one from its ⋮ menu, run Close all: only the pinned tab stays. Drag a tab onto the right half of the pane: it splits right. Drag it back onto the first pane's tab strip: the split closes.
  3. Reload the page: the same panes, tabs and pin come back.
  4. Delete a note from the explorer: no confirm, a "Deleted … Undo" bar shows; click Undo and the note returns.
  5. Palette button → Light, Dark, System: the whole app switches, staying grey (no blue), and the choice survives a reload.
  6. Tools → Export ZIP: a ZIP downloads containing the store's folders and files.
  7. Open a `.vec` file, click the image button beside the SVG download: a PNG downloads.
  Not machine-checked: anything in a browser (built only; pane-tree moves and the ZIP writer were run in Node), real Google Drive, and the redeployed Apps Script `untrash` action (redeploy `google/appscript.gs` for undo to work in proxy mode).

- **New file types: flowchart, whiteboard, asset library.**
  1. Add menu → New flowchart. Add three shapes, drag them apart, drag the round handle of one onto another: an arrow appears. Double-click a shape and an arrow to label them. Reload: the chart is unchanged.
  2. Add menu → New whiteboard. Draw with pen and highlighter, erase one stroke, add text, add an image from the store, move and resize it. Undo and redo a few steps.
  3. On a phone: draw with one finger, pan and zoom with two; the page itself must not scroll or zoom.
  4. Export both as SVG and PNG; the files open and match what was on screen (the PNG includes the whiteboard image).
  5. Click the grid button in the left ribbon: the asset library lists the store's images and other files. Filter by type, folder and name, open one, and upload a file.
  Not machine-checked: nothing here was run in a browser (build and pure-function checks only).

- **Editor: slash commands, find and replace, KaTeX, Mermaid, daily notes.**
  1. In a note, type `/` at the start of a line: a menu lists blocks. Type `/tab`, press Enter: a table is inserted with the cursor in the first cell.
  2. Press Ctrl/⌘ F: a find bar opens at the top of the note. Search a word, then replace one and replace all. On a phone, run "Find and replace in note" from the command palette instead.
  3. Type `$e^{i\pi}+1=0$` and a `$$ ... $$` block, switch to reading view: both render as math.
  4. Type `/mermaid`, switch to reading view: a flowchart is drawn (needs network the first time).
  5. Press Alt D: `Daily Notes/<today>` is created and opened; pressing it again reopens the same note.
  Not machine-checked: real Google Drive (built and reviewed only).

- **Android quick-add sheet: widget, Quick Settings tile, accessibility button.**
  1. Install the latest APK from the Releases page (uninstall the old one this one time: it's the first build with the fixed signing key; later builds update in place). Open the Store Sparks icon once.
  2. Long-press home screen → Widgets → Store Sparks and add the "Add a spark…" bar; add the "Add spark" Quick Settings tile; turn on Settings → Accessibility → Store Sparks and its button.
  3. From inside another app, tap each of the three. Each should slide a sheet up over that app with the add-spark form (signed in, your categories autocomplete).
  4. Add a text spark and a screenshot spark, tap Done (sheet closes back to the app you were in), and confirm both appear on the laptop.
  5. Open the sheet again and tap Open app: the full PWA opens.
  Note: Android build is only compiled by CI (no SDK where it was written); sheet behavior (partial Custom Tab, closing via `storesparks://`) is untested on a device. Opening the sheet runs the app's normal vault sync, so the form's Add button waits for sparks to load.
- **Sparks: on-demand similarity sort, place, similar search (background, with progress).**
  1. Sparks page → any category: a long spark wraps fully, with no "…" and nothing to click to expand.
  2. Press Sort: a progress bar appears under the header (model load, reading, sorting) and the page stays usable; afterwards a "Sorted by similarity" block holds the sparks with related ones adjacent. Reload: the order is kept.
  3. Add a spark to that category: it sits above the sorted block and a "Place 1" button appears; press it and the spark moves next to its closest match.
  4. Tick several sparks and press Sort: only those are reordered.
  5. Type a phrase in the filter box and press Enter: the list is ranked by similarity with a score per row; edit the phrase and it returns to a normal text filter.
  6. Start a sort on All sparks and press the X on the progress bar: it stops and nothing changes. Start it again and close the Sparks tab: reopening shows it finished.
  7. Check kinds, Inbox state, linked notes and screenshots are unchanged on sorted sparks. A category that used the old sorter still shows as sorted.
  Note: machine-checked steps 1, 2 (without reload), a Place of 363 and step 5 against a stub backend with 441 sparks. First use needs network once for the MiniLM model.
- **Sparks: spelling, duplicate report on capture, multi-phrase lookup.**
  1. New spark → type a line with a misspelling → Spelling: a chip per misspelt word; clicking one fixes the text.
  2. Add several lines where one already exists (different capitals/punctuation) and one repeats within the batch: the form reports them as skipped or replaced and only the new ones are added. Same from the Android quick-add sheet.
  3. Lookup on the list toolbar → two phrases, Results per phrase 3 → Look up: three sparks under each phrase, with scores; the progress bar shows while it runs.
  4. Sort a list, reload, add and Place a spark, delete one, mark some as Idea, reload again: the sorted block keeps its order throughout.
  Note: machine-checked 1 to 4 (not the Android sheet) against a stub backend with 441 sparks. Spell check needs network once for the dictionary.
- **Tools: local-disk reader (`reader.py` port).**
  1. Open Tools and pick a folder on your drive (File System Access API: Chromium browsers only).
  2. It produces the XML export like Compile does, and applying edited XML writes back to that folder.
  3. Confirm `/temp/processing` no longer exists in the repo.
- **GitHub Pages deploy.**
  1. Push to the deploy branch and confirm the Actions workflow succeeds.
  2. Open the Pages URL: the app loads with correct asset paths and installs as a PWA.
  3. Sign in through the Apps Script proxy option (Pages can't run the Node backend).
