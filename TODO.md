# TODO

Workflow: see `CLAUDE.md` section 9. Sections: Backlog → Pending → Active → Verify.
A task lives in exactly one section; verified tasks are deleted.

## Backlog

- **Repeat storage and performance audits.** Audit Drive/local storage and
  light/bulk-use speed again after the current optimizations have been used;
  fix what it finds, then add the next repeat of this audit so the task keeps
  recurring each time it is done.

- **Open several scopes at once.** You should still be able to open
  things from General, Drafts and game projects at the same time (e.g.
  notes from different scopes side by side in panes) — guard this as
  workspace/scope UI evolves.


## Pending

_(none)_

## Active

_(none)_

## Verify

- **Local-first startup and optional cloud storage.** (172 Node tests
  passed; production build passed. In Chrome on the production build, the app
  opened straight into the local store with no sign-in, a note edit survived
  reload, a spark survived reload, and Settings → Store → Drives showed the
  local, Google OAuth and Apps Script choices. Real Google OAuth and a real
  Apps Script deployment were not tried.)
  1. Open the site in a browser with no Google sign-in: the app opens into
     Local store rather than a sign-in page.
  2. Make and edit a note and a spark, reload, and confirm both are still there.
  3. Settings → Store → Drives: connect with Google, choose a Drive folder,
     and confirm cloud files load; use Local storage and confirm the local
     vault is still there.
  4. Connect an Apps Script deployment from the same page, choose its Drive
     folder, and confirm files load. With Google OAuth, add a second account
     under Additional drives.


- **Multi-drive support.** (Node tests with stubbed Google calls and the web
  build passed. Not tried against real Google accounts, so sharing, file
  ownership and "Move existing" are unconfirmed.)
  1. Settings → Store → Drives → Add a Google Drive and pick a second account
     (add it as a test user if the OAuth app is in testing).
  2. Give Sparks that drive, save an image spark, and check in Drive that the
     picture is owned by the second account and still shows in the app.
  3. Delete that spark; then try Move existing on a small folder and reload.

- **Apps Script mode with every feature.** (165 Node tests passed,
  including mocked Apps Script proxy/phone routes; production web build
  passed; Android `assembleDebug` passed. Not tried against a real
  Apps Script deployment, Google Drive or Android device.)
  1. Redeploy the current `google/appscript.gs` as a new Web App version,
     sign in through the Apps Script proxy and create or open a database,
     board, drawing, song, chat and project. Edit and save each, reload,
     and confirm it reopens correctly.
  2. Upload an image, audio file, video and another file in the file tree
     or Sparks; move files and folders; reload and confirm everything is
     in place and media plays.
  3. Link the Android companion, save a spark with media, use shared tasks
     and a special note, then sign out of proxy mode and confirm the phone
     link stops working.

- **Shared checkbox tasks and special notes.** One checkbox task list shared
  between the PWA Home page and the Sparks Android app: add with one optional
  tag, check off (greyed and crossed out), and delete. Bookmarked notes and
  notes covered by offline rules are special: they appear on PWA Home and in
  the Android app, where they can be opened, created, edited, renamed and
  deleted without opening the PWA. Otherwise they remain ordinary notes.
  (153 Node tests passed, including phone-route Drive stubs; production web
  build passed; Android debug APK built. A seeded React demo in Chrome showed
  adding/checking/striking tasks and the special-note rows. Not checked
  against real Google Drive or on an Android emulator/device.)
  1. Sign in on two devices or browsers: add, tag, check and delete tasks on
     Home; the same list appears and updates on the other device and in the
     Android launcher.
  2. Bookmark a note and mark another available offline: both appear under
     Home → Special notes and in the Android launcher. Open one in the PWA:
     it opens as its normal note tab in the directory.
  3. Create a special note in each place, then open it in Android, edit its
     body, rename it, leave and return; the changes appear in the PWA.
  4. Delete a special note in each place and confirm it disappears from both.
     The daily-notes command/shortcut is gone.

- **Storage, speed and category workflow.** (143 Node tests passed;
  production build passed; seeded browser demo rendered the category search,
  category delete controls and Word import tree. Android unit compile could
  not start because Maven Central rate-limited its Gradle dependencies with
  HTTP 429; not tried against real Google Drive.)
  1. Sparks: search the category list; activate a category and delete it.
  2. Import a Word document: its tree shows new text/image counts beside
     existing store categories; rename, drag, turn off and delete categories,
     then Import. The panel closes and progress finishes beside the list.
  3. Capture several large files and keep using the spark list while they
     upload. Drop several batches of files in the sidebar: later batches queue
     instead of being ignored.
  4. On Android, queue sparks with media offline, then reconnect: they send;
     leftover pending media is cleaned after a day.

- **Saved searches.** (Node tests cover membership, signatures, ordering and
  category renames; production build passed; seeded browser demo rendered the
  saved results. Not tried against real Google Drive or on a phone.)
  1. Sparks → New search: name it, write a phrase, tick kinds and categories,
     and save. It appears in the category list.
  2. Open it: matching sparks are ranked with their scores.
  3. Add or edit a spark in one of those categories on a computer: the search
     updates in the background.
  4. Reload on a phone and open it: the saved ranking appears without the
     phone loading a model.

- **Image utility app.** (Node tests cover crop/cleanup/erase/name logic;
  production build passed; local generated-image demo clicked through crop,
  drawing, text and OCR. Store images and camera need a signed-in real
  device. Android `assembleDebug` passed; its unit-test dependency
  download was rate-limited by Maven Central.)
  1. Open the picture icon in the left bar (or command palette → Open image
     utility).
  2. Open an image from Store, This device, Screenshot or Camera.
  3. Drag a rectangle, try Paper cleanup, draw, erase the drawing, and add
     text. Download or Save selection as spark; the spark keeps the caption
     and category.
  4. Copy text (OCR) on a document image: the text appears and can be copied.
  5. On Android, open Store Sparks → Open image utility. A companion
     screenshot can be saved as an image spark first, then picked under Store.

- **No background model loading on phones.** (Build and tests only; not run
  on a phone.) Small edits (under 25 new passages) are still not shared, and
  similar-while-typing still loads the text model.
  1. On the phone, reload twice, then open the app: no model error appears.
  2. Add a picture spark on the phone with a saved sort over its category:
     the sort does not run on the phone.
  3. Open the app on a computer, let the sort finish, reload the phone: the
     new spark is placed.
  4. Search pictures by description on the phone: it still works as before.

- **Stand-in server while Vercel is paused.** (The server was started locally
  with the README's commands. The Android change is compiled by CI only, never
  run; nothing was tried against Render.)
  1. Set up the stand-in as in `server/README.md`, change the
     `VITE_BACKEND_URL` secret to its address and run the deploy workflow.
  2. On the GitHub Pages site, sign in and open a note.
  3. Install the new APK over the old one (never uninstall: queued sparks are
     kept in the app). Save a spark from the panel and see it arrive.
  4. Tap Open app and More: both open the GitHub Pages copy.
  5. Once Vercel is back, both open the Vercel site again.

- **Image search by description.** (Branch `claude/image-search`. The fault
  was not reproduced; this removes the two likely causes.)
  1. Sparks → Images, type a description, press Similar: the pictures rank
     by it, with no error. Try on the laptop and the phone.

- **Spark sorts.** (Logic tested in Node; screens and Chat command clicked through in
  Chromium with a fake Drive and a stand-in model. Not run against real
  Drive or models, or with picture/audio/video sparks.)
  1. Sparks → New sort: name it, tick a category and Text, save. It orders
     itself and rows show ↑/↓ likeness.
  2. Add a spark to that category: it slots into the sort on its own.
  3. Tick Images too: the Images tab of the sort is ordered separately.
  4. Rename the category: the sort still holds its sparks.
  5. In Chat, ask what is in the sort; ask it to make another, Apply, Undo.

- **Search speed synced across devices.** (Checked in Chromium with two
  profiles, a fake Drive and stand-in models: the second read no pictures.
  Not run against real Drive or models.)
  1. On one device, open a sort or run Similar on picture, audio or video
     sparks. `.store` in Drive gains `media-vectors-*.json`.
  2. On a second device, do the same: it says nothing about looking at or
     listening to those files again.
  3. Reload, then search by Meaning for something on a board or database:
     results appear without a long "Reading" step.

