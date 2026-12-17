import { useState } from 'react';

import { IconX } from '../../components/icons.jsx';
import { Callout } from '../../lib/markdownRender.jsx';


// Full-size image viewer modal — opened from the sidebar, search results,
// or clicking an embedded/linked image inside a note. Shows which notes
// link to this image, reusing the same backlink graph notes get.
// ---------------------------------------------------------------------------
// Command palette / quick switcher — one shared modal component. In
// 'switcher' mode it fuzzy-matches file names (⌘O); in 'commands' mode it
// fuzzy-matches a fixed command list (⌘K / ⌘P).
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Help — replaces the old single window.alert() shortcut list with a proper
// modal: keyboard shortcuts, a markdown syntax reference, and a plain-
// language tour of the app's features. Content is static, so it lives right
// in this component rather than as separate data.
// ---------------------------------------------------------------------------
const HELP_SHORTCUTS = [
  { keys: '⌘/Ctrl K or P', desc: 'Open the command palette' },
  { keys: '⌘/Ctrl O', desc: 'Quick switcher — jump to any note by name' },
  { keys: '⌘/Ctrl S', desc: 'Save the note in the focused pane' },
  { keys: '⌘/Ctrl Z', desc: 'Undo (⇧ for redo)' },
  { keys: '⌘/Ctrl F', desc: 'Find and replace in the note being edited (also in the command palette, for touch devices)' },
  { keys: 'Alt D', desc: "Open today's daily note" },
  { keys: '/ while editing', desc: 'Slash-command menu: insert headings, lists, callouts, tables, toggles, columns, tabs, math, Mermaid, query blocks, dates' },
  { keys: 'Tab / ⇧Tab', desc: 'Indent / outdent the current line while editing' },
  { keys: 'Middle-click a tab', desc: 'Close that tab' },
  { keys: 'Drag a file or folder', desc: 'Move it in the sidebar. Drop on a folder, on a file (goes into that file\'s folder), or on the top row to move it to the top level. Dragging a selected row moves the whole selection' },
  { keys: '⌘/Ctrl-click, ⇧-click in the file tree', desc: 'Select several files and folders (⇧ selects the range). ⌘/Ctrl A selects every shown row, Delete deletes the selection, Esc or a click on empty space clears it' },
  { keys: '⌘/Ctrl-click a link or search result', desc: 'Open it in a new tab instead of the current one. In the file tree use a middle-click or the row\'s … menu' }
];


