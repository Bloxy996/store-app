


/* ============================================================================
 * VAULT — a markdown notebook that reads/writes .md files directly to and
 * from Google Drive. Architectural rule enforced throughout this file:
 *
 *   Note CONTENT is NEVER written to disk on this device. It lives only in
 *   React state / in-memory caches for as long as the browser tab is open,
 *   and is streamed to/from Drive over the REST API. IndexedDB is used
 *   exclusively as a *transient* cache for: (a) file metadata/modifiedTime,
 *   and (b) the derived wikilink graph — never for raw note bodies.
 *   Clearing IndexedDB never loses data, because Drive remains the single
 *   source of truth.
 *
 *   Images follow the same rule: only their metadata (id/name/modifiedTime)
 *   is cached in IndexedDB. Image bytes are fetched on demand (when actually
 *   viewed or embedded) and kept only as in-memory blob URLs for the current
 *   session — never persisted.
 *
 *   The in-memory full-text search / tag index (see useVaultIndex) is the
 *   same idea taken one step further: note bodies are held in a RAM-only
 *   Map (module scope, never IndexedDB) so full-text search works without
 *   ever touching disk. It's rebuilt from Drive every time the page loads.
 * ==========================================================================*/

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
// Base URL of the store backend (see server/README.md) — the frontend's
// only remaining direct network dependency for auth/Drive access. All
// Drive REST calls and the OAuth sign-in redirect go through this origin
// now; the frontend itself no longer calls googleapis.com or holds a
// Google token (see driveApi.js / hooks/useAuth.js).
const BACKEND_URL = import.meta.env.VITE_BACKEND_URL;

const API_KEY = import.meta.env.VITE_GOOGLE_API_KEY; // optional, used by Picker

const APP_ID = import.meta.env.VITE_GOOGLE_APP_ID; // optional, used by Picker

// NOTE on scope: drive.file only grants access to files the app itself
// creates (or individual files the user explicitly picks one-by-one).
// Selecting a *folder* via the Picker does NOT retroactively grant access
// to that folder's pre-existing contents — only to the folder resource
// itself and to anything the app subsequently creates inside it. Since this
// app needs to read and edit an existing vault of arbitrary pre-existing
// notes, that per-file model doesn't fit, so it requests the broader
// `drive` scope instead (full read/write across the user's Drive). This is
// a "restricted" scope: Google requires it to be added under OAuth consent
// screen -> Data Access -> Scopes, and — like drive.file — it only needs
// full app verification once you leave Testing mode / add non-test users.
//
// CLIENT_ID/DRIVE_SCOPE now live server-side only (server/src/config.js) —
// the OAuth redirect flow is initiated and completed by the backend, so
// the frontend has no more use for them. DRIVE_FILES_URL/DRIVE_UPLOAD_URL
// have moved the same way (server/src/driveClient.js); kept here only as
// the historical reference for what the backend's requests look like.


const DB_NAME = 'vault-cache-db';

const DB_VERSION = 3;

// Note bodies live in their own database: adding a store to DB_NAME would
// need a version bump, which an already-open tab running the previous
// build would block.
const BODIES_DB_NAME = 'vault-bodies-db';

const STORE_FILES = 'files'; // { id, name, modifiedTime, parents, mimeType, kind }  -- metadata only

const STORE_FOLDERS = 'folders'; // { id, name, parents } -- structure only, no content

const STORE_LINKS = 'links'; // { fileId, links: [{target, alias}], cachedAt } -- graph only

const STORE_META = 'meta'; // { key, value } -- app settings (vault folder id, bookmarks, etc.)

// { fileId, modifiedTime, content } -- every note's body as of that
// modifiedTime, so search/tags don't refetch the vault on each page load
// (hooks/useVaultIndex.js).
const STORE_BODIES = 'noteBodies';
const STORE_OFFLINE_NOTES = 'offlineNotes';
const STORE_OFFLINE_ASSETS = 'offlineAssets';


// How many Drive content requests run in parallel during a sync. Large
// vaults previously fetched every file's body one request at a time (a full
// network round-trip per file, strictly serialized) — that was the single
// biggest cause of "loading a big vault takes forever". Running several
// requests concurrently cuts wall-clock sync time roughly by this factor,
// while staying comfortably under Drive's per-user rate limits.
const FETCH_CONCURRENCY = 8;

// Background refresh (useVaultSync): re-sync on this interval, and also when
// the tab becomes visible again if the last sync is older than the gap.
const AUTO_SYNC_INTERVAL_MS = 60_000;
const AUTO_SYNC_FOCUS_GAP_MS = 20_000;


// Image files participate in the vault (sidebar, viewing, [[links]]) the
// same way notes do, but their bytes are only ever fetched on demand
// (viewing or embedding) — never during a sync — so a vault full of
// screenshots never adds to sync time.
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp']);

const IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/svg+xml',
  'image/bmp'
];


// Video/audio get their own kinds (dedicated <video>/<audio> embeds), and
// everything else with a real extension falls back to a generic 'file' kind
// (download/open chip). Anything left over — no extension, or a known text
// extension — is treated as a note, same as before this was generalized.
const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'ogv', 'mov', 'm4v']);

const VIDEO_MIME_TYPES = ['video/mp4', 'video/webm', 'video/ogg', 'video/quicktime'];

const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'ogg', 'oga', 'm4a', 'flac', 'aac']);

const AUDIO_MIME_TYPES = ['audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/mp4', 'audio/flac', 'audio/aac', 'audio/x-m4a'];