- **Ramps on music segments.**
  1. Music segments: under a segment's grid, pick a Segment ramps preset
     (Fade out), Save changes, Play: it fades.
  2. Place it in a song: the block shows the curve, "From the segment."
  3. Change the curve on that block, then place the segment again: only the
     first block differs. Reset returns it; Flat here removes the ramp.

- **Upload percentage in the Sparks app.** Not compiled or run here (no
  Android tools); only the GitHub build checks that it compiles.
  1. Install the new app. Attach a large video and Save.
  2. The launcher screen shows "Uploading files: N%" and the bar climbs
     during that one file; the panel's top line shows the same.
  3. Save a text-only spark: the panel still says "Saved".

- **Word import: picture captions.** Run on a generated .docx in Chromium;
  not run on your document, saved by real Word, or uploaded to Drive.
  1. In Word, put two pictures on one line, each followed by its caption, and
     other text on the next line, under a Heading 2 inside a Heading 1.
  2. Sparks → Import: the category reads "heading1/heading2" and counts 1 line,
     2 images. Import.
  3. Images view: two image sparks with their captions. Text view: the other line.

- **Phone ran out of memory loading a model.** (Branch `claude/phone-memory`.
  Build and tests only; not run on a phone. The cause is inferred from the
  error, "failed to allocate a buffer".)
  1. On the phone, reload the site, then sort some pictures: it reads them
     with no "Can't create a session" error.
  2. Search by Meaning still gives results.

- **Graphics chip (WebGPU) for the models.** (Branch `claude/webgpu`.
  Build and tests; tiny stand-in text and picture models load and run
  on the CPU path in Chromium, including fallback from a failed graphics
  chip. No real model and no real graphics chip has run it.)
  1. In Chrome on a computer, sort some pictures not read before. DevTools
     Network shows `*_fp16.onnx` downloads and reading is faster.
  2. Search by Meaning, and Similar on audio and video sparks, give sensible
     results (compare with the live site).
  3. On a phone or browser without WebGPU, everything still works.
  4. Dedupe on pictures still finds copies, including ones first read on a
     device without WebGPU.

- **Faster picture, sound and video reading.** (Build, tests and a stand-in
  model; not timed, not run with real models.)
  1. Add several pictures as sparks, wait a moment, then sort or run Similar:
     there is little or no "Looking at pictures".
  2. Sort many not-yet-read files on a computer: the count climbs faster
     than one at a time.
  3. Turn off the network mid-sort, then on: missed files are placed later,
     not left in odd spots.

- **Custom-only accent.** (Settings page checked in Chromium, dark theme.)
  1. Settings → Appearance has one color picker; warnings, highlights and
     music lanes follow the accent in both themes.

- **Copy email.** (Checked in Chromium.)
  1. Chat → Claude usage: the icon beside an email copies it.

- **Upload progress bar when adding sparks.** (Not checked in a browser.)
  1. On the site, add a spark with several files: the count and bar advance
     as each file uploads, then "Saving sparks…", then both disappear.

- **Full-width spark form, attachment counts.** (Not checked in a browser;
  Android not compiled locally.)
  1. On a computer, open Sparks → New spark: the form spans the page.
  2. Attach 1 file, then 12: the count shows; only 10 are previewed, with
     "2 more not shown".
  3. Repeat step 2 in the updated Android app.

- **Sparks page scrolls as a whole.** (Not checked in a browser.)
  1. Open Sparks, press New spark in a short window: the page scrolls and
     nothing is cut off.
  2. Scroll a long list on a computer: categories and the list toolbar stay
     in view.
  3. Repeat on a phone-width screen.

- **Spark screenshots by square selection.** Checked in Chromium with the
  demo's generated screen in place of the browser picker: the stream is frozen,
  dragging a rectangle crops that part, and the resulting image spark file has
  the selection's dimensions. On Android, checked in an API 34 emulator with
  the debug APK: Screenshot freezes the app underneath without the panel,
  dragging crops that part into the attachment, keyboard arrows and Enter
  make a crop, Cancel or Back adds nothing, and the panel reopens with the
  crop. Not machine-checked: the browser's real screen picker, a real
  second monitor, a real Android phone, or Android versions besides 34.
  1. On a computer, open Sparks → New spark → Screenshot and pick a screen,
     window or tab in the browser's prompt.
  2. When the frozen picture appears, drag a rectangle around only the part to
     keep. The picture outside the drag stays dimmed; Escape or Cancel leaves
     without attaching anything.
  3. Release the drag: only that rectangle is attached as the screenshot image,
     not the whole screen.
  4. In the Android app, open the panel and tap Screenshot. Drag one part of
     the frozen app underneath: only that crop is attached. Repeat and use
     Cancel: nothing is attached.

- **Sparks: ungrouped bulk media, splitting and combining; Android queue details.** Machine-checked with unit tests for grouped/ungrouped capture, splitting and combining; production frontend build; Android debug APK build; a browser component demo; and an API 34 emulator check of the queue details, failure state and Show more control. Not run on a real phone, and real Drive upload is unchecked.
  1. Sparks → New spark → attach several images, audio clips or videos: "Save each file as its own spark" appears. Leave it off for one grouped spark; tick it for one spark per file.
  2. Edit a grouped media spark: "Split into one spark per file when saving" separates the files, keeping caption, category, links and tags on each.
  3. Tick several grouped media sparks and press Split media: every one is split at once. Tick several media sparks and press Merge: their files combine into the first spark.
  4. Android floating panel: attach several files; the same "Save each file as its own spark" checkbox controls whether they group.
  5. Android launcher screen: queued sparks list caption/category/time/attachment counts and waiting, sending or failed-to-send state; sending shows a progress bar, and a failure keeps the reason beside a retry button.

- **Song editor: more like Online Sequencer.** Checked in Chromium with a
  local song fixture; not checked with real Drive, at phone width, or in
  Safari or Firefox.
  1. Open a song with a pitched pattern. In Select mode, drag a box around
     notes, Shift-click to adjust the selection, then drag its notes as a
     group. Use Ctrl/Cmd+arrows to nudge and Shift to move by a bar or octave.
     Undo a drag once to restore all its notes.
  2. Cut or copy a phrase, click a step on the pattern ruler, and paste into
     this or another pitched pattern. Duplicate notes should repeat the
     phrase immediately after itself if it fits.
  3. Drag a selected note's right edge to resize. Open Velocity and change
     the selected notes' percentage. Select notes with gaps and click Legato
     to extend them to the next selected onset.
  4. Pick a scale and root, then zoom and reset the roll. Click the two rulers
     and check that Play song and Play pattern start at their own cursors.
     Switch back to Draw to add and erase notes as before.

- **Reusable music segments and clip automation.**
  1. Open Music segments, create and audition a phrase, add custom tags, and try Sound and Similar to selected sorting.
  2. Open a song, select that segment and place it on two tracks. Add a volume Swell to one clip and a Speed ramp to the other; play and reopen the song to compare them.

- **Vector editor: 3D mode.** Drawing planes and 2D perspective guides.
  1. Open a .vec, choose 3D planes, add XY and XZ planes. Press Edit plane,
     use several tools (edges, a circle, a fill, text), Back to 3D: the art
     sits on the plane. Old strokes still show and are editable.
     Change a plane's position or rotation, then orbit, pan and zoom to
     check that the artwork stays attached.
  2. Back in 2D, turn on Perspective guides, try each point count, and
     use Select to drag the horizon and vanishing points. Change opacity
     and density, then draw an Edge near a vanishing line with Snap
     strokes on and off.
  3. Reopen the file and verify both features retain their settings and
     artwork. Export a 2D frame to check that guides do not appear in it.

- **Chat: Claude usage tracker.** Checked in Chrome with the Chat view mounted without OAuth, at desktop and 390px widths. No live Claude account or browser alert delivery was checked.
  1. Open Chat → Claude usage. Add an email and plan, edit its notes, and select Start session. It stays Available and shows the five-hour window.
  2. Select Hit limit, paste `5-hour limit reached - resets 3:00 PM`, and read the reset from the notice. Confirm or correct the local time before saving. Record a weekly limit on another account and check that the soonest available is first.
  3. Reload to confirm the rows and notes remain. Export a backup, delete an account, and import the backup to restore it.

- **Chat edits anything the user can edit.** Checked in desktop Chrome
  with stand-in Drive and model: proposed and applied vector, song and
  spark edits, and opened the drawing and song side by side. Not checked:
  a real model, real Google Drive or phone width.
  1. Ask Chat to create a vector drawing with a coloured shape and text;
     preview and apply the proposal, then open the drawing.
  2. Ask Chat to create a song with a tempo, pattern and clip; apply it
     and check the arrangement and notes in the song editor.
  3. Ask Chat to change a spark's text, category, tags, linked notes and
     pictures; check the preview, Apply, then Undo and check the originals.
