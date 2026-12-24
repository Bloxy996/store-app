// ---------------------------------------------------------------------------
// Compile / Apply — bundles a chosen slice of the vault's .md notes into one
// XML blob for pasting into an LLM conversation, and parses the matching
// `<update>/<change>` XML an LLM replies with back into concrete
// search/replace edits. Pure logic only (no Drive calls, no React) so the
// matching/parsing rules can be reasoned about — and, if this project ever
// adds tests, tested — independent of the panel UI or Drive I/O.
// ---------------------------------------------------------------------------

// The example in the spec uses "vault" as the root segment regardless of
// the Drive folder's real name — every compiled/applied path is rooted at
// this fixed label rather than `folder.name`, so a compiled XML file stays
// valid if the same vault is ever reconnected under a different Drive
// folder name.
const VAULT_ROOT_LABEL = 'vault';

// Walks buildVaultTree's output once into two flat lookup lists: every
// folder's id + full path, and every note (.md) file's id + full path.
// Both include/exclude lists, the apply-XML importer's path->id
// resolution, and create/delete's path->folder-id resolution are all built
// from this same single walk rather than several separate ones.
function flattenVaultTree(tree) {
  const folders = []; // { id, path }
  const files = []; // { id, path }
  const nodes = []; // every file, whatever its kind: { id, path, name, kind, doc, parentId }
  const walk = (list, prefix, parentId) => {
    list.forEach((node) => {
      const path = `${prefix}/${node.name}`;
      if (node.type === 'folder') {
        folders.push({ id: node.id, path, parentId });
        walk(node.children || [], path, node.id);
      } else {
        nodes.push({ id: node.id, path, name: node.name, kind: node.kind, doc: node.doc, parentId });
        if (node.kind === 'note') files.push({ id: node.id, path });
      }
    });
  };
  walk(tree || [], VAULT_ROOT_LABEL, null);
  return { folders, files, nodes };
}

// Resolves a folder path (e.g. from splitNotePath below) to a Drive folder
// id — the vault root label itself resolves to `rootFolderId` (a top-level
// note's "parent folder" is the vault root, which isn't in `folders`
// itself since flattenVaultTree only walks children of the root). Returns
// null if the path doesn't match any existing folder — callers treat that
// as "create the folder first" rather than guessing/auto-creating one.
function folderIdForPath(folders, rootFolderId, folderPath) {
  if (folderPath === VAULT_ROOT_LABEL) return rootFolderId;
  return folders.find((f) => f.path === folderPath)?.id ?? null;
}

// Splits a full note path into its parent folder's path and the note's own
// raw name (`driveCreateFile` accepts the name with or without the `.md`
// suffix, so this doesn't need to strip it).
function splitNotePath(path) {
  const idx = path.lastIndexOf('/');
  return { parentPath: path.slice(0, idx), rawName: path.slice(idx + 1) };
}

// True if `path` is exactly `prefix` or nested under it (`prefix/...`) —
// the shared "does this include/exclude entry cover this file" rule for
// both folder and file entries (a file entry only ever matches itself).
function pathCoveredBy(path, prefix) {
  return path === prefix || path.startsWith(`${prefix}/`);
}

// Resolves the include/exclude lists (arrays of path strings, each either a
// folder or a file path picked from the autocomplete) against the vault
// tree into the concrete list of note files to compile. Empty `includes`
// means "everything in the vault" per the original request.
function resolveIncludedFiles(tree, includes, excludes) {
  const { files } = flattenVaultTree(tree);
  const included = !includes.length ? files : files.filter((f) => includes.some((inc) => pathCoveredBy(f.path, inc)));
  return included.filter((f) => !excludes.some((exc) => pathCoveredBy(f.path, exc)));
}

// Minimal XML-attribute escaping — file content itself goes inside a CDATA
// section (see buildCompiledXml) so it never needs entity-escaping and stays
// byte-for-byte round-trippable; only the `path="..."` attribute value
// needs this.
function escapeXmlAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