const HELP_MARKDOWN = [
  { syntax: '# / ## / ###', desc: 'Headings (levels 1–6). Click the caret next to a heading in reading view to fold its section.' },
  { syntax: '**bold**, *italic*, `code`', desc: 'Standard inline formatting. __bold__ and _italic_ (underscore form) also work.' },
  { syntax: '~~strikethrough~~', desc: 'Strikethrough text.' },
  { syntax: '==highlight==', desc: 'Highlights text using the accent color, in both editing and reading view.' },
  { syntax: '++underline++', desc: 'Underlines text.' },
  { syntax: '[[Note Name]]', desc: 'Link to another note. Start typing after [[ for autocomplete; unmatched names become "phantom" links you can create by clicking. Works in a note\'s body and in frontmatter property values (e.g. related: [[Other Note]]).' },
  { syntax: '[[image.png]] / [[clip.mp4]] / [[song.mp3]]', desc: 'Embed an image, video, or audio file inline by filename.' },
  { syntax: '![[Drawing]]', desc: 'Embed a vector drawing as a picture, with an Edit button that opens it in the vector editor. It follows the drawing as it changes (frame 1 of an animation). Without the ! it is a normal link.' },
  { syntax: '[[Database.base#Row Title]]', desc: "Deep-link to one row of a database — opens the file and that row's detail panel directly. Matched by the row's title (its first text column), same as any other wikilink." },
  { syntax: '#tag or #parent/child', desc: 'Tag a note. Autocomplete suggests existing tags as you type; nested tags (parent/child) group and roll up counts in the Tags panel. Works both in the note body and as a tags: frontmatter property.' },
  { syntax: '> [!tip] Title', desc: 'Callout block. Recognized types: note, info, abstract, summary, tip, hint, success, check, done, question, help, faq, warning, caution, attention, danger, error, failure, bug, quote, example.' },
  { syntax: '| a | b |\\n|---|---|\\n| 1 | 2 |', desc: 'Tables, standard markdown pipe syntax.' },
  { syntax: '+++ Toggle title\\n…content…\\n+++', desc: 'Collapsible toggle block — click the header to expand or collapse.' },
  { syntax: ':::columns-2\\n…\\n:::column\\n…\\n:::', desc: 'Side-by-side columns. Use columns-2, columns-3, or columns-4, and separate columns with a line containing only :::column.' },
  { syntax: ':::tabs\\n:::tab First\\n…\\n:::tab Second\\n…\\n:::', desc: 'A paginated tab block, like a Notion tab widget. Click a tab to switch pages, double-click a tab to rename it, use the × to delete it, and the + to add a new one — all directly from reading view.' },
  { syntax: '- [ ] / - [x]', desc: 'Task checkboxes. - / * / + are all valid bullets.' },
  { syntax: '- item / * item / + item', desc: 'Bulleted list. Wrapped lines of a long item automatically indent to line up under the item\'s text.' },
  { syntax: '1. item, 1) item, 01) item', desc: 'Numbered list. Both "." and ")" delimiters work, and a leading zero (01, 02, …) is kept exactly as typed rather than being renumbered.' },
  { syntax: 'a) item, A. item', desc: 'Lettered list, using either case and either "." or ")" as the delimiter.' },
  { syntax: 'Tab / Shift-Tab on a list line', desc: 'Nest or un-nest that item (and its own sub-items) one level.' },
  { syntax: '---\\nkey: value\\n---', desc: 'Frontmatter at the top of a note — shown as a Properties panel, and matched by [key] / [key:value] in search. List-style values and [[wikilink]] values are both supported.' },
  { syntax: '$x^2$ / $$\\n…\\n$$', desc: 'KaTeX math in reading view: single dollars inline, double dollars (on one line or wrapping several) for a centered block.' },
  { syntax: '```mermaid\\nflowchart TD\\n  A --> B\\n```', desc: 'A Mermaid diagram, drawn in reading view. The Mermaid library loads from the network the first time a diagram is shown.' },
  { syntax: '```query\\nTABLE ...\\n```', desc: 'A live query block. See "Query engine" under Features for the query language.' }
];