- **Chat: the rest of what a person can do.** Checked in desktop Chrome
  with stand-in Drive and model: applied database, board, timeline and
  category changes, moved a note, and looked it up in Drafts. Not checked:
  a real model, real Google Drive or phone width.
  1. Ask Chat to add a database view and fill an attachment cell, then
     move, resize and colour a board card and add a link card. Apply and
     open both files to check the changes.
  2. Ask Chat to delete a timeline track and reorder spark categories.
     Apply, check both changes, then Undo.
  3. From General, ask Chat to look up Drafts and move a note there.
     Check that Chat can read it in Drafts, then Undo the move.

- **Columns side by side while editing.** Checked in Chrome using the note editor with a sample note: three columns shared one row, their syntax stayed dim, and typing in the middle column updated only that column's Markdown. Undo and editing an empty first column also worked. Not checked: real Drive, phone width, Safari, or Firefox.
  1. In a note's editing view, add a `:::columns-3` block with two `:::column` separators and a closing `:::` line. On a wide screen, the three columns sit side by side and all delimiters stay visible and dimmed.
  2. Edit a line in the middle column and undo it. The other columns stay unchanged. Press Escape to work in source order; move the caret outside the block to return to the side-by-side view.
  3. Switch to reading view and check that the note still renders the same columns, with only the Markdown edits you kept.

- **Song editor: MIDI import.** Run in Chromium on the local app with stand-in auth and Drive: a `.mid` with four instruments imported at 128 BPM with four editable blocks; notes appeared in the piano and drum grids, the existing audio take stayed, and Undo restored the previous arrangement. Not run: a real vault or phone width.
  1. Open a song (or use sidebar + → New song), click Import MIDI, and choose a `.mid` file.
  2. Check the BPM and blocks on the timeline. Select an imported pattern to see its notes; select the drums pattern, if present, to see its hits.
  3. Click Undo or press Ctrl+Z. The previous BPM and arrangement return, and any existing audio takes stay attached.

- **Song editor: your own instruments.** Not checked against real Drive.
  1. In a song, choose Upload instrument and pick a short audio sample.
     Set Sample pitch to the original note, then draw notes in the new
     pattern and play it.
  2. Place the pattern on the timeline and play the song. Use the + button
     beside the instrument to make another pattern with the same sample.
  3. Reopen the song and play it again. Export MIDI: the custom notes are
     present as piano, without the sample audio.

- **Chat reads images, songs and audio.** Checked in Chrome with local
  fixtures and a scripted model that verified the images, WAV excerpts and
  scores it received. Not checked: a live model, real Drive or phone width.
  1. With an image-capable Chat model, ask what is in an ordinary image
     and a `.vec` drawing referenced with @, and in a picture from an image spark.
  2. Ask about the tempo and notes in a `.song` and a MIDI file. These are
     read as scores without playing them.
  3. With an audio-capable Chat model, ask about an audio file and an audio
     spark. Ask for a clip starting later and check the lookup under How
     this was answered.

- **Sparks app: add tags to new captures.** Checked the panel and offline
  queue on an Android 14 emulator, and the server's inbox format with a
  stubbed Drive. Not checked: phone-to-server sync or real Google Drive.
  1. Open the Android panel, type a spark, add two comma-separated tags,
     remove one chip, and tap Save + new.
  2. Focus the tags field and reuse the remaining tag from the suggestions.
  3. Once the phone syncs, open the site's Sparks Inbox and check that the
     saved spark shows only the tag you kept.

- **Chat changes timelines.** Run in Chrome on the local app with a stand-in backend and a scripted stand-in model: events and a branching track added to General's built-in timeline (an event on a track that does not exist refused, the rest applied), an event changed, one deleted, a track renamed, a loop refused, Undo; and a new `.timeline` file with two events. Not run: a real model, your real store, a game's timeline, phone width.
  1. Chat: "add three events about <something> to the timeline, in order". The proposal lists Add event lines on Timeline.builtin; Apply, then open Timeline: the events are there, one after another. Undo removes them.
  2. Ask it to add a track branching off one of the events and put an event on it; then to move an event's date.
  3. Ask it to make a new `.timeline` file with two events: the file appears in the tree and opens with them.
- **Chat changes boards and flowcharts.** Run in Chrome on the local app with a stand-in backend and a scripted stand-in model: one proposal that made a new board, added four shaped cards with arrows and labels, added a return arrow and named a card that does not exist (refused, the rest applied); a second that changed a card, deleted a card and relabelled an arrow, shown at once on the open board; Undo put it back. Not run: a real model, your real store, an existing `.flow` file, a board with file or link cards, phone width.
  1. Chat: "draw a flowchart of <a simple loop> in a new board". The proposal lists Create, Add card and Arrow lines; Apply, then open the board: the cards sit side by side without overlapping, joined by labelled arrows. Undo removes the file.
  2. With a board of your own referenced with @, ask it to reword one card and delete another: only those change, and nothing else moves.
  3. On the open board, press its own Undo after a Chat change: the change is taken back.
- **Chat changes databases.** Run in Chrome on the local app with a stand-in backend and a scripted stand-in model: one proposal that added a select column with options, renamed a column, changed a row, added a row, named a row that does not exist (refused, the rest applied) and made a new database with a column and a row; the open database showed the changes at once; Undo put the first back and removed the second. Not run: a real model, your real store, a database whose rows are notes, date, number and multi-select cells in the browser, phone width.
  1. Chat: "add a row for <something> to @[[a database]]". The proposal lists Add row with its cells; Apply, then open the database: the row is there. Undo removes it.
  2. Ask it to add a select column with two options and set it on one row: the column, its options and the cell appear.
  3. Ask it to make a new database of three tasks: the file appears in the tree with its columns and rows.