// The exact mass-editing output format from the original request, shipped
// alongside the compiled document so pasting one blob into Claude gives it
// both the content and the instructions for how to reply.
const APPLY_FORMAT_PROMPT = `You are a mass-editing assistant. You must output your changes using the following strict XML format.

To edit an existing note, use <update> with one or more <change> blocks. Do not output the entire file — only the lines that change.
CRITICAL: Inside the <search> block, you MUST include at least two lines of unchanged text before and after the line(s) you are changing to ensure the match is 100% unique within the file.
<update path="vault/Projects/App.md">
  <change>
    <search>
    [Exact unique lines to find]
    </search>
    <replace>
    [Exact lines to replace them with]
    </replace>
  </change>
</update>

To create a new note, use <create> with the note's full content as its text. The parent folder in the path must already exist in the vault — this does not create folders.
<create path="vault/Projects/New Note.md">
[Full markdown content of the new note]
</create>

To delete a note, use a self-closing <delete>.
<delete path="vault/Projects/Old Note.md" />

Any command with a path can also specify space="…" (use the id or name shown by the space list; omit to use the current space). Paths still start with vault/. Look up a file in that same space before changing it.

To add a spark (a one-line idea), use <spark>. One spark per line of text. Both attributes are optional: category is a path such as "Ideas/Bosses", tags is a comma-separated list.
<spark category="Ideas/Bosses" tags="combat,later">
[One line of text per spark]
</spark>

To rename a file or folder, use <rename>. "to" is the new name only, not a path; a file keeps its extension. Links written to the old name are not rewritten for you: update the notes that hold them as well.
<rename path="vault/Projects/Old Name.md" to="New Name" />

To move a file or folder, "to" is an existing destination folder's path (vault for its root). For a move between spaces, use space for the source and to-space for the destination.
<move space="Drafts" path="vault/Note.md" to-space="General" to="vault/Projects" />

To make a new, empty folder, use <folder>. Its parent must exist; folders are made before notes, so a note can be created in one made in the same reply.
<folder path="vault/Projects/New Folder" />

To set one property (frontmatter) of a note without quoting its text, use <property>. An empty value removes the property.
<property path="vault/Projects/App.md" key="category" value="Info" />

To change an existing spark, use <edit-spark> with its id. Specify only changed fields: category; tags, links (vault file references), or images (vault image references), each a comma-separated replacement list (empty clears it); or the new line of text in the body. Use a self-closing tag to leave text unchanged.
<edit-spark id="abc123" category="Ideas/Bosses" tags="combat" links="vault/Projects/Boss.md">New text of the spark</edit-spark>
Reorder spark categories with <reorder-spark-categories order="Ideas,References" /> or a <reorder-spark-categories> block with one full category path per line. List siblings in the desired order.

To make or change a spark sort (sparks of some categories, kept ordered by similarity), use <sort> with its name, category paths and kinds (text, image, audio, video), each a comma-separated list. An existing name is changed. <delete-sort> removes a sort, not its sparks.
<sort name="Boss ideas" categories="Ideas/Bosses" kinds="text" />
<delete-sort name="Boss ideas" />

To delete a spark, use <delete-spark> with its id.
<delete-spark id="abc123" />

To add a word to the spelling dictionary, use <dictionary>.
<dictionary word="Zorgon" />

Databases (.base files) are changed by row, column and view, never with <update>. Read the database first with <lookup name="read" path="…" />: it lists the columns, views and row ids.
To add a row, use <row> with one "Column: value" line per cell you fill. To change a row, give its id and only the cells that change; an empty value empties the cell. A date is YYYY-MM-DD, a checkbox is yes or no, and multi-select and attachment cells take comma-separated lists (use vault paths or file ids for attachments). A select value that is not yet an option becomes one.
<row path="vault/Projects/Tasks.base">
Name: Write the intro
Status: In progress
</row>
<row path="vault/Projects/Tasks.base" id="row_ab12cd">
Status: Done
</row>

To delete a row, use <delete-row> with its id.
<delete-row path="vault/Projects/Tasks.base" id="row_ab12cd" />

To add a column, use <column> with a name and a type: text, text_multiline, number_int, number_float, select, multi_select, date, checkbox, url, image, video, audio or file. For a column that exists, "options" adds options to a select column and "to" renames it.
<column path="vault/Projects/Tasks.base" name="Priority" type="select" options="Low, High" />
<column path="vault/Projects/Tasks.base" name="Priority" to="Urgency" />

Add or change a database view with <view path="…" name="…" kind="table|board|gallery|calendar|chart|timeline" />. Name an existing view by id or unique name; to renames it and active="yes|no" selects or deselects it. Settings: group-by (select, for board/chart), cover (image, for gallery), date (for calendar), start and end (date columns, for timeline), value (number, for chart), aggregate="count|sum|average", chart="bar|line|pie". Column settings take a column id/name or "none". <delete-view path="…" name="…" /> removes a view, except the last.

To make a new database, use an empty <create> whose path ends in .base. It starts with one text column, Name; add the others with <column>, then the rows, in the same reply.
<create path="vault/Projects/Tasks.base"></create>

Boards (.canvas) and flowcharts (.flow) are changed by card and arrow, never with <update>. Read the file first with <lookup name="read" path="…" />: it lists each card with its id and each arrow.
To add a card, use <card> with its text, or use a self-closing <card> with file="vault/…" (or file id) or url="https://…". Optional x, y, width, height and color apply to any card; otherwise the app places it. Color is hex, red, orange, yellow, green, blue, purple, or none. "after" names an existing card (id or whole text), placing the new card beside it with an arrow; "label" labels that arrow. "shape" is card, rect, round, diamond, ellipse or note.
<card path="vault/Design/Loop.canvas" shape="round">Start</card>
<card path="vault/Design/Loop.canvas" after="Start" shape="diamond" label="then">Is the player alive?</card>

To change a card, give its id and only the changed fields. Keep its type: text/shape for text cards, file for file cards, url for link cards, label for group cards. Use a self-closing <card> to leave its text unchanged.
<card path="vault/Design/Loop.canvas" id="node-abc-1">New text</card>

To delete a card and its arrows, use <delete-card>.
<delete-card path="vault/Design/Loop.canvas" id="node-abc-1" />

To add an arrow between two cards, or change its label, use <arrow>; to remove one, <delete-arrow>. "from" and "to" are card ids, or the whole text of a card.
<arrow path="vault/Design/Loop.canvas" from="node-abc-1" to="node-abc-2" label="yes" />
<delete-arrow path="vault/Design/Loop.canvas" from="node-abc-1" to="node-abc-2" />

To make a new board or flowchart, use an empty <create> whose path ends in .canvas, then add its cards in the same reply; give the cards shapes for a flowchart.
<create path="vault/Design/Loop.canvas"></create>

Timelines are changed by event and track, never with <update>. A timeline is a .timeline file, or the built-in Timeline page of this space, whose path is always vault/Timeline.builtin. Read it first with <lookup name="read" path="…" />: it lists each track and event with its id.
To add an event, use <event> with a title; its text is the event's note and may be empty. "when" is the date as free text ("1042", "2024-03-05", "Era 2, year 14"). "after" names the events it follows (ids, or the whole title of an event added earlier in the same reply), separated by commas. "track" is a track's name or id; left out, the event goes on the track of the event it follows, else the first track. "link" is the name of a note the event opens.
<event path="vault/Timeline.builtin" title="The king dies" when="1042" track="Main">Poisoned at the feast.</event>
<event path="vault/Timeline.builtin" title="The heir flees" after="The king dies"></event>

To change an event, give its id and only what changes; "none" as a value of when, after or link, or as the text, empties it.
<event path="vault/Timeline.builtin" id="ev-abc-1" when="1043"></event>

To delete an event, use <delete-event> with its id.
<delete-event path="vault/Timeline.builtin" id="ev-abc-1" />

To add a track, use <track> with a name; "from" names the event it branches off. For a track that exists, "to" renames it and "from" changes where it branches off ("none": nowhere).
<track path="vault/Timeline.builtin" name="The heir" from="The king dies" />
<track path="vault/Timeline.builtin" name="The heir" to="Exile" />
<delete-track path="vault/Timeline.builtin" name="Exile" /> deletes a track by id or unique name and deletes its events. The last track cannot be deleted.

To make a new timeline file, use an empty <create> whose path ends in .timeline, then add its tracks and events in the same reply. The built-in timeline is never created; it is always there.
<create path="vault/Story/War.timeline"></create>

For vector drawings (.vec), read the element ids first, or use an empty <create> for a new drawing. Use <vec-canvas path="…" width="800" height="600" background="#ffffff" title="Sketch" /> for canvas settings. Use <vec-shape path="…" kind="line|polyline|polygon|rect|circle|text" /> to draw, or give id instead of kind to edit an existing element. Lines, polylines and polygons take points="x1,y1;x2,y2;…"; rectangles and text take x, y, width, height; circles take center x, y and radius r. Use color (hex), thickness and fill ("none" clears it); for text use font-size, align="left|center|right", valign="top|middle|bottom" and the body as text. Self-close to leave text unchanged. <vec-delete path="…" id="…" /> removes a vector element.

For songs (.song), read the score first, or use an empty <create> for a new song. <song path="…" bpm="120" lanes="4" wave="sine" /> changes song settings (also attack/release in seconds, cutoff in Hz, detune in cents). <pattern path="…" name="Hook" instrument="piano|drums|synth|bass" bars="1">…</pattern> adds a pattern or changes it by id. Body lines are step len pitch [vel]; step starts at 1, there are 16 steps per bar, length is in steps, pitch is MIDI, a note like C4/F#3/Bb2, or a drum id. Self-close to leave notes unchanged; an empty paired body clears them. <clip path="…" pattern="Hook" lane="1" bar="1" /> places a pattern by id/unique name, or changes a clip by id. Lane and bar start at 1; repeat, volume, reverb and transpose are optional. <delete-pattern path="…" id="…" /> deletes it and its clips; <delete-clip path="…" id="…" /> only deletes that clip.`;