const HELP_FEATURES = [
  {
    title: 'Query engine',
    desc:
      'A ```query (or ```dataview) fenced code block runs a small Dataview-style query over the store and renders live, in both reading view and the editor. ' +
      'Every note is a "page": its frontmatter properties, any inline `key:: value` fields in its body, plus a reserved file.* namespace (file.name, file.path, file.folder, file.link, file.tags, file.ctime, file.mtime). ' +
      'Start the block with TABLE [field, field2, …], LIST, or TASK, then add optional FROM/WHERE/SORT/LIMIT lines. ' +
      'FROM filters which notes to consider by #tag or "folder", combined with AND / OR / - (negation). ' +
      'WHERE filters by field comparisons: =, !=, <, <=, >, >=, contains(), exists(). ' +
      'SORT takes one or more "field ASC|DESC" comparisons, and LIMIT caps the number of rows. ' +
      'Example:\n```query\nTABLE status, due\nFROM #project\nWHERE status != "done"\nSORT due ASC\nLIMIT 10\n```'
  },
  { title: 'Tabs & panes', desc: 'Every note, database, or file opens in a tab. Split a pane right or down from the pane header to view two things side by side; drag the divider to resize.' },
  { title: 'Reading vs. editing view', desc: 'Toggle with the eye icon in a note\'s pane header. Editing view keeps the raw markdown fully editable while still styling it — same fonts and sizes as reading view, just with the syntax characters dimmed instead of hidden.' },
  { title: 'Backlinks', desc: 'Every note tracks what links to it. Linked/unlinked mentions show at the bottom of reading view.' },
  { title: 'Search', desc: 'path:, file:, and tag: filter by location, filename, or tag (tag: also matches nested descendants). line:(a b) and section:(a b) require terms on the same line or under the same heading. [key] or [key:value] matches frontmatter. "exact phrase" for literal text; anything else is a plain term.' },
  { title: 'Tags panel', desc: 'Every tag in the store, nested tags shown as an indented tree with counts that roll up to their parent. Click any tag to search it.' },
  { title: 'Sparks', desc: 'Quick one-line captures for when you don\'t want to open a full note — type a line (or several; each line becomes its own spark) or attach a screenshot with a caption, file it under a nested category (e.g. vehicles/boat/small, autocompleted from ones you\'ve used before), and optionally link it to one or more notes/files (searches title, frontmatter, and content). Sparks has its own page: open it from the Sparks card on Home, the lightning icon in the left bar, or the command palette. Browse sparks by category there, where you can also delete them; a note with linked sparks shows a small indicator at the bottom of reading view that jumps back to them. The Android companion app\'s widget, Quick Settings tile and accessibility button open a quick-add sheet over whatever app you\'re in. While you type a new spark, the 5 existing sparks most like the line you are on show underneath, so you can see a duplicate before adding it. The compact sheet the Android widget, tile and accessibility button open has two tabs: Add, and Find, which searches your sparks by their words or category and lets you change a spark\'s text or category or delete it. With the site installed as an app on Android, Share on a screenshot offers store and opens the capture form with the picture attached. On Android, the Store Sparks app puts a floating bubble over every app: tap it and a small panel opens with the keyboard up; type (each line is its own spark), optionally pick a category, Save. It works offline and sends when the phone is back online; these sparks arrive in the Inbox. Link the phone once first: open the Store Sparks app and tap Link phone. More in the panel opens the older sheet for Find, edit and screenshots.' },
  { title: 'Chat: ask your store, or tell it what to change', desc: 'Chat (speech-bubble icon in the left bar, or the command palette) answers from your own notes and sparks. Each question picks the passages closest to it and sends only those to the model; the answer is shown as Markdown and marks where each fact came from with a small number, and the line under it lists every passage the model was given, with the ones the answer cites marked; click one to open that note or the Sparks page. It can also change the store: ask it to make a note, edit one, delete one or add sparks, and it shows the proposed changes first. Nothing is saved until you press Apply, and an applied change has Undo. Without a key, press Copy for Claude: it copies the same prompt (the commands, the passages, your question) to paste into Claude or any other assistant, and you paste the reply back to get the same preview and Apply. A small language model is downloaded once and reads your notes and sparks in the background after the store loads, so questions and the Sparks tools start quickly; a question asked before it finishes waits for the rest. That reading is saved in your Drive, so your other devices download it instead of doing it again. The chat is cleared when the page reloads.' },
  { title: 'Chat: choose what it may read, and point it at something with @', desc: 'The first button in the Chat header opens the Scope panel: a tree of your folders and notes, and your sparks grouped by category. Only ticked items are searched for an answer; untick a folder or category to leave out everything in it. The choice is remembered per project on this device, and new notes are included unless their folder is unticked. To point a question at something, type @ and pick a note, a folder or a spark category from the list (arrow keys and Enter, or tap). It is written as @[[Folder/Note]], @[[Folder/]] or @[[sparks:Category]], and what it names is always given to the model first, even when it is unticked in the Scope panel.' },
  { title: 'Chat: databases, boards, flowcharts and timelines', desc: 'Chat reads these files as well as notes. A database is read as its rows ("column: value" lines), a board as the text on its cards and which card leads to which, a flowchart as its boxes and arrows, a timeline as each track\'s events with their dates and notes. They appear in the scope panel next to the notes, can be referenced with @, and show in the sources with their kind. They are read-only for Chat: it can answer from them but its changes only apply to notes and sparks. Each file is downloaded the first time a question needs it and again after it changes, so the first question after opening the app can take longer. Songs and drawings are not read.' },
  { title: 'Chat: saved chats', desc: 'Every conversation is saved to your Drive after each reply (in the app\'s own folder, not among your notes), named after its first question. The speech-bubble button in the Chat header lists them, newest first: click one to reopen it and carry on, the pencil renames it, the bin deletes it (it goes to Drive\'s bin). New starts a fresh conversation; the old one stays in the list. Type @ in a question and pick a saved chat to reference it: its questions and answers are read and placed first among the sources. A saved chat keeps the questions, answers, sources and reasoning; changes that were proposed but not applied are shown as dismissed when reopened.' },
  { title: 'Chat: what it is doing, and everything the reply came with', desc: 'While a question runs, the answer shows each step as it happens: how many notes and sparks are being searched, how many passages they were cut into, how many were scored, which were picked and against what limits, and exactly what was sent to which model with which settings. The reply then appears as it is written; reasoning the model returns streams in first, under Reasoning. Stop keeps what was written so far as text only. Afterwards the steps fold into "How this was answered", and the line under the answer opens to show what the service returned: the model that answered, why it stopped, tokens sent, written and spent on reasoning, time to the first words and in all, limits left where the service reports them, request id, and any other field of the reply. A line or sentence the model repeats back to back is shown once, in colour, with how many times it was written. Copy under your prompt copies the prompt; Copy under an answer copies the answer text only (in full, repeats included), without reasoning, steps or sources. Bars under the Chat header show each limit the service reports: used out of the full amount, how much is left and when it is full again. For Groq these numbers can only be read through the store server, so Groq requests pass through it; your key is forwarded and not kept there.' },
  { title: 'Chat: model, key and request settings', desc: 'The second button in the Chat header opens the Model panel. Pick a service: Groq (free key at console.groq.com), OpenRouter, Google Gemini, or any other service or local server that accepts OpenAI-style chat requests at a base URL you enter. Each service keeps its own key and settings; a key is stored in this browser only and sent only to that service, along with the passages picked for each question. Load fetches every model your key can use into the Model dropdown; choose "Type an id" there for one that is not listed. Below that are the reasoning level, temperature, top-p, reply length, seed, penalties, whether reasoning is returned and in what format, service tier and stop sequences; a blank setting is not sent, so the service uses its own default, and a service rejects a value its model does not accept. Extra request fields takes a JSON object added to every request for anything not listed. The last group sets how many passages, how many characters of sources and how many earlier messages go with each question; raising them uses more of the service limit. Instructions to the model is the text that tells the model how to answer and when to propose changes; edit it freely, and Reset instructions brings back the default. The command format and your folder list are always added after it by the app.' },
  { title: 'Sparks inbox, triage and import', desc: 'Sparks are where raw ideas land. New and imported sparks wait in Inbox at the top of the Sparks page. Tick one or more sparks to act on them: mark each as an Idea, Reference, Resource or Setting rule (which takes it out of Inbox), move them to another category, merge duplicates into one, or delete them. Make note turns the ticked sparks into one idea note in the Ideas folder of General, with kind, status and topics properties; Ideas index there lists every idea. Send to game creates a Codex entry in a game project from each ticked spark. Either way the spark keeps a chip that opens the note. Import reads a Word (.docx) file: each heading becomes a category you can rename first, each line becomes a spark, and with Google sign-in the images are saved per topic and open from the "N images" button on that category. Web addresses in a spark are clickable.' },
  { title: 'Sparks list: filter, select a range', desc: 'The Sparks page is built for thousands of sparks. "All sparks" at the top of the category list shows every spark. Type in Filter to narrow the list by text or category. Long sparks wrap onto as many lines as they need. Tick one spark, then Shift-click another to tick everything between them. The list loads 200 rows at a time as you scroll.' },
  { title: 'Sparks: sort by similarity, place, find similar', desc: 'On any Sparks list, Sort puts sparks that mean similar things next to each other and saves that order; it works on the ticked sparks, or on the whole list when nothing is ticked. Sparks added later sit above the sorted ones until you press "Place N", which slots each one in next to the sparks most like it. Type a phrase in the filter box and press Enter (or Similar) to rank the list by closeness to that phrase. All of this runs in the background with a progress bar and a cancel button, so you can keep working. The first use downloads a small language model once.' },
  { title: 'Sparks categories: rename, reorder, move', desc: 'On the Sparks page, click a category to show its tools: the two arrows move it up or down among the categories beside it, and the pencil (or a double-click) renames it. Type a / in the name to nest it under another category (e.g. "robots" to "machines/robots"); everything inside it follows, and renaming to a name that already exists merges the two after asking. You can also drag a category onto another to nest it there, and drag a spark by the dotted handle at its left edge (or the ticked sparks together) onto a category to move it. The order is saved in your Drive, so it is the same on every device. A Word import turns a sub-heading into a category nested inside the heading above it. A topic\'s imported images stay in the folder named after the old category.' },
  { title: 'Sparks: tags', desc: 'A spark can carry any number of tags, kept separately from its text. On a spark\'s row, press + (shown when you point at the row; always shown on touch) and type a tag, or several separated by commas, then Enter; the × on a tag removes it. To tag many at once, tick sparks and use Tags in the selection bar: + adds a tag to all of them, × takes one off all of them. The New spark form has the same + for tags on what you are about to add. Click a tag, or pick one from the Any tag box on the list toolbar, to show only sparks with that tag; the text filter also matches tag names. Merging or deduping sparks keeps the tags of every copy.' },
  { title: 'Sparks: edit a spark', desc: 'Point at a spark\'s row (always shown on touch) and press the pencil to change its text, its category and the notes or files it links to. Enter or Save keeps the change, Escape or Cancel drops it.' },
  { title: 'Sparks: spelling, duplicates, lookup', desc: 'Spelling on the list toolbar (next to Dedupe) checks every spark in the list, or the ticked ones, and lists each misspelt word with a suggested fix: click a word to fix it, the x to skip that word everywhere, or Fix all. Nothing changes until you click. When you add sparks, any line that is already a spark (ignoring capitals and punctuation, in any category) is reported and not added again; if the new line is the better-written one, it replaces the old text. Dedupe on the list toolbar removes sparks that repeat another one in the list (or among the ticked sparks) by the same rule, keeping the first of each with the better-written text. Lookup on the list toolbar takes several phrases, one per line, and shows the closest sparks in the current list for each, as many as you set in "Results per phrase".' },
  { title: 'Databases', desc: 'Notion-style structured tables stored as a .base file — table, board, gallery, calendar, chart, and timeline views, with typed columns (text, select, multi-select, date, image, etc). Calendar view needs a Date property (pick it from the view\'s settings panel) and places each row on the day its date falls on; click a day\'s + to add a row on that date. Chart view needs a Select property to group by, and switches between bar/line/pie from the icons above it — its settings panel also lets you switch from counting rows to summing or averaging a Number property per group. Timeline view needs a Start and an End date property, and draws a horizontal bar for every row that has both set — click a bar to open that row. Click a table column header to sort by it (ascending, then descending, then back to unsorted) for any sortable type. Click a view\'s chevron, or the + next to the view tabs, to expand its settings/add-view panel inline below the tabs.' },
  { title: 'Canvas', desc: 'An infinite, freeform board (.canvas file) for arranging notes, text cards, and images spatially and connecting them with arrows — pan by dragging the background (Shift+drag to box-select instead), scroll/pinch to zoom, drag a card\'s edge to draw a connection to another card. The grid-snap toolbar button (off by default) snaps cards to a grid when moved or resized.' },
  { title: 'Flowchart', desc: 'Shapes joined by arrows (.flow file). Add a shape from the toolbar, drag it to move, and drag the round handle on its right edge onto another shape to connect them. Connect mode draws an arrow from any drag, which is easier on touch. Double-click or press Enter to edit a shape\'s text or an arrow\'s label. Drag empty space to pan, pinch or Ctrl/⌘ + scroll to zoom. Exports to SVG or PNG.' },
  { title: 'Asset library', desc: 'Every image, video, audio and other file in the store on one page, opened from the grid button in the left ribbon or "Open asset library" in the command palette. Filter by type, folder or name; click a card to open the file. Upload adds files to the folder being browsed (needs Google sign-in).' },
  { title: 'General and game projects', desc: 'The store has one General space for overarching notes (ideas, standards, process) and any number of game projects. A project is its own object with a name, icon and description, not a folder: create, edit and delete projects on the Home page (house button in the left ribbon). The switcher at the top of the sidebar picks General or one project, and the file list, search, tags, graph, Codex and asset library then show only that space. Wikilinks work across spaces: link to a project note as [[Project name/Note]].' },
  { title: 'Codex', desc: 'A browsable list of world entries (characters, locations, factions, and so on) for the current space, opened from the book button in the left ribbon. An entry is a normal note with a "codex" property naming its kind; "New entry" creates one from the template for its kind under Codex/<Kind>. "Entry kinds" edits the kinds, their properties and their headings; a project can use the shared kinds or its own.' },
  { title: 'Timeline', desc: 'Events on tracks (.timeline file). "When" is free text (a year, a date, "Era 2, year 14") or empty. Tracks run in parallel, and a track can branch from an event on another track. Undated events are placed with "Happens after", which also orders events across tracks. An event can link to a note. Undo and redo with Ctrl/⌘ Z and Ctrl/⌘ Shift Z.' },
  { title: 'Song (MIDI editor)', desc: 'A .song file: sidebar + → New song. Add a pattern with + Piano, Drums, Synth or Bass and click its grid to add notes (drag right for a longer note, click a note to remove it). Click the timeline at the top to place the selected pattern as a block; drag a block to move it, drag its right edge to repeat it. A selected block has its own Repeat, Volume, Reverb and Transpose. Synth patterns share one sound: Wave, Attack, Release, Cutoff, Detune. Play song / Play pattern (Space), Loop, BPM. Record captures the microphone (the upload button loads an audio file instead); the take is saved as an audio file next to the song, and "To notes" turns a sung or hummed single-note melody into a piano pattern. The download button exports a .mid file.' },
  { title: 'Vector editor', desc: 'A node/edge graph-based drawing tool (.vec file) — every line is a strict connection between two point Vertices, so moving a point deforms every line touching it, and dropping a point onto a line binds it into that line instead of just sitting on top. Tools: Vertex (click to place, click an existing line to insert a point on it), Edge (click or drag between two spots to connect them; an empty spot gets a new point, and both points plus the line are one undo step), Polyline (click to chain points, click the start point or press Enter/Escape to finish), Draw (D: draw freehand; on release the stroke becomes ordinary points and lines in the current color and weight, its ends snap like any other point, and the Smoothing slider sets how many points it keeps), Eyedropper (click a line or a filled shape to copy its color), and Flood fill (click an enclosed shape to color it in — click an already-filled shape again to recolor it). The drawing tools sit in a rail down the left edge of the canvas (along the bottom on a phone); the bar above holds stroke color and weight, canvas background, snapping, zoom and export, and shows circle or text settings only while that tool or a selection of that kind is active. Select tool: drag a box to select points, drag anywhere inside the selection (or any selected point) to move the group, corner handles scale freely and the handles at the middle of each edge scale just that one axis, the handle above rotates, Alt+drag a point to pull just one of its lines free instead of the whole point. Nearby points/lines and shared axes highlight with a guide while dragging. Select 2+ points to Group them from the floating toolbar or with G (Shift+G or the Ungroup button to undo it); double-click a grouped point to edit it individually without breaking the group. Animation: the strip under the canvas holds the frames. + Frame adds an empty frame after the current one, Duplicate adds a copy to change slightly, the arrows reorder, and , and . step back and forward. Play loops the frames at the fps you set. Onion skin shows the previous frame faintly (and the next one fainter and dashed) behind the one being edited. Layers, canvas background, snap axes and reference images are shared by all frames. Export compiles the current frame straight to a standalone SVG file, or a PNG. Moving the view: drag with the Pan tool (H), hold Space and drag, use the middle mouse button, or on a touch screen drag with two fingers and pinch to zoom with any tool selected; in View mode a plain drag pans.' },
  { title: 'Bookmarks', desc: 'Star any note or file to pin it in the Bookmarks panel for quick access.' },
  { title: 'Staying in sync', desc: 'The store re-syncs with Drive about every minute and whenever you return to the tab; the refresh button (activity bar, or the toolbar of a popped-out window) does it on demand. If a file was changed somewhere else while you were editing it, non-overlapping changes merge automatically; if they overlap, a banner offers Keep mine, Use theirs, or (notes) Keep both, which leaves <<<<<<< / ======= / >>>>>>> markers around the overlapping parts. Nothing is overwritten until you choose.' },
  { title: 'File tree: select, move, delete several', desc: 'The first row of the file tree is the store (or project) itself; drop anything on it to move it to the top level. To work on several items, ⌘/Ctrl-click or ⇧-click rows, or turn on Select mode (the checkbox button in the header) and tap them. The bar that appears has Move to… (pick a folder from a list, no dragging needed), Delete (one question, one Undo for all of them) and × to deselect.' },
  { title: 'Available offline', desc: 'Use a file or folder’s … menu to make it available offline. A folder is a live rule: files added beneath it are cached automatically and files moved out stop being covered. Offline edits stay on this device until you reconnect and sync; changed or deleted Drive files always ask you how to resolve the conflict.' },
  { title: 'Details sidebar', desc: 'The panel button at the right of a pane\'s header opens a sidebar for the active file with four tabs: Outline (click a heading to jump to it), Links (backlinks and outgoing links), Graph (the notes directly linked with this one; click a dot to open it) and Info (folder, dates, size, word count). On a phone it slides over from the right.' },
  { title: 'Tabs: pin, drag, restore', desc: 'A tab\'s ⋮ menu has Pin tab: pinned tabs move to the front, lose their close button and survive Close others / Close all. Drag a tab to reorder it or to move it into another pane\'s tab strip; drop it on the right half of a pane to split right, or on the bottom third to split down. Your panes, tabs and pins come back the next time you open the same store on this device.' },
  { title: 'Undo delete', desc: 'Deleting a file shows a "Deleted … Undo" bar for 10 seconds; Undo restores it from the Drive trash. Folders still ask for confirmation first (and can also be undone). After the bar is gone, the item is still in your Google Drive trash.' },
  { title: 'Theme', desc: 'The palette button at the bottom of the sidebar switches between System (follows your device), Light and Dark, above the accent color.' },
  { title: 'Export', desc: 'Tools → Export as ZIP downloads every file in the store as one ZIP with its folders (the versions saved in Drive). In the vector editor, the image button next to the SVG download exports a PNG at 2× size.' },
  { title: 'Daily notes', desc: 'Alt D (or "Open today\'s daily note" in the command palette) opens Daily Notes/YYYY-MM-DD at the top of the store, creating the folder and the note the first time. Type /daily in any note to link to today\'s note.' },
  { title: 'Command palette & quick switcher', desc: '⌘/Ctrl K for commands (new note, split pane, toggle sidebar, etc), ⌘/Ctrl O to jump straight to a note by name.' },
  { title: 'Images & files', desc: 'Open in their own tab just like notes — video/audio get inline players, other files get a download link — rather than a new browser tab.' },
  { title: 'Graph view', desc: 'The network icon in the activity bar (or ⌘/Ctrl K → "Open graph view") opens the graph as its own tab, right alongside your notes — split it, close it, or Cmd-click to open it in a new tab like any note. Drag nodes, scroll or pinch to zoom, hover to see a note\'s connections, and click a node to jump straight to it. The graph fits itself to the pane until you pan or zoom; the buttons in the bottom-left corner zoom, reset to 100% and fit again. Nodes are grey, the open note uses your accent color, and names appear as you zoom in. The sliders icon opens a settings panel over the graph (a sheet from the bottom on a phone) with Filters (including a Tags toggle that adds every tag as its own node — click one to filter the sidebar search by that tag — and a Local graph toggle with a depth slider, showing just the notes connected to the one you had open), Groups (color notes matching text in their name), and Forces (repel/link/distance/center).' },
  { title: 'Version & updates', desc: 'The current version shows in the bottom-right status bar. When a new build has finished downloading in the background, that spot switches to an "Update available" link — click it to reload and switch to the new version whenever you\'re ready (never happens automatically mid-session).' },
  { title: 'Frontmatter autocomplete', desc: 'With your cursor inside a note\'s frontmatter, an empty line suggests property names and a value suggests that property\'s options. Picking some values (e.g. type: game) auto-adds the properties that value implies. Fully customizable from the sliders icon in the sidebar footer — add/remove properties, edit their value list, and edit which properties a value adds.' },
  { title: 'Compile to XML', desc: 'The braces icon in the activity bar bundles a slice of your vault\'s notes into one XML document for pasting into an LLM chat for mass editing. Pick folders/notes to include or exclude (autocomplete included; leave Includes empty for the whole vault), Compile, then copy or download — the output ships with the exact reply format the LLM needs to follow. Paste or upload its XML reply back into the same panel\'s Apply section to write the changes to the store; a file only gets written if every one of its changes matches uniquely, and any file with unsaved edits open in an editor is skipped rather than overwritten.' }
];