const NOTE_EXTENSIONS = new Set(['md', 'markdown', 'txt', '']);

// Databases (Notion-style tables) are stored as JSON, one object per file,
// under their own extension so classifyKind can tell them apart from a
// plain note at a glance. Content still round-trips through the exact same
// "text file on Drive, debounced-save" pipeline notes use — only the shape
// of the JSON and the pane that renders it differ.
const DATABASE_EXTENSIONS = new Set(['base']);

// Canvas boards (Obsidian-style infinite canvas) are stored the same way
// databases are — JSON, one object per file — under their own extension so
// classifyKind can tell them apart. See the Canvas section below (search
// "CANVAS BOARD") for the node/edge schema and the CanvasView renderer.
const CANVAS_EXTENSIONS = new Set(['canvas']);

// Vector art documents (the topological Vertex/Edge graph editor) — same
// "JSON, one object per file, own extension" convention as Canvas/Database.
// See vectorState.js's header comment for the schema and VectorEditorView
// for the renderer.
const VECTOR_EXTENSIONS = new Set(['vec']);


function fileExtension(name) {
  const m = /\.([a-z0-9]+)$/i.exec(name || '');
  return m ? m[1].toLowerCase() : '';
}


function isImageName(name) {
  return IMAGE_EXTENSIONS.has(fileExtension(name));
}


function isVideoName(name) {
  return VIDEO_EXTENSIONS.has(fileExtension(name));
}


function isAudioName(name) {
  return AUDIO_EXTENSIONS.has(fileExtension(name));
}


// True for any filename whose extension marks it as a non-note asset (i.e.
// it should keep its extension for [[link]] matching/display, the way image
// links always have). Notes (.md/.markdown/.txt/no extension) are the only
// names this returns false for.
// Flowcharts (.flow), whiteboards (.board) and timelines (.timeline): JSON
// documents like the kinds above. Schemas: features/flowchart/flowState.js,
// features/whiteboard/boardState.js, features/timeline/timelineState.js.
const PAGE_KIND_BY_EXTENSION = { flow: 'flowchart', board: 'whiteboard', timeline: 'timeline' };

function isAssetName(name) {
  return !NOTE_EXTENSIONS.has(fileExtension(name));
}


// Single source of truth for what a synced Drive file "is". Order matters:
// image/video/audio are checked first by extension+mimeType, then anything
// with a note-like extension (or no extension) is a note, and everything
// else is a generic file (pdf, zip, docx, whatever the user drops in).
function classifyKind(name, mimeType) {
  if (isImageName(name) || IMAGE_MIME_TYPES.includes(mimeType)) return 'image';
  if (isVideoName(name) || VIDEO_MIME_TYPES.includes(mimeType)) return 'video';
  if (isAudioName(name) || AUDIO_MIME_TYPES.includes(mimeType)) return 'audio';
  if (DATABASE_EXTENSIONS.has(fileExtension(name))) return 'database';
  if (CANVAS_EXTENSIONS.has(fileExtension(name))) return 'canvas';
  if (VECTOR_EXTENSIONS.has(fileExtension(name))) return 'vector';
  if (Object.hasOwn(PAGE_KIND_BY_EXTENSION, fileExtension(name))) return PAGE_KIND_BY_EXTENSION[fileExtension(name)];
  if (NOTE_EXTENSIONS.has(fileExtension(name)) || mimeType === 'text/markdown' || mimeType === 'text/plain') return 'note';
  return 'file';
}


// Kinds that open in the normal tabbed editor pane (vs. the standalone
// image/asset viewer). Notes, databases, canvases, and vector art docs are
// all "pages" — they get a tab, a title field, and live in the pane tree
// like any note.
function opensInEditorPane(kind) {
  return kind === 'note' || kind === 'database' || kind === 'canvas' || kind === 'vector' || kind === 'flowchart' || kind === 'whiteboard' || kind === 'timeline';
}

// File extension to use when a "page" kind is created or renamed without
// one — mirrors how notes always end up ".md".
function extensionForKind(kind) {
  if (kind === 'database') return 'base';
  if (kind === 'canvas') return 'canvas';
  if (kind === 'vector') return 'vec';
  if (kind === 'flowchart') return 'flow';
  if (kind === 'whiteboard') return 'board';
  if (kind === 'timeline') return 'timeline';
  return 'md';
}

const DAILY_NOTES_FOLDER = 'Daily Notes';

export { DAILY_NOTES_FOLDER, BACKEND_URL, API_KEY, APP_ID, DB_NAME, DB_VERSION, BODIES_DB_NAME, STORE_FILES, STORE_FOLDERS, STORE_LINKS, STORE_META, STORE_BODIES, STORE_OFFLINE_NOTES, STORE_OFFLINE_ASSETS, FETCH_CONCURRENCY, AUTO_SYNC_INTERVAL_MS, AUTO_SYNC_FOCUS_GAP_MS, IMAGE_EXTENSIONS, IMAGE_MIME_TYPES, VIDEO_EXTENSIONS, VIDEO_MIME_TYPES, AUDIO_EXTENSIONS, AUDIO_MIME_TYPES, NOTE_EXTENSIONS, DATABASE_EXTENSIONS, CANVAS_EXTENSIONS, VECTOR_EXTENSIONS, fileExtension, isImageName, isVideoName, isAudioName, isAssetName, classifyKind, opensInEditorPane, extensionForKind };