// `files`: [{ path, content }]. CDATA keeps every note's raw content
// (including its own literal `<`/`&`/wikilinks) safe without per-character
// escaping — the only thing that breaks CDATA is a literal `]]>`, handled
// by splitting it across two sections the way every CDATA-writer does.
function buildCompiledXml(files) {
  const body = files
    .map((f) => {
      const safeContent = f.content.replace(/]]>/g, ']]]]><![CDATA[>');
      return `  <file path="${escapeXmlAttr(f.path)}"><![CDATA[\n${safeContent}\n]]></file>`;
    })
    .join('\n');
  return `<documents>\n${body}\n</documents>`;
}

// Strips exactly one leading and one trailing newline-plus-indentation from
// a <search>/<replace> text node — the artifact of the block being
// pretty-printed on its own lines in the XML — while leaving every other
// byte (including internal indentation) untouched, since that's the actual
// file content being matched/inserted.
function trimXmlBlockText(text) {
  return (text || '').replace(/^\r?\n/, '').replace(/\r?\n[ \t]*$/, '');
}

// Parses an LLM's reply containing `<update>`, `<create>`, `<delete>`
// and/or `<spark>` blocks (see APPLY_FORMAT_PROMPT for the shape of each).
// The blocks may sit among ordinary prose and inside ``` fences, as a chat
// reply has them. Returns { updates, creates, deletes, sparks, prose,
// parseError }:
//   - `updates`: [{ path, changes: [{ search, replace }] }]
//   - `creates`: [{ path, content }]
//   - `deletes`: [{ path }]
//   - `sparks`: [{ category, tags, text }] (text may hold several lines)
//   - `prose`: the reply with the blocks taken out
// No blocks at all sets `parseError` instead of throwing, since this is
// user-pasted/uploaded input, not trusted data.
// Where `<tag ...>body</tag>` blocks sit in `text`, for the given tag names:
// [{ tag, attrs, body, start, end }]. A closing tag inside a CDATA section
// is content, not the end. Walks forward only (a block with no closing tag,
// as in a reply cut off mid-command, is skipped), so a long reply can't
// stall the way one backtracking regex over the whole block did.
// A tag's attributes: a ">" inside a quoted value (label="score > 10") does not end the tag.
// A quote only opens a value right after "=", so a stray apostrophe cannot run on into the next command.
const ATTRS = `(?:=\\s*"[^"]*"|=\\s*'[^']*'|[^>])`;
function findBlocks(text, names, selfClosing = []) {
  const open = new RegExp(`<!\\[CDATA\\[|<(${names.join('|')})(?=[\\s/>])(${ATTRS}*)>`, 'g');
  const out = [];
  let m;
  while ((m = open.exec(text))) {
    if (!m[1]) {
      const end = text.indexOf(']]>', open.lastIndex);
      if (end < 0) break;
      open.lastIndex = end + 3;
      continue;
    }
    if (m[2].trimEnd().endsWith('/')) {
      if (selfClosing.includes(m[1])) out.push({ tag: m[1], attrs: m[2], body: null, start: m.index, end: open.lastIndex });
      continue;
    }
    if (m[1] === 'reorder-spark-categories' && [...m[2].matchAll(ATTRIBUTE_RE)].some((attr) => attr[1] === 'order')) continue;
    const close = new RegExp(`<!\\[CDATA\\[|<\\/${m[1]}\\s*>`, 'g');
    close.lastIndex = open.lastIndex;
    let c;
    while ((c = close.exec(text)) && c[0] === '<![CDATA[') {
      const cdataEnd = text.indexOf(']]>', close.lastIndex);
      if (cdataEnd < 0) { c = null; break; }
      close.lastIndex = cdataEnd + 3;
    }
    if (!c) continue;
    out.push({ tag: m[1], attrs: m[2], body: text.slice(open.lastIndex, c.index), start: m.index, end: close.lastIndex });
    open.lastIndex = close.lastIndex;
  }
  return out;
}