function HelpModal({ onClose }) {
  const [tab, setTab] = useState('shortcuts');
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal help-modal" onClick={(e) => e.stopPropagation()}>
        <div className="help-modal-header">
          <h3>Help</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close help">
            <IconX size={16} />
          </button>
        </div>
        <div className="help-modal-tabs">
          <button className={`help-tab ${tab === 'shortcuts' ? 'active' : ''}`} onClick={() => setTab('shortcuts')}>
            Shortcuts
          </button>
          <button className={`help-tab ${tab === 'markdown' ? 'active' : ''}`} onClick={() => setTab('markdown')}>
            Markdown syntax
          </button>
          <button className={`help-tab ${tab === 'features' ? 'active' : ''}`} onClick={() => setTab('features')}>
            Features
          </button>
        </div>
        <div className="help-modal-body">
          {tab === 'shortcuts' && (
            <div className="help-rows">
              {HELP_SHORTCUTS.map((s) => (
                <div className="help-row" key={s.keys}>
                  <code className="help-row-key">{s.keys}</code>
                  <span className="help-row-desc">{s.desc}</span>
                </div>
              ))}
            </div>
          )}
          {tab === 'markdown' && (
            <div className="help-rows">
              {HELP_MARKDOWN.map((s) => (
                <div className="help-row" key={s.syntax}>
                  <code className="help-row-key help-row-syntax">{s.syntax}</code>
                  <span className="help-row-desc">{s.desc}</span>
                </div>
              ))}
            </div>
          )}
          {tab === 'features' && (
            <div className="help-rows">
              {HELP_FEATURES.map((f) => (
                <div className="help-row help-row-feature" key={f.title}>
                  <span className="help-row-title">{f.title}</span>
                  <span className="help-row-desc">{f.desc}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export { HELP_SHORTCUTS, HELP_MARKDOWN, HELP_FEATURES, HelpModal };