- **Video sparks in the Sparks app.** Run in an Android 14 emulator against a stand-in server: Record screen gave a 1:46 video with sound that uploaded as one video spark, and File attached a picked video. Not run: Video (the emulator's camera app crashes when asked for a video), sharing a video from another app, the 200 MB stop, a real phone, your real server and Drive.
  1. Install the new app. Bubble → Record screen → Start now → use the phone → bubble → Stop: a Video chip is attached. Save: on the site it is under Sparks → Video and plays with sound.
  2. Video: record with the camera, confirm: a Video chip is attached.
  3. File: pick a video. Share a video from the gallery to Store Sparks: the panel opens with it attached.
- **Video sparks on the site.** Run in Chrome on the local app with stand-ins for the upload, the browser's screen picker and the camera: Record screen and Record camera each gave a clip, both saved as one video spark and played from the Video view; the pencil listed both. Not run: the browser's real picker and a real camera, picking a video file, a phone, sharing a video to the installed site, the 200 MB stop, your real store.
  1. Sparks → New spark → Record screen: pick a window, wait, Stop: the video is attached and plays. Record camera does the same from the webcam.
  2. Video: pick a video file. Add: it is under the Video view, with Play; the pencil adds and removes videos.
  3. On a phone, Record camera opens the camera in video mode.
  4. Reinstall the site on Android and share a video to store: the form opens with it attached.
- **Site: Screenshot, Photo, Record what's playing; shared audio and text.** Run in Chrome on the local app with a stand-in for the browser's screen picker: Screenshot attaches a picture, Record what's playing gives a 3-second clip that plays. The installed site's share was run in two halves (a posted form is parked and the form opens; parked text is typed in). Not run: the browser's real picker, Photo, a real share from Android, saving to the real store.
  1. On a computer, Sparks → New spark → Screenshot: the browser asks what to share; pick a window. A picture of it is attached.
  2. Record what's playing: pick a tab that is playing sound and tick "Also share tab audio", then Stop: the clip plays. Picking a window with no sound says there is nothing to record.
  3. On a phone, Photo opens the camera; the photo is attached.
  4. Reinstall the site on Android, then share text and an audio file to store from another app: the form opens with it typed in or attached.
- **Sparks app: share to it.** Run in an Android 14 emulator: a picture shared from the Files app, and text sent to it (with the panel closed and open). Not run: a real phone, sharing audio, several pictures at once, selected text from a real app.
  1. In any app, Share a picture → Store Sparks ("New spark"): the panel opens with it attached. Pick a category, Save.
  2. Select text in a browser → Share → Store Sparks: the panel opens with the text typed in, after anything that was already there.
  3. Share an audio file, and several pictures at once: all attached.
- **Sparks app: pictures and clips from the panel.** Run in an Android 14 emulator against a stand-in server: Screenshot, Photo (emulator camera), File (one picture), Record (microphone), Phone sound (the system's prompt, then a clip of silence), Save with all of them attached. Not run: a real phone, the real server and Drive, a phone with no connection.
  1. Deploy the server, install the new `store-sparks.apk`, then turn Store Sparks off and on in Settings → Accessibility (Screenshot needs the new permission).
  2. Tap the bubble → Screenshot: the panel comes back with a picture of the app underneath, without the panel or bubble in it.
  3. Photo: the camera opens; take one, accept: it is attached. File: pick two pictures and a clip: all attached.
  4. Record → allow the microphone → talk → Stop (in the panel or the notification): a clip is attached and plays on the site.
  5. Start a video or game with sound → bubble → Phone sound → Start now → go back to it → bubble → Stop. On the site the clip has the app's sound, not the room's. Try an app that blocks recording (most music and video streaming apps): the clip is silent.
  6. Type a caption, Save. On the site: one image spark and one audio spark with that caption, in the Inbox, under the category.
  7. Airplane mode: attach a picture, Save, close the panel. Back online: it arrives.
- **Sparks app: the capture panel can be dragged.** The APK builds; run in an Android emulator (see the PR for what was tried). Not run: a real phone.
  1. Install the new `store-sparks.apk`. Tap the bubble: the panel opens.
  2. Drag the panel by its top bar (the line with the status text, left of More): it follows your finger and stays on the screen.
  3. Close it and open it again, also from the widget or the tile: it opens where you left it.

- **Image and audio sparks: Similar, Sort, Place and Dedupe.** Run in Chrome on the local app with a stand-in backend (6 pictures, 5 generated clips): Sort and Similar in both views, Dedupe of a half-size copy of a picture. Not run: Place, Chat's `media` lookup, a recorded clip, a clip over 10 seconds, your real store, phone width (the models are large for a phone).
  1. Sparks, a category with several image sparks, Images view: Sort. Pictures that look alike end up next to each other. The first time waits for the picture model.
  2. Type "a dog" (or what one picture shows) in the filter box and press Similar: the best fits come first.
  3. Add a picture a second time, or a resized copy: Dedupe offers to remove 1.
  4. Audio view: Sort, then Similar with a word for a sound ("drums").
  5. Add new pictures to a sorted list: Place N puts them among the others.

- **Video sparks: Similar, Sort, Place and Dedupe.** Run in Chrome on the local app with a stand-in backend (six generated WebM clips and the real picture model): Sort grouped the cat videos, Similar ranked the wave video first, Place put a beach video next to the waves, and Dedupe offered to remove one half-size re-encoded copy. Not run: Chat's `media` lookup, camera or screen recordings, longer clips, the real store on Drive, phone width.
  1. Sparks, a category with several video sparks, Video view: Sort. Videos that look alike end up next to each other. The first time waits for the picture model.
  2. Type a description of what one clip shows (not its caption) in the filter box and press Similar: the best fits come first.
  3. Clear the filter and add a video spark to the sorted list. Place 1 puts the new spark near videos that look like it without moving the others relative to one another.
  4. Add a resized or re-encoded copy of a video. Dedupe offers to remove 1; confirm and check that one spark remains for the pair.

- **Chat: outside links checked before Apply.** Run in Chrome on the local app with a stand-in backend, a scripted stand-in model and a stand-in for the check's reply: three links proposed, one reported missing and taken out of the changes, one "could not be checked", one "Loads", then Apply. The server's check itself was run by hand against real sites (Wikipedia, MDN, GitHub, a missing page, a made-up site, localhost and private addresses refused). Not run: the two together signed in with Google, a real model, phone width.
  1. Signed in with Google, in Chat ask: "add outside links for unfamiliar terms in @[[a note]]".
  2. Under the proposed changes, Outside links lists each address with Loads, No such page: link removed, or Could not be checked.
  3. A removed link's words stay in the change as plain text. Apply, and open a link from the note.

- **Chat: Send for each note.** Run in Chrome on the local app with a stand-in backend and a scripted stand-in model: three notes named with @, one rate-limit reply waited out, two property changes collected, Apply. Not run: a folder reference, Stop part-way, more than 20 notes, a real model and its real limits, phone width.
  1. Chat, arrow beside Send → Send for each note.
  2. Type an instruction and name a folder: "add category: Info to the properties if this is an info note @[[Folder/]]".
  3. The steps count through the notes; the answer has a line per note and one list of changes. Apply, then Undo.
- **Chat: saved instructions and one send button.** Run in Chrome on the local app with a stand-in backend and a stand-in model: Send, picking a saved prompt in Chat. Not run: making, renaming and deleting a prompt in Settings, a real model's lookups, phone width.
  1. Settings → Chat model → Instructions to the model → New from this, name it, change the text.
  2. Chat: the list left of Send shows Default and your prompt; pick yours, ask, and the answer follows it.
  3. Arrow beside Send → Copy for Claude: the button now copies; paste the prompt into Claude, paste the reply back.
- **Chat works in steps and can do more.** Run in Chrome on the local app with a stand-in backend and a scripted stand-in model: two rounds of lookups (files, unmade, properties, read, spelling, links, meaning, sparks), a proposal with a new folder, a note in it, two properties, a rename and a dictionary word, Apply and Undo; the pause after 10 rounds and Continue; a hand-off; a pasted reply asking for a lookup, then one with a rename. Not run: a real model, move, spark edit and delete, removing a property, a real store on Drive, phone width.
  1. Chat, Send: ask something that needs the whole store, for example "which links point to notes that don't exist, and which look like typos of each other?". "How this was answered" lists the lookups it ran.
  2. Ask for a change beyond text: "rename X to Y", "move X into folder Z", "set category to Info on the notes in Folder". The card lists each; Apply, then Undo puts them back.
  3. Arrow → Send, hand off if needed, with instructions saying "always look things up, then hand off": the hand-off is copied; paste it into Claude and paste the reply back.
  4. If Claude's reply asks for lookups, Use reply copies their results; paste them into Claude and paste its next reply.
- **Spelling tab in the Details sidebar.** Run in Chrome on the local app with a stand-in backend (7 notes, 1 database): the check with no file open, a suggestion applied to two notes (the database left alone, with a message), a word added to the dictionary, and the check of one open note. Not run: boards and flowcharts, the dictionary applied to the sparks' Spelling, a real store on Drive, a large store, phone width.
  1. Close every tab, open the Details sidebar, pick Spelling, press Check spelling: misspelt words are listed with a count; click a word to see its files.
  2. Press a suggestion: the word is replaced in the notes it is in. A database, board or flowchart is not changed; open it to fix the word there.
  3. Press + on a name the dictionary doesn't know: it leaves the list and stays out after a reload, on another device too.
  4. Open a note and press Check spelling: only that note is checked.
- **Details: unmade links and unlinked mentions (Links tab).** Run in Chrome on the local app with a stand-in backend (5 notes): the whole-space lists with no note open, Point to… for a near-duplicate and for a note that exists, Link on one mention, Link all, and the lists for one open note. Not run: Create, a real store on Drive, a large store, phone width.
  1. Close every tab, open the Details sidebar, pick Links: Unmade links lists every link to a note that does not exist, near-duplicate names together.
  2. In a group, pick a name under "Point all to…": the other spellings' links now point to it, and the group shrinks.
  3. Open Unlinked mentions: each line shows a note's name written as plain text. Press Link on one: it becomes a link in that note.
  4. Open a note: the same two lists, for that note only (its own name in other notes included).
- **Find and replace across notes (Search → Replace).** Run in Chrome on the local app with a stand-in backend (3 notes): one match, Replace all, Undo, a regular expression with `$1`, and a bad pattern's message; whole word was run in a script only. Not run: a real store on Drive, phone width, a note open with unsaved edits.
  1. Open Search in the sidebar, pick Replace, type a word that is in several notes: every match is listed, nothing has changed yet.
  2. Type a replacement: each line shows the old text struck through and the new text beside it.
  3. Press Replace on one line, then open that note: only that match changed.
  4. Press Replace all, then confirm: the count drops to 0. Press Undo: the last replace is put back.
- **Drafts: a space next to General and the games, for unfinished write-ups.** Run in Chrome on the local app with the Drive move replaced by a stand-in (no Google sign-in there): opened Drafts from the switcher, made a draft from a spark, moved it to General.
  1. Pick Drafts in the switcher (or its card on Home): an empty file list titled Drafts; a note created there is not listed in General.
  2. On the Sparks page tick a spark, Make draft: a note with its text is in Drafts.
  3. In Drafts tick a note, Move to…, General under "Another space": it is gone from Drafts and at the top level of General. Signed in with Google.

- **Audio sparks.** Run in Chrome on the local app with the upload replaced by a stand-in (no Google sign-in there): picked an audio file in New spark, saved, and played it from the Audio tab; the pencil added a second clip, and both were still there after a reload. The microphone recording was not run.
  1. Signed in with Google, New spark, Record, speak, Stop, type a caption, Add: the spark is under the Audio tab and Play plays it back.
  2. New spark, Audio, pick an audio file: same result. The pencil on an audio spark adds and removes clips.
  3. Not checked: recording on a phone and in Safari.

- **The asset library has a PDFs tab.** Run in Chrome on the local app with one PDF in the store: PDFs showed 1 and listed it, Other showed 0.
  1. Open the asset library: PDFs are under the PDFs tab, no longer under Other; clicking one opens it in the PDF viewer.

- **A PDF opens in a viewer inside its tab.** Run in Chrome on the local app with a 5-page PDF: the tab showed the browser's PDF viewer with page thumbnails, page number and zoom, filling the tab.
  1. Click a PDF in the file tree: it opens in the tab with the browser's PDF toolbar; scroll, zoom and download work.
  2. Not checked: a phone (it should show Open and Download buttons instead of the viewer), Safari and Firefox, a PDF of 50 MB or more.

- **Files over 4 MB upload (they failed on Vercel, which refuses request bodies over about 4.5 MB).** Not run: it needs a real Google sign-in. Checked only that the site and server build, and that the live site answered a 6 MB upload request with Vercel's "payload too large".
  1. Signed in with Google on the Vercel site, drop or "Upload files" a PDF larger than 5 MB: it appears in the tree and opens.
  2. The same from the GitHub Pages site.
  3. A small file (under 4 MB) still uploads.

- **Drop files and folders on the file tree to upload them.** Run in Chrome on the local app: a folder with folders three deep (one empty) and a loose file dragged from a file manager onto a folder, and onto a file at the top level; all folders and files appeared in place and the bar counted 13 of 13. The upload request itself was replaced by a stand-in (the test backend has no Google sign-in), so try one real drop while signed in with Google.
- **Tables and tabs are laid out while editing.** Run in Chrome on the local app: pipes of every table row measured at the same positions, tabs boxed, note text unchanged.
  1. In a note's editing view, type a table with cells of different lengths: the pipes line up in every row, the pipes and the `---` row stay grey, and the text in the file has no added spaces (check in reading view or on Drive).
  2. Type a `:::tabs` block with two `:::tab Name` lines: each tab's lines are boxed under its name line.
  3. Not checked: a phone-width screen (a wide table does not wrap, it scrolls sideways), Safari and Firefox, a non-fixed-width editor font.

- **Vector text follows its four corners.** Run in Chrome on the local app: a text box with two corners dragged draws inside its outline (before the fix it drew as a smear elsewhere), and Right / Bottom alignment moves the words.
  1. In a `.vec` file, press T, drag a box, type a sentence. Press V and drag one corner: the words stay inside the four corners and lean with the shape.
  2. Make the box wider or narrower: the words re-wrap to the new width and the letters keep their size.
  3. Click the text, then use the two dropdowns in the toolbar's Text group (Left / Center / Right and Top / Middle / Bottom): the words move inside the box.
  4. Not checked: SVG and PNG export of a warped text, Safari and Firefox.

- **The meaning model is served by the site, with huggingface.co as the fallback.** Run in Chrome against a local build with huggingface.co and jsDelivr blocked (model loads from the site), with the site's model file removed (falls back to huggingface.co), and with the build's download failing (build still succeeds). Not run: the Vercel and GitHub Pages builds.
  1. On the network that blocks huggingface.co, open the deployed site, Search → Meaning, and search for something: results appear and the console has no huggingface.co errors.
  2. The first deploy's build log has `[fetch-model] {"model":"Snowflake/snowflake-arctic-embed-s","ort":true}`; later deploys reuse the saved download.
  3. Not checked: that Vercel keeps `node_modules/.cache` between builds.

- **GitHub Pages deploy is back.** Not run: the workflow only runs on `main`.
  1. Repo Settings → Pages → Source is "GitHub Actions". After a push to `main`, the "Deploy to GitHub Pages" run has a green `deploy` job.
  2. Open https://bloxy996.github.io/store-app/: the app loads (no `%BASE_URL%` errors) and installs as a PWA.
  3. Not checked: signing in from the Pages URL (it uses the backend at another address, or the Apps Script option).
- **Apps Script sign-in: a failed file read is an error, not the file's content.** Run in a script against faked replies (content, `{ error }`, an HTML error page); not against a deployed script.
  1. Signed in through an Apps Script URL, open notes and change a note type: both still work.
  2. Not checked: a real deployed Apps Script, including whether its error replies arrive with a JSON content type in every browser.
- **Project details, note types and timelines: two tabs no longer overwrite each other.** The merge was run in a script; in Chrome only that one tab still saves a timeline.
  1. Open the store in two tabs. In one, add a timeline event in General; in the other (without reloading) change a note type in Codex. Reload both: both changes are there.
  2. Not checked: two tabs or devices in a browser, both changing the same timeline (the later save wins), real Drive.
- **Timeline is built in: one for General, one per game.** Checked in Chrome with Drive stubbed at 1280px (390px for overflow only): the left bar's Timeline button opens it, an added event is still there after a reload, "Add to Timeline" on an old `.timeline` file copies its track and events in.
  1. Left bar → Timeline: add an event. Switch to a game (scope switcher): the Timeline tab now shows that game's own, empty timeline. Switch back: General's event is there.
  2. Open an old `.timeline` file → Add to Timeline: its tracks appear in the built-in one, named "<file>: <track>". The file is left as it is.
  3. Not checked: a game's timeline (the stub has no projects), two devices editing at once, real Drive, a real phone. Search and Chat do not read the built-in timeline yet.
- **Databases over notes; TABLE queries use the database table.** Checked in Chrome with Drive stubbed at 1280px (390px for overflow only): Notes rows, a select edit written to the note, a Where filter, board view, a TABLE query sorted and edited.
  1. In a database: Rows → Notes, leave both boxes empty: every note is a row. Add a column named after a property and edit a cell; the note's frontmatter changes. Switch back to Own rows: the old rows are there.
  2. In a note, a `TABLE status` query block: click the header to sort, edit a cell.
  3. Not checked: gallery, calendar, chart and timeline views over notes, a folder or #tag source, multi-select and date columns, real Drive.
- **Compile's Apply moved into Chat ("Paste a reply").** Checked in Chrome with Drive stubbed at 1280px and 390px: a pasted `<create>` is listed, applied and offers Undo.
  1. Import / Export → Paste the reply in Chat: Chat opens with the paste box; paste a reply with `<update>` blocks, Use reply, check the listed changes, Apply, then Undo.
  2. Not checked: Upload file, `<update>`/`<delete>`/`<spark>` blocks through this path, real Drive.
- **Timeline: any note as an event.** Checked in Chrome with Drive stubbed at 1280px and 390px.
  1. Open a timeline, press + Note, pick a note: an event named after it appears on the selected track with a file mark; double-click opens the note.
  2. Not checked: a note with a `date:`/`when:`/`year:` property filling in When, real Drive.
- **One Search over notes, structured files and sparks.** Checked in Chrome with Drive stubbed at 1280px (6 files, 3 sparks); 390px only for overflow.
  1. Sidebar → Search, type a word that is only on a board or in a database: the file is listed with its kind next to the name.
  2. Type a word from a spark: a Sparks group lists it; clicking it opens Sparks on All sparks filtered to that spark.
  3. Switch to Meaning, type a phrase in other words, press Enter: notes, files and sparks are listed closest first with a score.
  4. Not checked: a large store (first Meaning search time), real Drive, a real phone.
- **Spark kind is an ordinary tag.** Checked in Chrome with Drive stubbed at 1280px only; an old spark with a kind was read in a script, not in the app.
  1. Sparks → All sparks, tick a spark, click Setting rule under Mark as: the spark gets a "setting rule" tag chip and leaves Inbox.
  2. The row of All / Idea / Reference / … filter buttons is gone; pick the tag in the tag dropdown instead.
  3. A spark marked with a kind before this change shows that kind as a tag.
- **Bookmarks on Home.** Checked in Chrome with Drive stubbed at 1280px only.
  1. Star a note (star button in the pane header), then open Home: a Bookmarks row lists it between General and Game projects.
  2. Click it: the note opens. With no bookmarks the row is absent.
- **Outline, links and graph each in one place.** Checked in Chrome with Drive stubbed at 1280px and 390px.
  1. The sidebar has four tabs (Files, Search, Tags, Bookmarks); the outline is in Details, also from the palette ("Show outline").
  2. Click the backlink count in the status bar: Details opens on Links.
  3. Reading view no longer lists mentions under the note until Settings → Appearance → "List mentions under a note" is ticked.
  4. Details → Graph → Open in Graph view: the Graph view opens showing only that note's neighbourhood.
  Not checked: real Drive, a real phone.

- **Chat: date and time on prompts and answers.** Checked in Chrome with Drive stubbed at 1280px and 390px.
  1. Ask a question: the prompt shows the date and time next to its Copy button, the answer shows when it finished arriving.
  2. Reopen the chat from the saved list: the same times show. A chat saved before this change shows none.
  Not checked: real Drive, a real phone.

- **Board Undo / Redo.** Checked in Chrome with Drive stubbed at 1280px.
  1. On a board, move a card, change its shape, then delete it. Undo (toolbar or Ctrl/⌘ Z) three times brings each state back in turn; Redo (Ctrl/⌘ Shift Z) replays them.
  2. Deleting a card with arrows and pressing Undo restores the arrows too.
  3. Reload after an undo: the board is as it was after the undo. Undo is disabled on a freshly opened board.
  Not checked: a real phone, undo while a card's text is being edited (the shortcut is left to the text box then).

- **Boards take over flowcharts.** Checked in Chrome with Drive stubbed at 1280px and 390px.
  1. On a board, select a text card: the bar above it has six shape buttons after the colours. Each one reshapes the card (plain card, box, rounded, diamond, oval, note); the choice survives a reload.
  2. Open an existing `.flow` file: it opens in the board editor with the same shapes, colours, arrows and arrow labels. Nothing is saved until you change it.
  3. Move a shape in it and reload: the chart is unchanged apart from the move.
  4. The add menu and command palette no longer offer "New flowchart".
  5. Ask Chat about a `.flow` file: it is still read.
  Not checked: real Drive, a real phone, a large flowchart, Chat reading a `.flow` file. Gone with the old editor: SVG/PNG export of a flowchart and Connect mode.

- **Sidebar tabs (left bar trimmed).** Checked in Chrome with Drive stubbed at 1280px and 390px.
  1. The activity bar shows Home, Files, Import / Export, Sparks, Chat, Codex, Asset library, Graph.
  2. The sidebar has five icon tabs at its top: Files, Search, Outline, Tags, Bookmarks; each opens its panel.
  3. Clicking a tag in Tags switches to Search with that tag.
  4. On a phone, the Files button opens the sidebar on the tab last used.
- **Import / Export panel (Compile + Tools merged).** Checked in Chrome with Drive stubbed at 1280px.
  1. The activity bar has one wrench icon, Import / Export, and no braces icon.
  2. In it, Compile to XML compiles the store and Apply changes applies a pasted reply, as before.
  3. Export as ZIP, Local folder, Images to PDF and Extract embedded images still work.
- **Asset library: spark pictures.** Checked in a browser with Drive stubbed, desktop and 390px widths: image-spark pictures are listed under All and Spark pictures with caption and category, and a card opens the full-size viewer.
  1. A spark with several pictures: each has a card, and the viewer's arrows step through that spark's pictures.
  2. A picture adopted from the "Spark images" folder is listed once, as the file.
  3. With a folder picked in the filter, spark pictures are hidden (they have no folder).
- **Codex table and note types.** Checked in a browser with Drive stubbed, desktop and 390px widths: Codex shows a tab per type and a table; Add entry writes `type: character` with the type's properties; editing a cell writes that property into the note; the name opens the note; Cards shows cards.
  1. A note with the older `codex: character` property is listed under Characters, and editing a cell leaves `codex:` in place.
  2. In a note's properties type `type: ` and pick a type: its properties are added below.
  3. Note types → give a property `= a | b`: those values are offered when typing that property in a note.
  4. On a device that had custom `type` values in the old frontmatter settings: they appear as note types after loading, and Settings → Note properties no longer has a `type` row.
  5. Edit a cell of a note that is open with unsaved changes: a message says to save first, and nothing is written.
  6. A project with its own list gained Info, Entity, Event, Game, Concept and Reference once.
- **Tags panel: spark tags.** Checked in a browser with Drive stubbed, desktop and 390px widths: spark-only tags are listed with a lightning count, and clicking it opens Sparks on All with that tag selected.
  1. A tag used by both a note and a spark shows both counts on one row; the name searches notes, the lightning count opens Sparks.
  2. With Sparks already open on a category, click a spark tag: the list switches to All with the tag filter set.
- **Settings: one page.** Checked in a browser with Drive stubbed, desktop and 390px widths: the gear opens Settings; Appearance changes theme and accent; Note properties edits the frontmatter list; Chat model changes are used by an open Chat; the Chat header's model button opens Settings on Chat model.
  1. Store → Change folder opens the folder picker.
  2. With Chat open in two panes, change the model in Settings: both headers show the new model.
- **Help: Features grouped.** Checked in a browser with Drive stubbed: the Features tab shows eight headings (Notes, Finding your way, Sparks, Chat, File types, Projects, Import and export, Store and app) and all 46 entries. Not checked: phone width.
- **UI fixes (phone widths, song grid, Tools buttons).** Checked in Chrome with Drive stubbed at 1280px and 390px.
  1. On a phone, open the theme popup from the sidebar footer: all of it is on screen.
  2. On a phone, open Chat: the title is readable next to four icon buttons.
  3. On a phone, open a flowchart, song and drawing: the toolbar's right edge fades while more buttons are off to the right, and not once scrolled to the end.
  4. On a wide window, open a song: the bar grid reaches the right edge of the pane.
- **Chat: other file kinds.** Checked in a browser with Drive stubbed, one small file of each kind.
  1. With a database, board, flowchart and timeline in the store, ask something only one of them answers: the steps say how many were read and the source names the file and its kind.
  2. Ask again: the step says 0 downloaded. Edit one of the files and ask again: 1 downloaded.
  3. Check how long the first question takes on the real store, and on a phone.
- **Chat: saved chats.** Checked in a browser with Drive stubbed, desktop and 390px widths.
  1. Ask a question: after the reply the header shows the chat's name and it appears under the speech-bubble button.
  2. New, then reload the page: the chat is still listed; click it and the conversation comes back.
  3. In a new chat type @ and pick the saved chat: the steps say it was read and it is listed first in the sources.
  4. Rename and delete a chat from the list; check `.store` in Drive holds one `.chat.json` per chat.
- **Chat: Copy buttons, folded repeats, limit bars.** Checked in a browser with Drive stubbed and a real Groq key through the real relay route, desktop and 390px widths.
  1. Ask a question on Groq: bars for Requests and Tokens appear under the Chat header with used / full, left and time to full.
  2. Copy under a prompt and under an answer: the clipboard holds only that text.
  3. When reasoning loops, the repeated line shows once in colour with a count; Copy still gives the full answer.
  4. On the deployed site, confirm Groq answers still stream (the request now goes through the server).
- **Store chatbot (Chat page, Groq).** Checked in a browser against a stub backend with a real Groq key, desktop width: a question answered with a citation, an edit plus a new spark previewed, applied and undone. Copy for Claude with a pasted reply (create a note, apply, undo) checked at phone width. Not checked: opening a cited note from Sources, delete commands through the UI, a long conversation, the daily limit message, a real phone, real Drive.
  1. Open Chat from the left bar, press Key and paste a Groq key.
  2. Ask something your notes answer; check the numbered sources open the right note.
  3. Ask it to edit a note and add a spark; check the preview, Apply, then Undo.
  4. Remove the key, use Copy for Claude, paste Claude's reply back and Apply.
- **Chat: scope panel, @ references, model settings, Markdown answers.** Checked in a browser against a stub backend and a stub model service (the "Other" service pointed at it): unticking Notes left only sparks in the sources, `@[[Ideas]]` put that note first although unticked, `@[[sparks:apps]]` gave only that category, an unknown reference was reported, the model list loaded, the chosen settings and extra fields arrived in the request, the scope survived a reload, and an answer with a heading, list, table, code and citations was drawn as Markdown. Not checked: real Groq, OpenRouter or Gemini (no key), a real phone, real Drive.
  1. Open Chat, press the second header button, paste your Groq key and press Load: every model your key can use is in the Model list.
  2. Set a reasoning level and ask a question; the line under the answer names the model used.
  3. Press the first header button, untick a folder, ask about something only in that folder: it is not in Sources.
  4. Type @, pick that folder, ask again: it is in Sources.
- **Chat: live steps, streamed replies, reply details.** Checked in a browser against a stub backend and a stub model service: steps listed while running and folded after, reasoning then answer streamed, a streamed spark command previewed, a service answering in one piece, a service error, Stop keeping the partial text, and the details (model, stop reason, tokens, times, limits, extra fields). Not checked: real Groq, OpenRouter or Gemini, phone width.
  1. Ask a question with a real key: the steps appear one by one, then the answer is written word by word.
  2. Set reasoning to be returned: it streams under Reasoning before the answer.
  3. Open the line under the answer: tokens, times and the model are filled in.
  4. Press Stop mid-answer: the partial text stays and is marked stopped.
- **Faster first reading of the store by the meaning model.** Timed in desktop Chrome on an export of the real store (see the PR). Not checked on a phone.
  1. On a device that has never used Chat or Sparks tools, open the app and wait about a minute without opening Chat. The first question then starts without a long "Scoring passages by meaning" count.
  2. While that background reading runs, the app stays responsive, and a Sparks Similar or a Chat question asked meanwhile still answers.
- **The meaning model's reading is shared between devices through Drive.** Checked in desktop Chrome with Drive calls stubbed: a second device downloads and gets identical scores, small edits are read locally, a damaged file is skipped, old files are tidied. Not checked against real Drive or on a phone.
  1. After the app has been open a minute or two on one device, `.store` in Drive holds `embeddings-arctic-s-….bin` files.
  2. Open the app on a second device (or another browser) and ask Chat a question after a few seconds: no long "Scoring passages by meaning" count.
- **Chat: editable instructions, all passages listed.** Checked in a browser against a stub backend and stub model service, desktop width.
  1. Chat → model button (Settings → Chat model) → Instructions to the model: change the text, ask a question, press Copy for Claude: the copied prompt starts with your text. Reset instructions brings back the default.
  2. Ask a question: the line under the answer reads "N passages read, M cited"; opened, it lists all N with the cited numbers in the accent colour.
- **One meaning model for Chat and Sparks (arctic-embed-s).** Checked with scripts on an export of the real store (246 notes, 4,814 sparks, 58 reworded questions): see the PR for the numbers. Not checked on a phone.
  1. Ask Chat a question in your own words about something in a note: the note is in Sources. The first question scores every passage once (a progress count), later ones are immediate.
  2. Sparks → Sort, Place, Similar and Lookup on a category: neighbours and matches still read as related.
- **New file kinds: flowchart, asset library.** Both are on `main`. Not re-checked in a browser since later work was merged on top.
  1. Files → add menu → new flowchart (`.flow`): add two shapes from the toolbar, drag the round handle on one onto the other: an arrow joins them. Double-click a shape to edit its text. Reload: the chart is still there.
  2. Grid button in the left ribbon (or "Open asset library" in the command palette): images, video and audio in the store are listed. Filter by type, folder or name; click a card to open the file.
- **Whole-app restyle.** On `main` (shared grey tokens and controls, vector tool rail, graph view rework, mobile pass). Not re-checked in a browser since later work was merged on top, and never on a real phone.
  1. Click through Home, Files, a note, Sparks, the vector editor and Graph view on desktop: greys only, no blue tint; your accent only on links and the active thing.
  2. Same screens at phone width: nothing cut off, controls large enough to tap.
- **Sparks: tags.** Checked in a browser against a stub backend with 443 sparks at desktop width: add tags on a row (several with commas, a leading # dropped), remove one, filter by clicking a tag, add and remove a tag for three ticked sparks, tags still there after a reload, the spark text unchanged. Phone width only looked at. Not checked: tags in the New spark form and the Android quick sheet, Merge/Dedupe keeping tags, real touch, real Drive.
  1. Sparks page → All sparks → point at a row → + → type `combat, boss` → Enter: two tags on the row; × removes one.
  2. Tick several sparks → Tags + in the selection bar → `later`: all get it; × on a tag there removes it from all.
  3. Click a tag (or the Any tag box): only sparks with it are listed.
  4. New spark → + tag → add: the new sparks carry the tags. Reload: tags are still there.
- **File tree: root row, multi-select, move and delete several.** Checked in a browser against a stub backend at desktop and phone widths (drags were scripted events, and the Drive move call was faked because the stub has no move): Ctrl-click, Shift-click range, Esc and empty-space deselect, dragging two selected files into a folder, dragging a file onto the root row, Select mode with Move to… and Delete at phone width. Not checked: Undo after a multi-delete (the stub can't untrash), Ctrl+A, real mouse/touch drags, a 3,000-note tree, real Drive.
  1. The tree's first row is the store or project name; collapse and expand it. Drag a file from a folder onto it: the file moves to the top level.
  2. Ctrl/Cmd-click three rows, drag one of them onto a folder: all three move. Drop on a file inside a folder: they land in that folder.
  3. Shift-click for a range, Delete: one confirm, all gone, Undo on the toast brings all back.
  4. On a phone: Select mode (checkbox button), tap rows, Move to… → pick a folder.
  5. Middle-click or … → Open in new tab still opens a file in a new tab (Ctrl-click now selects).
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
- **Speed: compressed server responses, note bodies kept on the device, windowed file tree and tags, paged search results.** Checked in a browser against a stub backend with 3,000 notes at desktop width: the tree keeps about 60-90 rows mounted while scrolling to the middle and the end, Tags and Search behave the same, and a reload fetched 3 note bodies instead of 3,000. gzip checked on the Express app locally. Not checked: phone width, drag-and-drop in the tree after the change, a row menu near the edge of the window, real Drive, the deployed server.
  1. Open a large vault, Expand all, scroll the file tree top to bottom: rows appear without gaps and drag-and-drop onto a folder still works.
  2. Reload: Search and Tags are complete straight away, with no "Indexing store…" for notes that did not change.
  3. Search for a common word: 50 files show, more load as you scroll.
  4. In the browser's network tab, `/api/drive/*` JSON responses carry `content-encoding`.
- **MIDI editor (.song).** Checked in a browser against a stub backend at desktop width: new song, piano and drum patterns, placing blocks, repeat by dragging, play/stop, reload, and a 5-note sine-tone file turned into the right 5 notes. Unverified: a real microphone and real singing, saving the take's audio to Drive (needs Google sign-in), how it sounds, real touch, the exported .mid in another program.
  1. Sidebar + → New song. Press + Piano, click the grid to add notes (drag right for longer ones, click a note to remove it). Play pattern plays it.
  2. Click the timeline at the top: a block of the selected pattern appears. Drag it to move it, drag its right edge to repeat it. With the block selected, change Volume, Reverb and Transpose and hear the difference with Play song.
  3. + Synth: Wave, Attack, Release, Cutoff and Detune change the synth sound for the whole song.
  4. Record, sing a few notes, Stop recording: a take appears, and an audio file is saved next to the song. "To notes" adds a piano pattern with the notes.
  5. The download button saves a .mid that opens in another music program.
  6. On a phone: everything is reachable; lists scroll by swiping and a tap adds a note.
- **Graph view on d3-force.** Checked in a browser against a stub backend with 3,012 notes: the graph renders and settles. Dragging a node, the settings sliders, phone width and a real vault are unverified.
  1. Open Graph view on a large vault: the nodes spread out and come to rest within a few seconds, and panning stays smooth.
  2. Drag a node: its neighbours follow and settle again. Change the repel and link sliders: the layout reacts.
- **Compact density (Sparks page and whole app).** Checked in a browser against a stub backend with 441 sparks at desktop and phone widths, dark theme: Sparks rows, All sparks, load-more on scroll, Shift-click range, click-to-expand, Home, Codex, a note, a database. Light theme, the vector/canvas/graph/timeline editors, modals and real touch are unverified.
  1. Sparks page → All sparks: 200 rows load first and more appear on scrolling to the end.
  2. Type in Filter: the list and the count narrow. Tick one row, Shift-click another: the rows between are ticked.
  4. On a phone: category rows, tab bar, icon buttons and menu items are still easy to tap; nothing scrolls sideways.
  5. Walk the rest of the app (file tree, tabs, database table, Codex, Home, modals, menus) in both themes for anything cramped or clipped.
- **Sparks import and triage.** Checked in a browser against a stub backend with a real 23-heading Word file: import (text only), Inbox, mark as, merge, Make note, Send to game. Image import and real Drive are unverified (uploads need Google sign-in).
  1. Sparks page → Import → choose a .docx. Each heading shows as an editable category with its line and image counts. Import: the lines appear under Inbox and under their categories.
  2. With Google sign-in, leave "Import images" on: each heading's images become one image spark in its category (Images view).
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

- **New file types: flowchart, asset library.**
  1. Add menu → New flowchart. Add three shapes, drag them apart, drag the round handle of one onto another: an arrow appears. Double-click a shape and an arrow to label them. Reload: the chart is unchanged.
  4. Export the flowchart as SVG and PNG; the files open and match what was on screen.
  5. Click the grid button in the left ribbon: the asset library lists the store's images and other files. Filter by type, folder and name, open one, and upload a file.
  Not machine-checked: nothing here was run in a browser (build and pure-function checks only).

- **Editor: slash commands, find and replace, KaTeX, Mermaid.**
  1. In a note, type `/` at the start of a line: a menu lists blocks. Type `/tab`, press Enter: a table is inserted with the cursor in the first cell.
  2. Press Ctrl/⌘ F: a find bar opens at the top of the note. Search a word, then replace one and replace all. On a phone, run "Find and replace in note" from the command palette instead.
  3. Type `$e^{i\pi}+1=0$` and a `$$ ... $$` block, switch to reading view: both render as math.
  4. Type `/mermaid`, switch to reading view: a flowchart is drawn (needs network the first time).
  Not machine-checked: real Google Drive (built and reviewed only).

- **Android: floating bubble and native capture panel, Link phone.** Built and run on an API 34 emulator against a stub server (bubble, panel, save before linking, link, category chips, retry after the server was down). A real phone, the `?link=phone` page in Chrome and real Drive are unverified.
  1. Deploy the server (new `/api/sparks/*` routes), install the new APK, open Store Sparks → Link phone → sign in if asked → Link phone on the page → "Phone linked".
  2. Settings → Accessibility → Store Sparks on: a bubble appears over every app. Drag it; it stays where you leave it.
  3. Tap the bubble in another app: the panel opens with the keyboard up. Type, pick a category chip, Save. Open Sparks on the laptop: the spark is in the Inbox under that category.
  4. Airplane mode → save two sparks → airplane mode off: both arrive within a minute or so.
  5. Widget and tile open the same panel; More opens the Chrome sheet.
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
  Note: machine-checked steps 1, 2 (without reload), a Place of 363 and step 5 against a stub backend with 441 sparks. First use needs network once for the meaning model.
- **Sparks: edit a spark.** Pencil on a row → change text, category and linked notes → Save; reload: all three kept, tags and kind unchanged. Machine-checked at desktop and phone widths against a stub backend; real Drive unchecked.
- **Sparks: spelling, duplicate report on capture, multi-phrase lookup.**
  1. Spelling on the list toolbar: each misspelt word of the list (or the ticked sparks) with a fix; click one, skip one with x, then Fix all. The New spark form no longer has a Spelling button.
  2. Add several lines where one already exists (different capitals/punctuation) and one repeats within the batch: the form reports them as skipped or replaced and only the new ones are added. Same from the Android quick-add sheet.
  3. Lookup on the list toolbar → two phrases, Results per phrase 3 → Look up: three sparks under each phrase, with scores; the progress bar shows while it runs.
  4. Sort a list, reload, add and Place a spark, delete one, mark some as Idea, reload again: the sorted block keeps its order throughout.
  Note: machine-checked 1 to 4 (not the Android sheet) against a stub backend with 441 sparks. Spell check needs network once for the dictionary.
- **Vector embeds in notes.** Checked in a browser against a stub backend at desktop and phone widths: `![[Drawing]]` and `![[Drawing.vec]]` render the drawing with a caption and an Edit button that opens the editor; `[[Drawing]]` stays a link; an edit in an open drawing tab shows in the embed before it is saved. Still to check: a drawing embedded on a canvas card, a drawing changed on another device, an animated drawing (frame 1 expected), real Google Drive.
- **Vector animation: frames and onion skinning.** Checked in a browser against a stub backend at desktop and phone widths; real touch and real Drive unverified.
  1. Open a `.vec` file: the strip under the canvas shows frame 1. Duplicate, then move a few points: frame 1 shows faintly behind frame 2.
  2. + Frame adds an empty frame 3; draw on it. `,` and `.` step between frames; Play loops them at the set fps.
  3. Reload: all frames are still there. A `.vec` file saved before this opens as one frame and saves unchanged in shape until a frame is added.
  4. SVG/PNG export gives the frame being shown.
- **Vector editor: moving the view, measurement labels, grid dots.** Checked in a browser against a stub backend with emulated touch; a real phone is unverified.
  1. Pick the Pan tool (H) and drag: the view moves and nothing is selected or drawn. In View mode a plain drag pans.
  2. On a touch screen, with any tool, drag with two fingers: the view pans; pinch: it zooms around the fingers. A stroke or move started by the first finger is dropped, not applied.
  3. Select an edge: its label is one grey row (length · rotation) on a dark pill, not accent-coloured.
  4. On the default dark canvas the grid dots are grey, not pure white; on a white canvas they are grey, not black.
- **Vector editor: Draw tool, Edge tool on empty canvas; whiteboard removed.**
  1. Open a `.vec` file, press D, draw a curve: on release it becomes points and lines. Raise Smoothing and draw again: fewer points. One Ctrl+Z removes the whole stroke.
  2. Start or end a stroke near an existing point: it joins that point.
  3. Edge tool (E): click empty canvas twice, or drag from one empty spot to another: two points and a line appear; one Ctrl+Z removes all three. Click a point then empty canvas: a line to a new point.
  4. The Add menu and command palette no longer offer a whiteboard; old `.board` files stay in Drive and show as plain files.
- **Tools: local-disk reader (`reader.py` port).**
  1. Open Tools and pick a folder on your drive (File System Access API: Chromium browsers only).
  2. It produces the XML export like Compile does, and applying edited XML writes back to that folder.
  3. Confirm `/temp/processing` no longer exists in the repo.
- **Image sparks.** Checked in a browser against a stub backend at desktop and phone widths. Not checked: real Drive uploads, a real phone, sharing a picture from Android.
  1. Sparks page → New spark → Images: pick two or more pictures (or paste one into the text box), type a caption, choose a category, Add. One spark is added.
  2. Open that category: Text and Images above the list show a count each. Images shows the new spark as a card with the first picture, a count badge and the caption.
  3. Click a picture: it opens full size; arrows or the arrow keys step through, Escape closes.
  4. Pencil on a card: remove a picture, add another, change the caption, category and links, Save.
  5. A spark that had a screenshot before this change shows under Images with its one picture.
  6. If "Bring in N imported pictures" shows in Images, click it: one image spark per picture from the old "Spark images" folders, in the Inbox.
  7. Tick cards: move, tag, merge (pictures are combined) and delete work as for text sparks.
- **Smaller first download (code splitting on).** The app's code now
  loads in pieces: the first download is about 233 KB compressed instead
  of 655 KB, and each editor (vector, song, database, graph, Chat, Sparks,
  Tools) and the math renderer are fetched when first opened.
  1. Open the deployed site signed out: the sign-in screen shows (this is
     the screen that used to go blank with splitting on).
  2. Sign in, then open one of each: a note, a database, a board, a
     flowchart, a timeline, a song, a drawing, Sparks, Chat, Graph, Help.
     Each opens with no blank page.
  3. Open a note with `$x^2$` in reading view: the math renders.
  4. With the app installed, go offline and open an editor you have not
     opened before: it still opens.
  Checked in Chrome on a production build with Drive stubbed; not on the
  deployed site, a phone, or offline.