// The single-tag commands: [tag, attributes]. Parsed into `actions` as { type, ...attributes }.
const ACTION_TAGS = [
  ['rename', ['path', 'to']],
  ['move', ['path', 'to', 'to-space']],
  ['folder', ['path']],
  ['property', ['path', 'key', 'value']],
  ['delete-spark', ['id']],
  ['sort', ['name', 'categories', 'kinds']],
  ['delete-sort', ['name']],
  ['reorder-spark-categories', ['order']],
  ['dictionary', ['word']],
  ['delete-row', ['path', 'id']],
  ['column', ['path', 'name', 'type', 'options', 'to']],
  ['view', ['path', 'name', 'kind', 'group-by', 'cover', 'date', 'start', 'end', 'value', 'aggregate', 'chart', 'to', 'active']],
  ['delete-view', ['path', 'name']],
  ['delete-card', ['path', 'id']],
  ['arrow', ['path', 'from', 'to', 'label']],
  ['delete-arrow', ['path', 'from', 'to']],
  ['delete-event', ['path', 'id']],
  ['track', ['path', 'name', 'from', 'to']],
  ['delete-track', ['path', 'name']],
  ['vec-canvas', ['path', 'width', 'height', 'background', 'title']],
  ['vec-delete', ['path', 'id']],
  ['song', ['path', 'bpm', 'lanes', 'wave', 'attack', 'release', 'cutoff', 'detune']],
  ['delete-pattern', ['path', 'id']],
  ['clip', ['path', 'id', 'pattern', 'lane', 'bar', 'repeat', 'volume', 'reverb', 'transpose']],
  ['delete-clip', ['path', 'id']]
];
// Commands with a text body: [tag, attributes]. Parsed into `actions` as { type, ...attributes, body }.
const BODY_TAGS = [
  ['row', ['path', 'id']],
  ['card', ['path', 'id', 'shape', 'after', 'label', 'x', 'y', 'width', 'height', 'color', 'file', 'url']],
  ['event', ['path', 'id', 'title', 'when', 'after', 'track', 'link']],
  ['vec-shape', ['path', 'id', 'kind', 'x', 'y', 'width', 'height', 'r', 'points', 'color', 'thickness', 'fill', 'font-size', 'align', 'valign']],
  ['pattern', ['path', 'id', 'name', 'instrument', 'bars']]
];
const ACTION_RE = new RegExp(`<(delete|${ACTION_TAGS.map((t) => t[0]).join('|')})(?=[\\s/>])(${ATTRS}*)>(?:\\s*<\\/\\1\\s*>)?`, 'g');
const ATTRIBUTE_RE = /(?:^|\s+)([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const camelCase = (name) => name.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
const commaList = (s) => s.split(',').map((t) => t.trim()).filter(Boolean);

function actionAttributes(values, names, tag) {
  const fields = names.includes('path') ? [...names, 'space'] : names;
  return Object.fromEntries(fields.map((name) => {
    const key = name === 'type' ? 'kind' : camelCase(name);
    const fallback = ((tag === 'card' && name === 'label') || (tag === 'vec-canvas' && name === 'title')) ? null : '';
    return [key, values.get(name) ?? values.get(key) ?? fallback];
  }));
}

function decodeXmlText(s) {
  return String(s)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

// A block's text: CDATA sections are taken literally; anything else has
// the five XML entities decoded. Raw `<` and `&` (which a strict XML
// parser would reject) pass through, since models rarely escape them.
function xmlBlockText(raw) {
  if (raw == null) return '';
  let out = '';
  let last = 0;
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>/g;
  let m;
  while ((m = re.exec(raw))) {
    out += decodeXmlText(raw.slice(last, m.index)) + m[1];
    last = m.index + m[0].length;
  }
  return trimXmlBlockText(out + decodeXmlText(raw.slice(last)));
}

function parseApplyXml(xmlText) {
  // XML comments are dropped (a commented-out command must not run); CDATA is kept as is.
  const text = String(xmlText || '').replace(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->/g, (m) => (m.startsWith('<!--') ? '' : m));
  const updates = [];
  const creates = [];
  const deletes = [];
  const sparks = [];
  const actions = [];
  let prose = '';
  let last = 0;
  const optionalBody = ['create', 'edit-spark', 'reorder-spark-categories', 'card', 'event', 'vec-shape', 'pattern'];
  const blocks = findBlocks(text, ['update', 'create', 'spark', 'edit-spark', 'reorder-spark-categories', ...BODY_TAGS.map((t) => t[0])], optionalBody);
  // A <delete> is its own tag; one written inside another block is that block's content.
  // Nor is one inside a CDATA section, closed or cut off: that is quoted text.
  const cdata = [...text.matchAll(/<!\[CDATA\[[\s\S]*?(?:\]\]>|$)/g)].map((c) => ({ start: c.index, end: c.index + c[0].length }));
  const outside = (m) => ![...blocks, ...cdata].some((b) => m.index >= b.start && m.index < b.end);
  for (const m of text.matchAll(ACTION_RE)) {
    if (outside(m)) blocks.push({ tag: m[1], attrs: m[2], body: '', start: m.index, end: m.index + m[0].length });
  }
  blocks.sort((a, b) => a.start - b.start);
  for (const { tag, attrs, body, start, end } of blocks) {
    prose += text.slice(last, start);
    last = end;
    const values = new Map([...attrs.matchAll(ATTRIBUTE_RE)].map((m) => [m[1], decodeXmlText(m[2] ?? m[3])]));
    const get = (name) => values.get(name) ?? '';
    const scope = () => ({ path: get('path'), space: get('space') });
    const optionalList = (name) => values.has(name) ? commaList(get(name)) : null;
    if (tag === 'delete') deletes.push(scope());
    else if (tag === 'create') creates.push({ ...scope(), content: xmlBlockText(body) });
    else if (tag === 'edit-spark') {
      const newText = xmlBlockText(body).trim().split('\n')[0] || '';
      actions.push({
        type: tag,
        id: get('id'),
        // null = left as it is
        category: values.get('category') ?? null,
        tags: optionalList('tags'),
        links: optionalList('links'),
        images: optionalList('images'),
        ...(values.has('remove-images') ? { removeImages: optionalList('remove-images') } : {}),
        text: newText || null
      });
    } else if (tag === 'reorder-spark-categories') {
      actions.push({ type: tag, order: values.has('order') ? commaList(get('order')) : xmlBlockText(body).split('\n').map((s) => s.trim()).filter(Boolean) });
    } else if (ACTION_TAGS.some((t) => t[0] === tag)) {
      actions.push({ type: tag, ...actionAttributes(values, ACTION_TAGS.find((t) => t[0] === tag)[1], tag) });
    } else if (BODY_TAGS.some((t) => t[0] === tag)) {
      actions.push({ type: tag, body: body == null && tag !== 'event' ? null : xmlBlockText(body).trim(), ...actionAttributes(values, BODY_TAGS.find((t) => t[0] === tag)[1], tag) });
    } else if (tag === 'spark') {
      sparks.push({
        category: get('category'),
        tags: commaList(get('tags')),
        text: xmlBlockText(body).trim()
      });
    } else {
      const changes = findBlocks(body, ['change']).map((c) => {
        const parts = findBlocks(c.body, ['search', 'replace']);
        const part = (name) => xmlBlockText(parts.find((x) => x.tag === name)?.body ?? '');
        // A <replace> that opens but never closes is an incomplete edit, not
        // "replace with nothing": drop the search so Apply rejects the change.
        const unclosed = /<replace\b(?![^>]*\/>)/.test(c.body) && !parts.some((x) => x.tag === 'replace');
        return { search: unclosed ? '' : part('search'), replace: part('replace') };
      });
      updates.push({ ...scope(), changes });
    }
  }
  prose += text.slice(last);
  // Fences left empty once their block was lifted out.
  prose = prose.replace(/```[a-z]*\s*```/gi, '').replace(/\n{3,}/g, '\n\n').trim();
  const found = updates.length + creates.length + deletes.length + sparks.length + actions.length;
  return {
    updates,
    creates,
    deletes,
    sparks,
    actions,
    prose,
    parseError: found ? null : 'No <update>, <create>, <delete>, <spark> or other command blocks found in this text.'
  };
}

// Applies one update's changes to `content` in order, left to right,
// requiring each `search` to match exactly once (per the format prompt's
// own uniqueness requirement) — 0 or 2+ matches is reported rather than
// guessed at, since silently picking a match would risk editing the wrong
// occurrence. Later changes in the same file see earlier changes' output,
// so multiple edits to one file compose correctly even when a later
// search string only exists after an earlier replace runs.
function applyFileChanges(content, changes) {
  let next = content;
  const results = [];
  changes.forEach((change, i) => {
    if (!change.search) {
      results.push({ index: i, status: 'empty_search' });
      return;
    }
    const count = next.split(change.search).length - 1;
    if (count === 0) {
      results.push({ index: i, status: 'not_found' });
    } else if (count > 1) {
      results.push({ index: i, status: 'ambiguous', count });
    } else {
      next = next.replace(change.search, () => change.replace);
      results.push({ index: i, status: 'applied' });
    }
  });
  return { content: next, results };
}

export {
  VAULT_ROOT_LABEL,
  flattenVaultTree,
  folderIdForPath,
  splitNotePath,
  resolveIncludedFiles,
  buildCompiledXml,
  parseApplyXml,
  applyFileChanges,
  APPLY_FORMAT_PROMPT
};
