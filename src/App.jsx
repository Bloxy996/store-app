import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { history } from '@codemirror/commands';

import { ActivityBar } from './components/ActivityBar.jsx';
import { ResizeHandle } from './components/ResizeHandle.jsx';
import { StatusBar } from './components/StatusBar.jsx';
import { useAppUpdate } from './hooks/useAppUpdate.js';
import { useClaudeUsageAlerts } from './hooks/useClaudeUsageAlerts.js';
import { IconAudio, IconBook, IconHome, IconTimeline, IconLibrary, IconListTree, IconCanvasKind, IconDatabase, IconEye, IconFilePlus, IconFolder, IconFolderPlus, IconGraph, IconHelp, IconImage, IconLogOut, IconPanelLeft, IconRefresh, IconSearch, IconSettings, IconSplitHorizontal, IconSplitVertical, IconStar, IconTag, IconVectorKind, IconX, IconZap, IconMessage, IconPanelRight, IconCheckSquare } from './components/icons.jsx';
import { useAccentColor } from './features/accent/accentColor.js';
import { useThemeMode } from './features/theme/themeMode.js';
import { BookmarksPanel } from './features/bookmarks/BookmarksPanel.jsx';
import { makeDefaultCanvasState, serializeCanvasState } from './features/canvas/canvasState.js';
import { makeDefaultDatabaseState, serializeDatabaseState } from './features/database/dbState.js';
import { makeDefaultVectorState, serializeVectorState } from './features/vector/vectorState.js';
import { GRAPH_PANE_FILE, GRAPH_PANE_FILE_ID } from './features/graph/graphPaneFile.js';
import { ASSET_LIBRARY_FILE, ASSET_LIBRARY_FILE_ID } from './features/assetlib/assetLibraryPaneFile.js';
import { newId } from './features/diagram/useDiagram.js';
import { BUILT_IN_TIMELINE, emptyTimeline, mergeTimelines, parseTimeline } from './features/timeline/timelineState.js';
import { CHAT_FILE, CHAT_FILE_ID, CODEX_FILE, CODEX_FILE_ID, HOME_FILE, HOME_FILE_ID, IMAGE_UTILITY_FILE, IMAGE_UTILITY_FILE_ID, SEGMENTS_FILE, SEGMENTS_FILE_ID, SETTINGS_FILE, SETTINGS_FILE_ID, SPARKS_FILE, SPARKS_FILE_ID, TIMELINE_FILE, TIMELINE_FILE_ID, NOTE_TASKS_FILE, NOTE_TASKS_FILE_ID } from './features/projects/workspacePaneFiles.js';
import { ScopeSwitcher } from './features/projects/ScopeSwitcher.jsx';
import { useWorkspace } from './hooks/useWorkspace.js';
import { CODEX_FOLDER_NAME, DRAFTS_FOLDER_NAME, DRAFTS_SCOPE, GENERAL_SCOPE, PROJECTS_FOLDER_NAME, buildScope, cleanKinds, cleanWords, codexEntryTemplate, codexKindsFor } from './lib/workspace.js';
import { mergeLocalTypes, schemaWithNoteTypes } from './lib/frontmatterSchema.js';
import { editFile, emptyFile, isFileEdit } from './lib/fileEdits.js';
import { VAULT_ROOT_LABEL, applyFileChanges, flattenVaultTree, folderIdForPath, parseApplyXml, splitNotePath } from './features/compile/compileVault.js';
import { OnboardingFlow, loadingStepProps } from './features/onboarding/OnboardingFlow.jsx';
import { ProxyFolderBrowser } from './features/onboarding/ProxyFolderBrowser.jsx';
import { PaneNode, collapseEmptyLeaves, findSplitNode, purgeFileFromTree } from './features/panes/PaneNode.jsx';
import { checkSaveConflict } from './lib/conflict.js';
import { PopoutNotePane } from './features/panes/PopoutNotePane.jsx';
import { PopoutWindow } from './features/panes/PopoutWindow.jsx';
import { SearchPanel } from './features/search/SearchPanel.jsx';
import { ExplorerPanel } from './features/sidebar/ExplorerPanel.jsx';
import { SparkQuickCapture, EMBED_SPARK } from './features/sparks/SparkQuickCapture.jsx';
import { LINK_PHONE, SparkLinkPhone } from './features/sparks/SparkLinkPhone.jsx';
import { useSparks } from './hooks/useSparks.js';
import { useTasks } from './hooks/useTasks.js';
import { useSpecialNotes } from './hooks/useSpecialNotes.js';
import { useSegments } from './hooks/useSegments.js';
import { useChats } from './hooks/useChats.js';
import { useSparkSimilarity } from './hooks/useSparkSimilarity.js';
import { useSparkSorts } from './hooks/useSparkSorts.js';
import { useSparkSearches } from './hooks/useSparkSearches.js';
import { useEmbeddingWarmup } from './hooks/useEmbeddingWarmup.js';
import { TagsPanel } from './features/tags/TagsPanel.jsx';
import { useBackendAuth, useProxyAuth } from './hooks/useAuth.js';
import { releaseImageUrlCache } from './hooks/useDriveImageUrl.js';
import { useVaultIndex } from './hooks/useVaultIndex.js';
import { useOfflineSync } from './hooks/useOfflineSync.js';
import { OfflineConflictsPanel } from './features/offline/OfflineConflictsPanel.jsx';

// Code-split: each of these is a full-screen modal/overlay that most
// sessions never open (in-app help, the Cmd+K palette). Loading
// them lazily keeps them out of the initial bundle a phone has to parse
// before it can show a single note — see CLAUDE.md "Mobile performance &
// bundle size" for the rest of the code-splitting rules this follows.
// (Graph view moved off this list — it's a real pane now, code-split via
// EditorContent.jsx's file.kind switch same as DatabaseView/CanvasView.)
const ToolsPanel = lazy(() => import('./features/tools/ToolsPanel.jsx').then((m) => ({ default: m.ToolsPanel })));
const PaletteModal = lazy(() => import('./features/palette/PaletteModal.jsx').then((m) => ({ default: m.PaletteModal })));
import { RightSidebar } from './features/rightbar/RightSidebar.jsx';
import { loadGraphSettings, saveGraphSettings } from './features/graph/graphSettings.js';
import { useFrontmatterSchema } from './hooks/useFrontmatterSchema.js';
import { buildVaultTree, useVaultSync } from './hooks/useVaultSync.js';
import { mapWithConcurrency } from './lib/concurrency.js';
import { SPARK_FOLDER_NAME, ideaNoteTemplate, mediaIds, mergeCategoryOrder, sparkNoteName, makeSparkId } from './lib/sparkStore.js';
import { SORT_KINDS } from './lib/sparkSorts.js';
import { rankMedia } from './lib/mediaSimilarity.js';
import { driveCreateFile, driveCreateFolder, driveGetFileBlob, driveGetFileContent, driveMoveItem, driveRenameItem, driveTrashItem, driveUntrashItem, driveUpdateFileContent, driveUploadBinary, isProxy, openFolderPicker } from './lib/driveApi.js';
import { LOCAL_TOKEN, LOCAL_VAULT_FOLDER } from './lib/localDrive.js';
import { idbGet, idbPut } from './lib/indexedDb.js';
import { resolveLinkTarget } from './lib/linkGraph.js';
import { extractTags, removeFrontmatterProperty, setFrontmatterProperty } from './lib/markdownParse.js';
import { parseNoteTasks, toggleMarkdownTask } from './lib/noteTasks.js';
import { moveTabInTree, moveTabToSplit, restorePaneTree, sortPinnedFirst, collectLeaves, findLeaf, getFirstLeaf, makeLeaf, makeTab, removeLeafFromTree, splitLeafInTree, updateLeaf, updateSplitSizes } from './lib/paneTree.js';
import { buildPagesIndex } from './lib/queryEngine.js';
import { STORE_META, classifyKind, extensionForKind, fileExtension, opensInEditorPane } from './lib/vaultConfig.js';


// The side dock's own panels, shown as tabs at its top.
const SIDE_TABS = [
  ['explorer', IconFilePlus, 'Files'],
  ['search', IconSearch, 'Search'],
  ['tags', IconTag, 'Tags'],
  ['bookmarks', IconStar, 'Bookmarks']
];
const LAYOUT_STORAGE_PREFIX = 'store_layout_';
const SCOPE_STORAGE_PREFIX = 'store_scope_';
// Tabs that aren't backed by a Drive file (CLAUDE.md 3.6).
const IDEAS_FOLDER_NAME = 'Ideas';
const SPARK_IMAGES_FOLDER = 'Spark images';
const IDEAS_INDEX_NOTE = '# Ideas index\n\nEvery idea note, newest first. Notes get here from the Sparks page ("Make note").\n\n```query\nTABLE status, topics\nFROM "Ideas"\nWHERE kind = "idea"\nSORT file.mtime DESC\n```\n';
const PSEUDO_FILE_IDS = new Set([GRAPH_PANE_FILE_ID, ASSET_LIBRARY_FILE_ID, HOME_FILE_ID, CODEX_FILE_ID, SPARKS_FILE_ID, CHAT_FILE_ID, SETTINGS_FILE_ID, TIMELINE_FILE_ID, SEGMENTS_FILE_ID, IMAGE_UTILITY_FILE_ID, NOTE_TASKS_FILE_ID]);
const DIAGRAM_SKELETONS = {
  timeline: { version: 1, tracks: [{ id: 'main', name: 'Main', from: '' }], events: [] },
  song: { version: 1, bpm: 110, lanes: 4, patterns: [], clips: [], recordings: [] }
};

export default function App() {
  useClaudeUsageAlerts();
  const { token: googleToken, authReady, signIn, signOut: signOutGoogle } = useBackendAuth();
  const { proxyToken, signInProxy, signOutProxy } = useProxyAuth();
  const [folder, setFolder] = useState(null);
  const storageType = folder?.type || 'local';
  const token = storageType === 'google' ? googleToken : storageType === 'proxy' ? proxyToken : LOCAL_TOKEN;
  const applyPickedFolderRef = useRef(null);
  const signOut = useCallback(() => {
    signOutGoogle();
    signOutProxy();
    applyPickedFolderRef.current?.(LOCAL_VAULT_FOLDER, 'local');
  }, [signOutGoogle, signOutProxy]);

  const [showProxyFolderPicker, setShowProxyFolderPicker] = useState(false);
  const [themeMode, setThemeMode] = useThemeMode();
  const [accentColor, setAccentColor] = useAccentColor(themeMode);
  const [folderRestoring, setFolderRestoring] = useState(true);
  const sync = useVaultSync(token, folder);
  const syncRef = useRef(sync);
  syncRef.current = sync;
  const offline = useOfflineSync(token, folder, sync);
  const appUpdate = useAppUpdate();
  const vaultIndex = useVaultIndex(token, sync.filesMeta);
  const sparks = useSparks(token, folder, sync);
  const taskList = useTasks(token, folder, sync, sparks.ensureStoreFolder);
  const specialNotesStore = useSpecialNotes(token, folder, sync, sparks.ensureStoreFolder);
  const segments = useSegments(token, folder, sync);
  const chats = useChats(token, folder, sync, sparks.ensureStoreFolder);
  const sparkSimilarity = useSparkSimilarity(sparks.sparks, token);
  const sparkSorts = useSparkSorts({ token, sparks: sparks.sparks, ready: sparks.loaded && !sparks.busy, storeId: folder?.id, internalFiles: sync.internalFiles, ensureStoreFolder: sparks.ensureStoreFolder });
  const sparkSearches = useSparkSearches({ token, sparks: sparks.sparks, ready: sparks.loaded && !sparks.busy, storeId: folder?.id, internalFiles: sync.internalFiles, ensureStoreFolder: sparks.ensureStoreFolder });
  const renameSparkCategoryPath = useCallback(
    async (from, to) => {
      await sparks.renameCategory(from, to);
      await sparkSorts.renameCategory(from, to);
      await sparkSearches.renameCategory(from, to);
    },
    [sparks.renameCategory, sparkSorts.renameCategory, sparkSearches.renameCategory]
  );
  useEmbeddingWarmup({ ready: !!token && sparks.loaded && vaultIndex.ready && sync.filesMeta.length + sparks.sparks.length > 0, files: sync.filesMeta, getBody: vaultIndex.getBody, bodiesVersion: vaultIndex.version, sparks: sparks.sparks, token, storeFolderId: sync.internalFolder?.id, internalFiles: sync.internalFiles });
  // General space vs. game projects (lib/workspace.js). The chosen scope is
  // remembered per vault; everything scope-aware reads `scope`.
  const workspaceStore = useWorkspace(token, folder, sync);
  const [scopeId, setScopeId] = useState(GENERAL_SCOPE);
  useEffect(() => {
    setScopeId((folder?.id && localStorage.getItem(`${SCOPE_STORAGE_PREFIX}${folder.id}`)) || GENERAL_SCOPE);
  }, [folder?.id]);
  const scope = useMemo(() => buildScope(scopeId, folder, sync.foldersMeta, sync.filesMeta), [scopeId, folder, sync.foldersMeta, sync.filesMeta]);
  const scopedLinkIndex = useMemo(() => ({ ...sync.linkIndex, records: sync.linkIndex.records.filter((r) => scope.fileIds.has(r.id)) }), [sync.linkIndex, scope.fileIds]);
  const [sparkFocusFileId, setSparkFocusFileId] = useState(null);
  // Set by the Tags panel: { tag } is a new object each click, so picking
  // the same tag twice still re-applies the filter.
  const [sparkTagRequest, setSparkTagRequest] = useState(null);
  // Import / Export asked Chat to open its "paste a reply" box.
  const [chatPasteRequest, setChatPasteRequest] = useState(false);

  // buffers: fileId -> { content, dirty, saving, loading, loadError,
  // modifiedTime }. modifiedTime is the Drive modifiedTime this buffer's
  // content was loaded from — see the stale-buffer effect below, which is
  // what it exists for.
  const [buffers, setBuffers] = useState({});
  const buffersRef = useRef({}); // latest buffers for async callbacks (saveNow's conflict check)
  buffersRef.current = buffers;
  const loadingFileIds = useRef(new Set());
  const saveTimers = useRef({});

  const [paneTree, setPaneTree] = useState(() => makeLeaf(null));
  const filesByIdRef = useRef(null);
  const ensureLoadedRef = useRef(null);
  const [detailsOpen, setDetailsOpen] = useState(() => localStorage.getItem('store_details_open') === '1' && window.innerWidth > 820);
  const [detailsWidth, setDetailsWidth] = useState(260);
  const [detailsTab, setDetailsTab] = useState('outline');
  // Linked and unlinked mentions under a note in reading view; off by default, the Details sidebar's Links tab lists them.
  const [showMentions, setShowMentions] = useState(() => localStorage.getItem('store_inline_mentions') === '1');
  const toggleMentions = useCallback((on) => {
    setShowMentions(on);
    try {
      localStorage.setItem('store_inline_mentions', on ? '1' : '0');
    } catch {
      // not persisted
    }
  }, []);
  const toggleDetails = useCallback(() => {
    setDetailsOpen((v) => {
      try {
        localStorage.setItem('store_details_open', v ? '0' : '1');
      } catch {
        // not persisted
      }
      return !v;
    });
  }, []);
  const openDetails = useCallback((tab) => {
    setDetailsTab(tab);
    setDetailsOpen(true);
    try {
      localStorage.setItem('store_details_open', '1');
    } catch {
      // not persisted
    }
  }, []);
  const [activePaneId, setActivePaneId] = useState(() => paneTree.id);
  // Notes currently displayed in their own detached browser window (see
  // features/panes/PopoutWindow.jsx) instead of a pane. Keyed by fileId,
  // not by tab/pane id — a popped-out note isn't part of the pane tree at
  // all while it's out, the same way a file can already be open in two
  // panes at once today (splitPane copies a tab's fileId into a new leaf),
  // both editing the exact same shared `buffers` entry.
  const [poppedOutFileIds, setPoppedOutFileIds] = useState(() => new Set());

  const [undoDelete, setUndoDelete] = useState(null); // { id, label, key } of the last deleted item, while its Undo toast shows
  const [activeSideView, setActiveSideView] = useState('explorer'); // one of SIDE_TABS, or 'tools'
  const [mobileDockOpen, setMobileDockOpen] = useState(false);
  const [quickSparkRequested, setQuickSparkRequested] = useState(false);
  const [imageUtilityRequested, setImageUtilityRequested] = useState(false);

  // Deep link for the Android home-screen widget's quick-capture button
  // (see android/README.md): opening `#/spark-quick-add` jumps straight to
  // the Sparks page with the capture form already open and focused. Runs
  // once folder/sync are ready so the page it's opening actually exists
  // (see the effects below `openSparksPage`). The hash stays until then:
  // clearing it before a Google sign-in redirect would lose the link.
  useEffect(() => {
    if (!folder || folderRestoring) return;
    if (window.location.hash === '#/spark-quick-add') setQuickSparkRequested(true);
    else if (window.location.hash === '#/image-utility') setImageUtilityRequested(true);
  }, [folder, folderRestoring]);
  const [sideDockWidth, setSideDockWidth] = useState(280);
  const [searchQuery, setSearchQuery] = useState('');
  const bookmarks = specialNotesStore.bookmarks;
  const bookmarkedFiles = useMemo(
    () => sync.filesMeta.filter((f) => bookmarks.has(f.id)).sort((a, b) => a.name.localeCompare(b.name)),
    [sync.filesMeta, bookmarks]
  );
  const toggleBookmark = specialNotesStore.toggleBookmark;
  // The notes Home and the Android companion treat as special: bookmarked
  // files plus the notes this device's offline rules cover. Offline rows are
  // published into `.store/special-notes.json`; bookmarks already live there.
  const specialHomeNotes = useMemo(() => {
    const byId = new Map();
    sync.filesMeta.forEach((file) => {
      const bookmarked = file.kind === 'note' && bookmarks.has(file.id);
      const isOffline = file.kind === 'note' && offline.offlineFileIds.has(file.id);
      if (!bookmarked && !isOffline) return;
      byId.set(file.id, { ...file, bookmarked, offline: isOffline });
    });
    return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [sync.filesMeta, bookmarks, offline.offlineFileIds]);
  const offlineMirrorKey = useMemo(
    () => JSON.stringify(specialHomeNotes.filter((f) => f.offline).map((f) => [f.id, f.name])),
    [specialHomeNotes]
  );
  const publishedOfflineMirrorRef = useRef('');
  useEffect(() => {
    if (!token || !folder?.id || !specialNotesStore.loaded || publishedOfflineMirrorRef.current === offlineMirrorKey) return undefined;
    const rows = JSON.parse(offlineMirrorKey).map(([id, name]) => ({ id, name }));
    const mirrorFileExists = sync.internalFiles.some((f) => f.name === 'special-notes.json');
    if (!rows.length && !mirrorFileExists) {
      publishedOfflineMirrorRef.current = offlineMirrorKey;
      return undefined;
    }
    const timer = setTimeout(() => {
      publishedOfflineMirrorRef.current = offlineMirrorKey;
      specialNotesStore.publishOfflineNotes(rows).catch(() => {
        publishedOfflineMirrorRef.current = '';
      });
    }, 800);
    return () => clearTimeout(timer);
  }, [token, folder?.id, specialNotesStore.loaded, specialNotesStore.publishOfflineNotes, offlineMirrorKey, sync.internalFiles]);
  const [paletteMode, setPaletteMode] = useState(null); // null | 'commands' | 'switcher'
  const [settingsTab, setSettingsTab] = useState('appearance'); // the Settings page's open section
  const [frontmatterSchema, setFrontmatterSchema] = useFrontmatterSchema();
  // Last real note that was active, tracked purely so opening the Graph
  // pane (which itself has no "note") can still center a local graph on
  // whatever you were actually looking at. Deliberately a ref, not state —
  // updated in a plain effect below, read straight off `.current` inside
  // `handlers` on whatever render happens to follow (handlers already
  // rebuilds on nearly every keystroke/tick, so this doesn't need its own
  // dependency wiring to stay fresh in practice).
  const lastNoteFileIdRef = useRef(null);
  // When the switcher is opened via the tab bar's "+" button, the next pick
  // should always open in a new tab — unlike ⌘O, which navigates the current
  // tab unless the user holds Cmd/Ctrl. Tracked as a ref (not state) since it
  // only needs to be read once, synchronously, when a pick is made.
  const paletteForceNewTabRef = useRef(false);

  // Restore the explicitly chosen storage space. Vault folders saved before
  // local-first startup have no type; they are preserved under a legacy key
  // but no longer decide where the app opens. Local storage is always the
  // default now, so nobody hits a sign-in wall first.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const rec = await idbGet(STORE_META, 'vaultFolder');
      const saved = rec?.value;
      if (cancelled) return;
      if (saved?.type) {
        setFolder(saved);
      } else {
        if (saved) idbPut(STORE_META, { key: 'legacyVaultFolder', value: saved });
        setFolder(LOCAL_VAULT_FOLDER);
        idbPut(STORE_META, { key: 'vaultFolder', value: LOCAL_VAULT_FOLDER });
      }
      setFolderRestoring(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Kick off a diff-sync whenever we have both a token and a folder.
  useEffect(() => {
    if (token && folder) sync.syncNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, folder?.id]);

  // Used for switching storage spaces. Resets editor + sync state so nothing
  // from the previous vault lingers on screen.
  const applyPickedFolder = useCallback(
    (picked, type = picked.type || 'google') => {
      const next = { ...picked, type };
      sync.resetVault();
      releaseImageUrlCache();
      setFolder(next);
      idbPut(STORE_META, { key: 'vaultFolder', value: next });
      setBuffers({});
      saveTimers.current = {};
      setPaneTree(makeLeaf(null));
      setActivePaneId((prev) => prev);
      setSearchQuery('');
      setMobileDockOpen(false);
      setActiveSideView('explorer');
    },
    [sync]
  );

  const pickGoogleFolder = useCallback(async () => {
    if (!googleToken) {
      signIn();
      return;
    }
    const picked = await openFolderPicker(googleToken);
    if (picked) applyPickedFolder(picked, 'google');
  }, [googleToken, signIn, applyPickedFolder]);

  // OAuth is a full-page redirect. When it was started from Settings → Store,
  // resume that flow by opening the Drive folder picker after the return.
  useEffect(() => {
    const startedAt = Number(localStorage.getItem('vault_connect_drive_intent'));
    if (!startedAt) return;
    if (!googleToken) return;
    localStorage.removeItem('vault_connect_drive_intent');
    if (Date.now() - startedAt < 10 * 60 * 1000) pickGoogleFolder();
  }, [googleToken, pickGoogleFolder]);

  const handlePickFolder = useCallback(async () => {
    if (storageType === 'proxy') {
      setShowProxyFolderPicker(true);
      return;
    }
    await pickGoogleFolder();
  }, [storageType, pickGoogleFolder]);

  const handleProxyFolderPicked = useCallback(
    (picked) => {
      setShowProxyFolderPicker(false);
      applyPickedFolder(picked, 'proxy');
    },
    [applyPickedFolder]
  );

  const connectProxy = useCallback(
    (url, secret) => {
      if (url && secret) signInProxy(url, secret);
      setShowProxyFolderPicker(true);
    },
    [signInProxy]
  );

  const useLocalStorage = useCallback(() => applyPickedFolder(LOCAL_VAULT_FOLDER, 'local'), [applyPickedFolder]);
  applyPickedFolderRef.current = applyPickedFolder;

  // Layout restore: the pane tree (splits, tabs, pins) is saved per vault
  // folder in localStorage and put back once that vault's file list is
  // known, minus tabs whose file is gone. Buffers load lazily below.
  const layoutRestoredFor = useRef(null);
  const [layoutReadyFor, setLayoutReadyFor] = useState(null); // same value as the ref, for effects that must run after the restore
  useEffect(() => {
    if (!folder?.id || !sync.cacheLoaded || layoutRestoredFor.current === folder.id) return;
    if (sync.filesMeta.length === 0) return; // file list not known yet
    layoutRestoredFor.current = folder.id;
    setLayoutReadyFor(folder.id);
    try {
      const saved = JSON.parse(localStorage.getItem(`${LAYOUT_STORAGE_PREFIX}${folder.id}`) || 'null');
      const ids = new Set(sync.filesMeta.map((f) => f.id));
      const restored = saved && restorePaneTree(saved.tree, (id) => ids.has(id));
      if (!restored) return;
      setPaneTree(restored);
      if (saved.activePaneId) setActivePaneId(saved.activePaneId);
    } catch {
      // Corrupt or unavailable storage: start with an empty layout.
    }
  }, [folder?.id, sync.cacheLoaded, sync.filesMeta]);
  useEffect(() => {
    if (!folder?.id || layoutRestoredFor.current !== folder.id) return undefined;
    const t = setTimeout(() => {
      try {
        localStorage.setItem(`${LAYOUT_STORAGE_PREFIX}${folder.id}`, JSON.stringify({ tree: paneTree, activePaneId }));
      } catch {
        // Storage full/unavailable: layout just won't persist.
      }
    }, 400);
    return () => clearTimeout(t);
  }, [paneTree, activePaneId, folder?.id]);
  // Restored (or otherwise visible) tabs whose content isn't loaded yet.
  useEffect(() => {
    collectLeaves(paneTree).forEach((leaf) => {
      const tab = leaf.tabs.find((t) => t.id === leaf.activeTabId);
      if (tab?.fileId && !PSEUDO_FILE_IDS.has(tab.fileId) && !buffersRef.current[tab.fileId] && filesByIdRef.current?.has(tab.fileId)) ensureLoadedRef.current?.(tab.fileId);
    });
  }, [paneTree]);

  // Keep activePaneId valid whenever the pane tree changes shape (closing
  // the active pane, vault switch, etc.).
  useEffect(() => {
    if (!findLeaf(paneTree, activePaneId)) {
      const first = getFirstLeaf(paneTree);
      if (first) setActivePaneId(first.id);
    }
  }, [paneTree, activePaneId]);

  const filesById = useMemo(() => {
    const map = new Map(sync.filesMeta.map((f) => [f.id, f]));
    // Spark screenshots live in the hidden `.store/` (not in filesMeta) but
    // still open as ordinary image tabs, so register just the images here.
    sync.internalFiles.forEach((f) => { if (f.kind === 'image') map.set(f.id, f); });
    map.set(GRAPH_PANE_FILE_ID, GRAPH_PANE_FILE);
    map.set(ASSET_LIBRARY_FILE_ID, ASSET_LIBRARY_FILE);
    map.set(HOME_FILE_ID, HOME_FILE);
    map.set(CODEX_FILE_ID, CODEX_FILE);
    map.set(SPARKS_FILE_ID, SPARKS_FILE);
    map.set(CHAT_FILE_ID, CHAT_FILE);
    map.set(SETTINGS_FILE_ID, SETTINGS_FILE);
    map.set(TIMELINE_FILE_ID, TIMELINE_FILE);
    map.set(SEGMENTS_FILE_ID, SEGMENTS_FILE);
    map.set(IMAGE_UTILITY_FILE_ID, IMAGE_UTILITY_FILE);
    map.set(NOTE_TASKS_FILE_ID, NOTE_TASKS_FILE);
    return map;
  }, [sync.filesMeta, sync.internalFiles]);
  filesByIdRef.current = filesById;

  // Keeps lastNoteFileIdRef (declared above, with its own comment) pointed
  // at whatever real file was active last, skipping the Graph pane itself
  // so switching to it doesn't clobber the note it should center on.
  useEffect(() => {
    const leaf = findLeaf(paneTree, activePaneId);
    const tab = leaf?.tabs.find((t) => t.id === leaf.activeTabId);
    const file = tab ? filesById.get(tab.fileId) : null;
    if (file && !PSEUDO_FILE_IDS.has(file.id)) lastNoteFileIdRef.current = file.id;
  }, [paneTree, activePaneId, filesById]);

  // Wikilink targets that don't resolve to any real file yet ("phantom"
  // notes, in Obsidian's terminology) — collected from every link in the
  // vault so they still show up in [[ autocomplete even though nothing has
  // been created for them. Picking one from the list just inserts the link;
  // the note itself is created the normal way, on first click-through.
  const phantomRecords = useMemo(() => {
    const seen = new Set();
    const out = [];
    for (const links of sync.linksByFileId.values()) {
      for (const link of links) {
        const res = resolveLinkTarget(link.target, sync.linkIndex);
        if (res.status !== 'missing') continue;
        const raw = String(link.target || '').trim();
        if (!raw) continue;
        const isImage = res.isImage;
        const cleaned = isImage ? raw : raw.replace(/\.md$/i, '');
        const key = `${isImage ? 'img' : 'note'}:${cleaned.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const slash = cleaned.lastIndexOf('/');
        const baseName = slash === -1 ? cleaned : cleaned.slice(slash + 1);
        out.push({
          id: `phantom:${key}`,
          name: isImage ? baseName : `${baseName}.md`,
          baseName,
          relativePath: cleaned,
          dir: slash === -1 ? '' : cleaned.slice(0, slash),
          isImage,
          isPhantom: true
        });
      }
    }
    return out;
  }, [sync.linksByFileId, sync.linkIndex]);
  const tree = useMemo(() => buildVaultTree(scope.rootId, scope.folders, scope.files), [scope]);
  const tagsByFileId = useMemo(() => {
    const map = new Map();
    sync.filesMeta.forEach((f) => {
      if (f.kind === 'note') map.set(f.id, extractTags(vaultIndex.getBody(f.id)));
    });
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sync.filesMeta, vaultIndex.getBody, vaultIndex.version]);

  // Flat, deduped, sorted list of every tag used anywhere in the vault —
  // powers the #tag autocomplete dropdown in the editor.
  const allTags = useMemo(() => {
    const set = new Set();
    tagsByFileId.forEach((tags) => tags.forEach((t) => set.add(t)));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [tagsByFileId]);

  // Every note's frontmatter + inline `key:: value` fields, indexed once
  // for ```query blocks (see QueryBlock/buildPagesIndex above). Same
  // dependency shape as tagsByFileId/allTags: rebuilds only when the set of
  // notes or their indexed bodies actually changes.
  const pagesIndex = useMemo(
    () => buildPagesIndex(sync.filesMeta, sync.linkIndex, vaultIndex.getBody),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sync.filesMeta, sync.linkIndex, vaultIndex.getBody, vaultIndex.version]
  );

  // --- Content loading (per open tab) --------------------------------------
  // force bypasses the "already have a buffer" guard — used by the
  // stale-buffer refresh below and by popOutTab, both of which need to
  // re-fetch a file that's already open rather than skip it.
  const ensureFileLoaded = useCallback(
    (fileId, { force = false } = {}) => {
      if (!fileId || (!token && !offline.isOnline)) return;
      if ((!force && buffers[fileId]) || loadingFileIds.current.has(fileId)) return;
      const meta = sync.filesMeta.find((f) => f.id === fileId);
      if (!meta || !opensInEditorPane(meta.kind)) return;
      loadingFileIds.current.add(fileId);
      setBuffers((prev) => ({ ...prev, [fileId]: { content: '', dirty: false, saving: false, loading: true } }));
      const load = !offline.isOnline ? offline.getOfflineContent(fileId) : driveGetFileContent(token, fileId);
      load
        .then((text) => {
          if (text === null) throw new Error('Reconnect to open this file.');
          // Databases aren't part of the note search/tag index — only
          // notes' bodies get indexed for full-text search.
          if (meta.kind === 'note') vaultIndex.updateBody(fileId, text, offline.isOnline ? meta.modifiedTime : undefined);
          setBuffers((prev) => ({ ...prev, [fileId]: { content: text, baseContent: text, dirty: false, saving: false, loading: false, modifiedTime: meta.modifiedTime } }));
        })
        .catch(async (err) => {
          if (!err.status && offline.offlineFileIds.has(fileId)) {
            const text = await offline.getOfflineContent(fileId);
            if (text !== null) { if (meta.kind === 'note') vaultIndex.updateBody(fileId, text); setBuffers((prev) => ({ ...prev, [fileId]: { content: text, baseContent: text, dirty: false, saving: false, loading: false, modifiedTime: meta.modifiedTime } })); return; }
          }
          setBuffers((prev) => ({
            ...prev,
            [fileId]: { content: '', dirty: false, saving: false, loading: false, loadError: err.message }
          }));
        })
        .finally(() => loadingFileIds.current.delete(fileId));
    },
    [token, buffers, sync.filesMeta, vaultIndex, offline]
  );
  ensureLoadedRef.current = ensureFileLoaded;

  // Reload button fix: syncNow() (ActivityBar's "Sync store" button, or the
  // auto-sync it's wired to elsewhere) refreshes sync.filesMeta/IndexedDB/
  // the search index, but previously left any already-open buffer alone —
  // ensureFileLoaded only ever fetches a file's content once and then skips
  // it forever (its guard above), so a file someone edited elsewhere
  // (another device, another browser tab, directly in Drive) kept showing
  // its old content here even after a manual sync said it was up to date.
  // Fixes that by force-refetching any open file whose Drive modifiedTime
  // moved since it was loaded. This calls ensureFileLoaded directly (with
  // force) rather than just dropping the stale buffer, because nothing else
  // in this file reactively re-fetches content for tabs that are already
  // open and staying open — every other ensureFileLoaded call site fires
  // only on a specific user action (opening a file, splitting a pane,
  // navigating tab history), so a dropped-but-not-refetched buffer would
  // just render blank instead of refreshing. Never touches a buffer with
  // unsaved local edits (dirty) or one that's mid-save/mid-load, so this
  // can't clobber or race the user's own typing.
  useEffect(() => {
    Object.entries(buffers).forEach(([fileId, buf]) => {
      if (!buf || buf.dirty || buf.saving || buf.loading || buf.modifiedTime === undefined) return;
      const meta = sync.filesMeta.find((f) => f.id === fileId);
      if (meta && meta.modifiedTime !== buf.modifiedTime) ensureFileLoaded(fileId, { force: true });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sync.filesMeta]);

  const saveNow = useCallback(
    async (fileId, value) => {
      if (!token) {
        if (offline.offlineFileIds.has(fileId)) { await offline.setOfflineContent(fileId, value, { dirty: true }); }
        return;
      }
      setBuffers((prev) => (prev[fileId] ? { ...prev, [fileId]: { ...prev[fileId], saving: true } } : prev));
      try {
        // Same file edited somewhere else since this buffer loaded? Merge
        // non-overlapping edits, or park the save behind a conflict banner
        // (see lib/conflict.js). Skipped for buffers with no known base
        // (brand-new files) and while a conflict is already waiting.
        let toSave = value;
        const buf = buffersRef.current[fileId];
        if (buf?.conflict) {
          setBuffers((prev) => (prev[fileId] ? { ...prev, [fileId]: { ...prev[fileId], saving: false } } : prev));
          return;
        }
        if (buf && buf.baseContent !== undefined) {
          const isNote = sync.filesMeta.find((f) => f.id === fileId)?.kind === 'note';
          const r = await checkSaveConflict({ token, fileId, buf, value, isNote });
          // Typed more during the check — a newer save is already queued; this one is stale.
          if (buffersRef.current[fileId]?.content !== value) {
            setBuffers((prev) => (prev[fileId] ? { ...prev, [fileId]: { ...prev[fileId], saving: false } } : prev));
            return;
          }
          if (r.status === 'conflict') {
            setBuffers((prev) => (prev[fileId] ? { ...prev, [fileId]: { ...prev[fileId], saving: false, conflict: r.conflict } } : prev));
            return;
          }
          if (r.status === 'merged') toSave = r.value;
        }
        const updated = await driveUpdateFileContent(token, fileId, toSave);
        sync.applyLocalEdit(fileId, toSave, updated.modifiedTime || new Date().toISOString());
        vaultIndex.updateBody(fileId, toSave, updated.modifiedTime);
        if (offline.offlineFileIds.has(fileId)) await offline.refreshCacheAfterSave(fileId, toSave, updated.modifiedTime);
        // Recording modifiedTime here (not just dirty/saving) matters:
        // sync.applyLocalEdit above updates sync.filesMeta with the fresh
        // modifiedTime right away, and the stale-buffer effect further up
        // this file compares that against the buffer's own modifiedTime on
        // every filesMeta change to decide whether to force-refetch a file.
        // Without updating it here too, every autosave would look exactly
        // like an external edit and trigger a pointless refetch of the
        // content that was just saved. baseContent is what Drive now holds
        // (the merge result if one happened) — the next conflict check's base.
        const saved = (b) => ({ ...b, ...(toSave !== value ? { content: toSave } : null), baseContent: toSave, dirty: false, saving: false, modifiedTime: updated.modifiedTime });
        // The ref too, now: a caller saving this note again before the next render (Apply, Undo) needs the new base.
        if (buffersRef.current[fileId]) buffersRef.current = { ...buffersRef.current, [fileId]: saved(buffersRef.current[fileId]) };
        setBuffers((prev) => (prev[fileId] ? { ...prev, [fileId]: saved(prev[fileId]) } : prev));
        return true; // written to Drive; every other way out leaves it unsaved
      } catch (err) {
        if (!err.status && offline.offlineFileIds.has(fileId)) { await offline.setOfflineContent(fileId, value, { dirty: true }); } else console.error(err);
        setBuffers((prev) => (prev[fileId] ? { ...prev, [fileId]: { ...prev[fileId], saving: false } } : prev));
      }
    },
    [token, sync, vaultIndex, offline]
  );

  const flushDirtyBuffers = useCallback(async () => {
    const dirty = Object.entries(buffersRef.current).filter(([, buf]) => buf?.dirty);
    const results = await Promise.all(dirty.map(([fileId, buf]) => {
      if (saveTimers.current[fileId]) clearTimeout(saveTimers.current[fileId]);
      return saveNow(fileId, buf.content);
    }));
    return results.every(Boolean);
  }, [saveNow]);

  const connectGoogle = useCallback(async () => {
    localStorage.setItem('vault_connect_drive_intent', String(Date.now()));
    if (await flushDirtyBuffers()) {
      signIn();
    } else {
      localStorage.removeItem('vault_connect_drive_intent');
    }
  }, [flushDirtyBuffers, signIn]);

  // Conflict banner actions. All three first re-base the buffer onto what's
  // in Drive now (so the next save's conflict check passes), then differ in
  // which content wins: mine (keep local), theirs (take Drive's), both
  // (the merge with <<<<<<< markers — notes only).
  const resolveConflict = useCallback(
    (fileId, choice) => {
      const buf = buffersRef.current[fileId];
      const c = buf?.conflict;
      if (!c) return;
      if (saveTimers.current[fileId]) clearTimeout(saveTimers.current[fileId]);
      const content = choice === 'theirs' ? c.remoteContent : choice === 'both' && c.merged != null ? c.merged : buf.content;
      const needsSave = content !== c.remoteContent;
      setBuffers((prev) => ({
        ...prev,
        [fileId]: { ...prev[fileId], content, baseContent: c.remoteContent, modifiedTime: c.remoteModifiedTime ?? prev[fileId].modifiedTime, conflict: undefined, dirty: needsSave }
      }));
      if (choice === 'theirs' && sync.filesMeta.find((f) => f.id === fileId)?.kind === 'note') vaultIndex.updateBody(fileId, content);
      if (needsSave) saveTimers.current[fileId] = setTimeout(() => saveNow(fileId, content), 0);
    },
    [saveNow, sync, vaultIndex]
  );

  const handleContentChange = useCallback(
    (fileId, value) => {
      setBuffers((prev) => ({ ...prev, [fileId]: { ...prev[fileId], content: value, dirty: true } }));
      if (saveTimers.current[fileId]) clearTimeout(saveTimers.current[fileId]);
      saveTimers.current[fileId] = setTimeout(() => saveNow(fileId, value), 1200);
    },
    [saveNow]
  );

  // Compile panel's "Apply changes" — takes an LLM's raw XML reply
  // (<update>/<change>, <create>, and/or <delete> blocks — see
  // compileVault.js's APPLY_FORMAT_PROMPT) and applies it to the store.
  // Processed in create -> update -> delete order regardless of the
  // document's own element order, so a "delete this, create a replacement
  // at the same path" reply and an "update the note I just asked you to
  // create" reply both resolve sensibly; an LLM asking to update a note
  // it also asked to delete in the same reply is a contradiction the
  // format doesn't try to guess at — the update simply runs first.
  //
  // <update>: requires every change in a file to match its search text
  // exactly once before writing anything for that file (all-or-nothing
  // per file, not per change) — a partially-applied file left silently
  // half-edited is worse than reporting the mismatch and asking for a
  // retry. Also refuses any file with unsaved edits in an open buffer
  // (`dirty`), since fetching fresh content from Drive and writing back
  // would silently discard those — reuses `saveNow` itself for the actual
  // write so an open buffer for the file (if any, and not dirty) gets
  // updated in place exactly like a normal edit would.
  //
  // <create>: the parent folder must already exist in the vault —
  // resolved via `folderIdForPath` against the same flattened tree used
  // for path->id lookups; this does not create missing folders. Mirrors
  // `handleCreateNoteIn`'s post-create bookkeeping (registerNewFile,
  // seed the buffer, seed the search index) but never opens the new note
  // in a pane — this can create many notes in one apply, and opening a
  // tab per note would be a worse experience than just reporting success.
  //
  // <delete>: same dirty-buffer refusal as update, then reuses
  // `handleDeleteNode`'s underlying calls (driveTrashItem, sync.removeFile,
  // purgeFileEverywhere, bookmark cleanup) — moves to Drive's trash, not a
  // permanent delete, same as every other delete path in this app. No
  // confirmation prompt here (unlike the sidebar's delete action): the
  // person already reviewed this XML before pasting/uploading it.
  const purgeFileEverywhere = useCallback((fileId) => {
    setPaneTree((prev) => collapseEmptyLeaves(purgeFileFromTree(prev, fileId)) || makeLeaf(null));
    setBuffers((prev) => {
      if (!prev[fileId]) return prev;
      const next = { ...prev };
      delete next[fileId];
      return next;
    });
    if (saveTimers.current[fileId]) {
      clearTimeout(saveTimers.current[fileId]);
      delete saveTimers.current[fileId];
    }
  }, []);
  // Saves `text` as a note's whole content from outside the editor. An open
  // note's buffer is set first: saveNow drops a save whose text is not the
  // buffer's (it takes it for an outdated autosave).
  const writeNoteText = useCallback(
    async (fileId, text) => {
      if (buffersRef.current[fileId]) {
        buffersRef.current = { ...buffersRef.current, [fileId]: { ...buffersRef.current[fileId], content: text } };
        setBuffers((prev) => (prev[fileId] ? { ...prev, [fileId]: { ...prev[fileId], content: text } } : prev));
      }
      // saveNow parks a sync conflict or a failed write quietly; the caller must not report it as saved.
      if (!(await saveNow(fileId, text))) throw new Error('not saved to Drive (sync conflict or failed write); open the note to resolve it');
    },
    [saveNow]
  );
  // What frontmatter autocomplete offers: this device's property list plus
  // the store's note types for the current scope.
  const noteTypes = useMemo(() => codexKindsFor(workspaceStore.workspace, scope.id), [workspaceStore.workspace, scope.id]);
  const editorSchema = useMemo(() => schemaWithNoteTypes(frontmatterSchema, noteTypes), [frontmatterSchema, noteTypes]);
  // Once per device: a `type` row from the older frontmatter settings moves
  // into the store's shared note types and leaves the device's list.
  useEffect(() => {
    // Not after a failed read: saving then would replace the stored list with the defaults.
    if (!token || !folder || !workspaceStore.loaded || workspaceStore.readFailed) return;
    if (!frontmatterSchema.properties?.some((p) => p.key === 'type')) return;
    const merged = mergeLocalTypes(frontmatterSchema, workspaceStore.workspace.codex.kinds);
    // The device's list is only cleared once the store has them; a failed save tries again on the next load.
    Promise.resolve(merged && workspaceStore.update((w) => ({ ...w, codex: { ...w.codex, kinds: cleanKinds(merged) } })))
      .then(() => setFrontmatterSchema({ ...frontmatterSchema, properties: frontmatterSchema.properties.filter((p) => p.key !== 'type') }))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, folder, workspaceStore.loaded]);
  // Rewrites a note's text from outside the editor (Search's Replace):
  // `change(current)` returns the new text. -> { before, after, merged }. Throws
  // when the note has unsaved edits or the save fails.
  const rewriteNote = useCallback(
    async (fileId, change) => {
      const buf = buffersRef.current[fileId];
      if (buf?.dirty) throw new Error('unsaved changes open in the editor; save it first');
      const open = buf && !buf.loading && !buf.loadError;
      const before = open ? buf.content : await driveGetFileContent(token, fileId);
      // A closed note is read fresh: let the index catch up, so a caller that refuses stale text can list it again.
      if (!open && vaultIndex.getBody(fileId) !== before) vaultIndex.updateBody(fileId, before);
      const wanted = change(before);
      if (wanted === before) return { before, after: before };
      await writeNoteText(fileId, wanted);
      // What Drive now holds: not `wanted` when the save merged in an edit made elsewhere.
      const after = buffersRef.current[fileId]?.baseContent ?? wanted;
      return { before, after, merged: after !== wanted };
    },
    [token, writeNoteText, vaultIndex]
  );
  // Sets one frontmatter property of a note from outside the editor (the
  // Codex table). Throws when the note has unsaved edits or the save fails.
  const propertyWrites = useRef(new Map()); // fileId -> the last queued write, so two cell edits of one note run in turn
  const noteTaskWrites = useRef(new Map()); // same serialization for checkbox flips from the Tasks page/query blocks
  const setNoteProperty = useCallback(
    (fileId, key, value) => {
      const run = async () => {
        const buf = buffersRef.current[fileId];
        if (buf?.dirty) throw new Error('the note has unsaved changes open in the editor; save it first');
        const current = buf && !buf.loading && !buf.loadError ? buf.content : await driveGetFileContent(token, fileId);
        const next = setFrontmatterProperty(current, key, value);
        if (next === current) return;
        await writeNoteText(fileId, next);
        vaultIndex.updateBody(fileId, next);
      };
      const queued = (propertyWrites.current.get(fileId) || Promise.resolve()).catch(() => {}).then(run);
      propertyWrites.current.set(fileId, queued);
      return queued;
    },
    [token, writeNoteText, vaultIndex]
  );
  const ensureFolder = useCallback(
    async (parentId, name) => {
      const existing = sync.foldersMeta.find((f) => f.name === name && ((f.parents && f.parents[0]) || folder.id) === parentId);
      if (existing) return existing.id;
      const made = await driveCreateFolder(token, parentId, name);
      sync.registerNewFolder({ id: made.id, name: made.name, parents: [parentId] });
      return made.id;
    },
    [sync, token, folder]
  );
  const allSpaceNames = useMemo(() => [
    { id: GENERAL_SCOPE, name: 'General' },
    { id: DRAFTS_SCOPE, name: 'Drafts' },
    ...scope.projects.map(({ id, name }) => ({ id, name }))
  ], [scope.projects]);
  const getSpaceData = useCallback((name) => {
      const key = String(name || scope.id).trim().toLowerCase();
    const exact = allSpaceNames.find((s) => s.id.toLowerCase() === key);
    const names = allSpaceNames.filter((s) => s.name.toLowerCase() === key);
    const space = exact || (names.length === 1 ? names[0] : null);
    if (!space) return null;
    const selected = buildScope(space.id, folder, sync.foldersMeta, sync.filesMeta);
    const missingDrafts = space.id === DRAFTS_SCOPE && !selected.draftsRootId;
    return {
      id: space.id,
      spaceName: space.name,
      rootId: missingDrafts ? null : selected.rootId,
      tree: missingDrafts ? [] : buildVaultTree(selected.rootId, selected.folders, selected.files),
      timeline: workspaceStore.workspace.timelines[space.id] || null,
      linkIndex: { ...sync.linkIndex, records: missingDrafts ? [] : sync.linkIndex.records.filter((r) => selected.fileIds.has(r.id)) }
    };
  }, [allSpaceNames, folder, scope.id, sync.foldersMeta, sync.filesMeta, sync.linkIndex, workspaceStore.workspace.timelines]);

  // Checkbox tasks inside notes, across General, Drafts and every project.
  // Each space gets its own buildScope pass because a file's scope is a
  // property of the workspace folders, not of the file itself.
  const noteTaskRows = useMemo(() => {
    const spaces = allSpaceNames.map((space) => {
      const selected = buildScope(space.id, folder, sync.foldersMeta, sync.filesMeta);
      const emptyDrafts = space.id === DRAFTS_SCOPE && !selected.draftsRootId;
      return { ...space, fileIds: emptyDrafts ? new Set() : selected.fileIds };
    });
    const rows = [];
    sync.filesMeta.forEach((file) => {
      if (file.kind !== 'note') return;
      const owner = spaces.find((space) => space.fileIds.has(file.id));
      if (!owner) return;
      parseNoteTasks(vaultIndex.getBody(file.id)).forEach((task) => {
        rows.push({
          ...task,
          fileId: file.id,
          fileName: file.name.replace(/\.md$/i, ''),
          scopeId: owner.id,
          scopeName: owner.name
        });
      });
    });
    return rows.sort((a, b) => a.fileName.localeCompare(b.fileName) || a.lineIndex - b.lineIndex);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allSpaceNames, folder, sync.foldersMeta, sync.filesMeta, vaultIndex.getBody, vaultIndex.version]);

  const toggleNoteTask = useCallback(
    (task) => {
      const run = async () => {
        const buf = buffersRef.current[task.fileId];
        if (buf?.dirty) throw new Error('the note has unsaved changes open in the editor; save it first');
        if (offline.offlineFileIds.has(task.fileId) && (await offline.hasOfflineDirtyContent(task.fileId))) {
          throw new Error('the note has unsynced offline changes; sync them first');
        }
        let current;
        if (buf && !buf.loading && !buf.loadError) {
          current = buf.content;
        } else if (token) {
          // A closed note is read fresh, never from the vault index (which can
          // lag Drive), and seeded as a clean base so saveNow's conflict check
          // still runs. modifiedTime is deliberately unknown: conflict.js then
          // compares content instead of trusting a stale timestamp pair.
          current = await driveGetFileContent(token, task.fileId);
          vaultIndex.updateBody(task.fileId, current);
          if (!buffersRef.current[task.fileId]) {
            const seeded = { content: current, baseContent: current, dirty: false, saving: false, loading: false };
            buffersRef.current = { ...buffersRef.current, [task.fileId]: seeded };
            setBuffers((prev) => (prev[task.fileId] ? prev : { ...prev, [task.fileId]: seeded }));
          }
        } else {
          current = offline.offlineFileIds.has(task.fileId) ? await offline.getOfflineContent(task.fileId) : vaultIndex.getBody(task.fileId);
        }
        // The click's row can be stale by the time a fresh note body arrives.
        // Never flip whichever checkbox happens to occupy its old line now;
        // when it moved or vanished, refuse and let the refreshed index retry.
        const latestBuf = buffersRef.current[task.fileId];
        if (latestBuf?.dirty) throw new Error('the note has unsaved changes open in the editor; save it first');
        if (latestBuf && !latestBuf.loading && !latestBuf.loadError) current = latestBuf.content;
        const parsed = parseNoteTasks(current);
        const sameTask = (candidate) => candidate && candidate.text === task.text && candidate.checked === task.checked;
        const lineIndex = task.lineIndex;
        if (!sameTask(parsed.find((candidate) => candidate.lineIndex === lineIndex))) {
          vaultIndex.updateBody(task.fileId, current);
          throw new Error('the note changed since this task list was built; try again');
        }
        const next = toggleMarkdownTask(current, lineIndex);
        if (next !== current) await writeNoteText(task.fileId, next);
      };
      const queued = (noteTaskWrites.current.get(task.fileId) || Promise.resolve()).catch(() => {}).then(run);
      noteTaskWrites.current.set(task.fileId, queued);
      return queued;
    },
    [token, vaultIndex, offline, writeNoteText]
  );

  const applyCompiledChanges = useCallback(
    async (xmlTextOrParsed) => {
      const { updates, creates, deletes, sparks: sparkBlocks = [], actions = [], parseError } =
        typeof xmlTextOrParsed === 'string' ? parseApplyXml(xmlTextOrParsed) : xmlTextOrParsed;
      if (parseError) return { parseError, files: [] };
      // What undoAppliedChanges needs to take this apply back.
      const undo = { updates: [], timelines: [], created: [], deleted: [], sparkIds: [], folders: [], renames: [], moves: [], words: [], sorts: [], sparksBefore: null };
      const sites = new Map();
      const results = [];
      const full = (p) => {
        const path = String(p || '').trim().replace(/\/+$/, '');
        if (!path) return VAULT_ROOT_LABEL;
        return path === VAULT_ROOT_LABEL || path.startsWith(`${VAULT_ROOT_LABEL}/`) ? path : `${VAULT_ROOT_LABEL}/${path}`;
      };
      const caption = (space, path) => space ? `[${space}] ${path}` : path;
      const siteFor = (name) => {
        const space = getSpaceData(name);
        if (!space) throw new Error(`No unique space named "${name}"`);
        if (!sites.has(space.id)) sites.set(space.id, { ...space, ...flattenVaultTree(space.tree), made: new Set(), notMade: new Set() });
        return sites.get(space.id);
      };
      const rootFor = async (site) => {
        if (site.id === DRAFTS_SCOPE && !site.rootId) {
          site.rootId = await ensureFolder(folder.id, DRAFTS_FOLDER_NAME);
          undo.folders.push(site.rootId);
        }
        return site.rootId;
      };
      // Any file or folder by its path: { id, type, name, kind, parentId }.
      const itemAt = ({ folders, nodes, rootId }, p) => {
        const path = full(p);
        // The exact path first, file or folder; only then the note the path names without ".md".
        const dir = folders.find((f) => f.path === path);
        const file = nodes.find((n) => n.path === path) || (dir ? null : nodes.find((n) => n.path === `${path}.md`));
        if (file) return { ...file, type: 'file', parentId: file.parentId || rootId };
        return dir ? { ...dir, type: 'folder', name: path.split('/').pop(), parentId: dir.parentId || rootId } : null;
      };
      const globalNodes = flattenVaultTree(buildVaultTree(folder.id, sync.foldersMeta, sync.filesMeta)).nodes;
      const resolveFile = (site, ref, images = false) => {
        const text = String(ref).trim().replace(/^\[\[|\]\]$/g, '');
        const lower = text.toLowerCase();
        const samePath = (n) => n.path.toLowerCase() === full(text).toLowerCase() || (n.kind === 'note' && n.path.toLowerCase() === `${full(text).toLowerCase()}.md`);
        const candidates = [...new Map([...globalNodes, ...[...sites.values()].flatMap((s) => s.nodes)].map((n) => [n.id, n])).values()].filter((n) => !undo.deleted.includes(n.id));
        const allowed = (n) => !images || n.kind === 'image';
        const byId = candidates.find((n) => n.id === text && allowed(n))
          || (images ? sync.internalFiles.find((n) => n.id === text && classifyKind(n.name) === 'image') : null);
        if (byId) return byId;
        const unique = (list) => list.length === 1 ? list[0] : null;
        const localPath = site.nodes.filter((n) => allowed(n) && samePath(n));
        if (localPath.length) return unique(localPath);
        if (text.includes('/')) return unique(globalNodes.filter((n) => !undo.deleted.includes(n.id) && allowed(n) && samePath(n)));
        const byName = (n) => allowed(n) && (n.name.toLowerCase() === lower || (n.kind === 'note' && n.name.toLowerCase() === `${lower}.md`));
        const local = site.nodes.filter(byName);
        return local.length ? unique(local) : unique(candidates.filter(byName));
      };
      const act = async (label, fn) => {
        try {
          results.push({ path: label, ok: true, message: await fn() });
        } catch (err) {
          results.push({ path: label, ok: false, message: err.message });
        }
      };

      // Folders first, so a note of the same reply can be created in one.
      for (const a of actions.filter((x) => x.type === 'folder')) {
        await act(caption(a.space, full(a.path)), async () => {
          const site = siteFor(a.space);
          const rootId = await rootFor(site);
          const path = full(a.path);
          if (path === VAULT_ROOT_LABEL || itemAt(site, path)) throw new Error('Skipped — something already exists at this path');
          const { parentPath, rawName } = splitNotePath(path);
          const parentId = folderIdForPath(site.folders, rootId, parentPath);
          if (!parentId || !rawName.trim()) throw new Error(`Not made — parent folder "${parentPath}" doesn't exist yet`);
          const made = await driveCreateFolder(token, parentId, rawName.trim());
          sync.registerNewFolder({ id: made.id, name: made.name, parents: [parentId] });
          site.folders.push({ id: made.id, path, parentId });
          undo.folders.push(made.id);
          return 'Folder made';
        });
      }

      // A file the reply meant to make new and could not: the rows, cards or events meant for it are not put in the file already there.
      for (const given of creates) {
        const create = { ...given, path: full(given.path) };
        const label = caption(create.space, create.path);
        await act(label, async () => {
        const site = siteFor(create.space);
        if (create.path.toLowerCase() === BUILT_IN_TIMELINE.toLowerCase()) {
          return 'Already there';
        }
        if (itemAt(site, create.path)) {
          // The same new file asked for twice (Send for each note joins replies) was made by the first.
          if (!site.made.has(create.path)) site.notMade.add(create.path);
          throw new Error('Create skipped — a file or folder already exists at this path');
        }
        const { parentPath, rawName } = splitNotePath(create.path);
        // A database or board is made empty; what goes in it comes from the commands after it.
        const madeKind = classifyKind(rawName);
        const empty = emptyFile(madeKind, rawName.replace(/\.[^.]+$/, ''));
        const parentId = folderIdForPath(site.folders, await rootFor(site), parentPath);
        if (!parentId || !rawName) throw new Error(`Create failed — parent folder "${parentPath}" doesn't exist yet`);
        try {
          const content = empty ?? create.content;
          const createdFile = empty ? await driveCreateFile(token, parentId, rawName, content, extensionForKind(madeKind), 'application/json') : await driveCreateFile(token, parentId, rawName, content);
          sync.registerNewFile({
            id: createdFile.id,
            name: createdFile.name,
            modifiedTime: createdFile.modifiedTime || new Date().toISOString(),
            parents: [parentId],
            kind: empty ? madeKind : 'note'
          });
          const fresh = { content, dirty: false, saving: false, loading: false };
          // The ref too: the commands after this one read the new file from it.
          buffersRef.current = { ...buffersRef.current, [createdFile.id]: fresh };
          setBuffers((prev) => ({ ...prev, [createdFile.id]: fresh }));
          site.nodes.push({ id: createdFile.id, path: `${parentPath}/${createdFile.name}`, name: createdFile.name, kind: empty ? madeKind : 'note', parentId });
          if (!empty) vaultIndex.updateBody(createdFile.id, content);
          site.made.add(create.path);
          undo.created.push(createdFile.id);
          return 'Created';
        } catch (err) {
          throw new Error(`Create failed: ${err.message}`);
        }
        });
      }

      for (const update of updates) {
        const label = caption(update.space, full(update.path));
        await act(label, async () => {
        const item = itemAt(siteFor(update.space), update.path);
        if (!item || item.kind !== 'note') throw new Error('Note not found in the vault');
        const fileId = item.id;
        // The ref, not `buffers`: an earlier block of this run may have just edited the note.
        const buf = buffersRef.current[fileId];
        if (buf?.dirty) throw new Error('Skipped — unsaved changes open in editor, save first');
        let current;
        try {
          current = buf && !buf.loading && !buf.loadError ? buf.content : await driveGetFileContent(token, fileId);
        } catch (err) {
          throw new Error(`Could not read file: ${err.message}`);
        }
        const { content: next, results: changeResults } = applyFileChanges(current, update.changes);
        const failed = changeResults.filter((r) => r.status !== 'applied');
        if (failed.length) {
          const describe = (r) =>
            r.status === 'not_found'
              ? `change ${r.index + 1}: search text not found`
              : r.status === 'ambiguous'
                ? `change ${r.index + 1}: search text matches ${r.count} times, needs to be unique`
                : `change ${r.index + 1}: empty search block`;
          throw new Error(`Not applied — ${failed.map(describe).join('; ')}`);
        }
        try {
          await writeNoteText(fileId, next);
          undo.updates.push({ fileId, path: label, previous: current, applied: next });
          return `${changeResults.length} change${changeResults.length === 1 ? '' : 's'} applied`;
        } catch (err) {
          throw new Error(`Write failed: ${err.message}`);
        }
        });
      }

      for (const del of deletes) {
        await act(caption(del.space, full(del.path)), async () => {
        const site = siteFor(del.space);
        const item = itemAt(site, del.path);
        if (item?.type !== 'file') throw new Error('Delete skipped — file not found in the vault');
        const fileId = item.id;
        if (buffersRef.current[fileId]?.dirty) throw new Error('Skipped — unsaved changes open in editor, save first');
        try {
          await driveTrashItem(token, fileId);
          sync.removeFile(fileId);
          purgeFileEverywhere(fileId);
          if (bookmarks.has(fileId)) toggleBookmark(fileId);
          site.nodes = site.nodes.filter((n) => n.id !== fileId);
          undo.deleted.push(fileId);
          return 'Deleted (moved to Drive trash)';
        } catch (err) {
          throw new Error(`Delete failed: ${err.message}`);
        }
        });
      }

      for (const a of actions.filter((x) => x.type === 'property')) {
        await act(caption(a.space, full(a.path)), async () => {
          const item = itemAt(siteFor(a.space), a.path);
          if (!item || item.kind !== 'note') throw new Error('Not found in the vault');
          if (!a.key.trim()) throw new Error('Skipped — no property name');
          const buf = buffersRef.current[item.id];
          if (buf?.dirty) throw new Error('Skipped — unsaved changes open in editor, save first');
          const current = buf && !buf.loading && !buf.loadError ? buf.content : await driveGetFileContent(token, item.id);
          const next = a.value ? setFrontmatterProperty(current, a.key.trim(), a.value) : removeFrontmatterProperty(current, a.key.trim());
          if (next === current) return 'Already so';
          await writeNoteText(item.id, next);
          undo.updates.push({ fileId: item.id, path: caption(a.space, item.path), previous: current, applied: next });
          return a.value ? `${a.key} set` : `${a.key} removed`;
        });
      }

      // Rows, columns and the like: each file is read once, changed command by command, and written once.
      const editsByFile = new Map();
      for (const a of actions.filter((x) => isFileEdit(x.type))) {
        const label = caption(a.space, `${full(a.path)}${a.id ? ` · ${a.id}` : a.name ? ` · ${a.name}` : a.title ? ` · ${a.title}` : a.from ? ` · ${a.from} → ${a.to}` : ''}`);
        try {
          const site = siteFor(a.space);
          const builtIn = full(a.path).toLowerCase() === BUILT_IN_TIMELINE.toLowerCase();
          const item = builtIn ? { id: `timeline:${site.id}`, type: 'file', kind: 'timeline', path: BUILT_IN_TIMELINE } : itemAt(site, a.path);
          if (site.notMade.has(full(a.path))) throw new Error('Skipped — this was for a new file, and a file of that name is already there');
          if (item?.type !== 'file') throw new Error('Not found in the vault');
          editsByFile.set(item.id, [...(editsByFile.get(item.id) || []), { a, item, label, builtIn, site }]);
        } catch (err) {
          results.push({ path: label, ok: false, message: err.message });
        }
      }
      for (const [fileId, edits] of editsByFile) {
        const { item, site, builtIn } = edits[0];
        const buf = buffersRef.current[fileId];
        const refuse = (message) => edits.forEach((e) => results.push({ path: e.label, ok: false, message }));
        if (builtIn && (!workspaceStore.loaded || workspaceStore.readFailed)) {
          refuse('Skipped — the timeline has not been read yet');
          continue;
        }
        if (buf?.dirty) {
          refuse('Skipped — unsaved changes open in editor, save first');
          continue;
        }
        let current;
        try {
          current = builtIn ? JSON.stringify(site.timeline || emptyTimeline(), null, 1) : buf && !buf.loading && !buf.loadError ? buf.content : await driveGetFileContent(token, fileId);
        } catch (err) {
          refuse(`Could not read file: ${err.message}`);
          continue;
        }
        let next = current;
        const done = [];
        for (const e of edits) {
          try {
            const out = editFile(item.kind, next, e.a, { resolveFile: (ref) => resolveFile(site, ref) });
            next = out.content;
            done.push({ path: e.label, ok: true, message: out.message });
          } catch (err) {
            done.push({ path: e.label, ok: false, message: err.message });
          }
        }
        try {
          if (next !== current && builtIn) {
            if (site.id === DRAFTS_SCOPE) await rootFor(site);
            await workspaceStore.update((w) => ({ ...w, timelines: { ...w.timelines, [site.id]: JSON.parse(next) } }));
            undo.timelines.push({ scopeId: site.id, path: caption(edits[0].a.space, item.path), previous: site.timeline, applied: next });
          } else if (next !== current) {
            await writeNoteText(fileId, next);
            undo.updates.push({ fileId, path: caption(edits[0].a.space, item.path), previous: current, applied: next });
          }
          results.push(...done);
        } catch (err) {
          refuse(`Write failed: ${err.message}`);
        }
      }

      // Moves before renames, so both can name the item by the path it has now.
      const relocate = (source, target, item, path, parentId) => {
        for (const key of ['nodes', 'folders']) {
          const moved = source[key].filter((n) => n.id === item.id || (item.type === 'folder' && n.path.startsWith(`${item.path}/`)));
          const ids = new Set(moved.map((n) => n.id));
          source[key] = source[key].filter((n) => !ids.has(n.id));
          target[key].push(...moved.map((n) => ({
            ...n,
            path: path + n.path.slice(item.path.length),
            ...(n.id === item.id ? { parentId, name: path.split('/').pop() } : {})
          })));
        }
      };
      for (const a of actions.filter((x) => x.type === 'move')) {
        await act(`${caption(a.space, full(a.path))} → ${caption(a.toSpace || a.space, full(a.to))}/`, async () => {
          const source = siteFor(a.space);
          const item = itemAt(source, a.path);
          if (!item) throw new Error('Not found in the vault');
          const target = a.toSpace ? siteFor(a.toSpace) : source;
          const to = full(a.to);
          const targetId = folderIdForPath(target.folders, await rootFor(target), to);
          if (!targetId) throw new Error(`Not moved — folder "${to}" doesn't exist`);
          if (targetId === item.parentId) return 'Already there';
          if (source === target && item.type === 'folder' && (to === item.path || to.startsWith(`${item.path}/`))) throw new Error('Not moved — a folder cannot go inside itself');
          const path = `${to}/${item.name}`;
          if (itemAt(target, path)) throw new Error(`Not moved — an item already exists at "${path}"`);
          await driveMoveItem(token, item.id, targetId, item.parentId);
          sync.moveMany([{ id: item.id, type: item.type }], targetId);
          undo.moves.push({ id: item.id, type: item.type, from: item.parentId, to: targetId });
          relocate(source, target, item, path, targetId);
          return 'Moved';
        });
      }

      for (const a of actions.filter((x) => x.type === 'rename')) {
        await act(`${caption(a.space, full(a.path))} → ${a.to}`, async () => {
          const site = siteFor(a.space);
          const item = itemAt(site, a.path);
          if (!item) throw new Error('Not found in the vault');
          const typed = a.to.trim().split('/').pop();
          if (!typed) throw new Error('Skipped — no new name');
          const ext = item.type === 'file' ? fileExtension(item.name) : '';
          const newName = ext && !typed.toLowerCase().endsWith(`.${ext.toLowerCase()}`) ? `${typed}.${ext}` : typed;
          if (newName === item.name) return 'Already named so';
          if (buffersRef.current[item.id]?.dirty) throw new Error('Skipped — unsaved changes open in editor, save first');
          await driveRenameItem(token, item.id, newName);
          if (item.type === 'file') sync.renameFile(item.id, newName);
          else sync.renameFolder(item.id, newName);
          undo.renames.push({ id: item.id, type: item.type, from: item.name, to: newName });
          relocate(site, site, item, `${splitNotePath(item.path).parentPath}/${newName}`, item.parentId);
          return `Renamed to ${newName}`;
        });
      }

      // Spark edits and deletions are saved together, once.
      const sparkActions = actions.filter((x) => x.type === 'edit-spark' || x.type === 'delete-spark');
      if (sparkActions.length) {
        let next = sparks.sparks;
        let changed = false;
        const outcomes = sparkActions.map((a) => {
          const at = next.findIndex((sp) => sp.id === a.id);
          if (at < 0) return { path: `Spark ${a.id}`, ok: false, message: 'No spark has this id' };
          if (a.type === 'delete-spark') {
            changed = true;
            next = next.filter((sp) => sp.id !== a.id);
            return { path: `Spark ${a.id}`, ok: true, message: 'Deleted' };
          }
          const sp = next[at];
          let linkedFileIds = sp.linkedFileIds;
          let imageFileIds = sp.imageFileIds;
          try {
            if (a.links || a.images || a.removeImages?.length) {
              const site = siteFor(a.space);
              const ids = (refs, images = false) => [...new Set(refs.map((ref) => {
                const file = resolveFile(site, ref, images);
                if (file) return file.id;
                if (images && (sp.imageFileIds || []).includes(ref)) return ref;
                throw new Error(`No unique ${images ? 'image' : 'file'} matches "${ref}"`);
              }))];
              if (a.links) linkedFileIds = ids(a.links);
              if (a.images) imageFileIds = ids(a.images, true);
              if (a.removeImages?.length) {
                const removed = new Set(ids(a.removeImages, true));
                imageFileIds = (imageFileIds || []).filter((id) => !removed.has(id));
              }
              if (imageFileIds?.length && (sp.audioFileIds?.length || sp.videoFileIds?.length)) throw new Error('An audio or video spark cannot also hold pictures');
            }
          } catch (err) {
            return { path: `Spark ${a.id}`, ok: false, message: err.message };
          }
          const edited = {
            ...sp,
            ...(a.text != null ? { text: a.text.replace(/[\t\r\n]+/g, ' ') } : {}),
            ...(a.category != null ? { category: a.category.trim().replace(/^\/+|\/+$/g, '') } : {}),
            ...(a.tags ? { tags: a.tags } : {}),
            linkedFileIds,
            imageFileIds
          };
          changed = true;
          next = next.map((x, i) => (i === at ? edited : x));
          return { path: `Spark ${a.id}`, ok: true, message: 'Changed' };
        });
        try {
          if (changed) {
            const before = sparks.sparks;
            await sparks.saveSparks(next);
            const ids = new Set(sparkActions.map((a) => a.id));
            undo.sparksBefore = before.filter((sp) => ids.has(sp.id));
            undo.sparksAfter = next.filter((sp) => ids.has(sp.id));
          }
          results.push(...outcomes);
        } catch (err) {
          results.push({ path: 'Sparks', ok: false, message: `Not saved: ${err.message}` });
        }
      }

      for (const a of actions.filter((x) => x.type === 'reorder-spark-categories')) {
        await act('Sparks', async () => {
          if (!sparks.loaded) throw new Error('Sparks have not been read yet');
          const order = mergeCategoryOrder(undo.categoryOrder?.applied || sparks.categoryOrder, a.order);
          await sparks.saveCategoryOrder(order);
          undo.categoryOrder = { previous: undo.categoryOrder?.previous || sparks.categoryOrder, applied: order };
          return 'Spark categories reordered';
        });
      }

      for (const a of actions.filter((x) => x.type === 'sort' || x.type === 'delete-sort')) {
        await act(`Sort: ${a.name}`, async () => {
          if (!sparkSorts.loaded) throw new Error('Sorts have not been read yet');
          const name = a.name.trim();
          const old = sparkSorts.sorts.find((x) => x.name.toLowerCase() === name.toLowerCase());
          if (a.type === 'delete-sort') {
            if (!old) throw new Error('No sort has this name');
            await sparkSorts.deleteSort(old.id);
            undo.sorts.push({ id: old.id, previous: old });
            return 'Deleted';
          }
          const list = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);
          const categories = list(a.categories);
          const kinds = list(a.kinds || 'text').map((k) => k.toLowerCase().replace(/s$/, ''));
          if (!name || !categories.length || !kinds.every((k) => SORT_KINDS.includes(k))) throw new Error('A sort needs a name, categories and kinds (text, image, audio, video)');
          const id = old?.id || makeSparkId();
          await sparkSorts.saveSort({ id, name, categories, kinds });
          undo.sorts.push({ id, previous: old || null });
          return old ? 'Changed' : 'Made';
        });
      }

      const words = cleanWords(actions.filter((x) => x.type === 'dictionary').map((x) => x.word)).filter((w) => !(workspaceStore.workspace.dictionary || []).includes(w));
      if (words.length) {
        await act(`Dictionary: ${words.join(', ')}`, async () => {
          await workspaceStore.update((w) => ({ ...w, dictionary: cleanWords([...(w.dictionary || []), ...words]) }));
          undo.words.push(...words);
          return 'Added';
        });
      }

      for (const block of sparkBlocks) {
        const label = `Spark${block.category ? ` in ${block.category}` : ''}`;
        if (!block.text) {
          results.push({ path: label, ok: false, message: 'Skipped — no text' });
          continue;
        }
        try {
          const { added, report } = await sparks.addSparkCapture({ category: block.category, textLines: block.text, tags: block.tags });
          undo.sparkIds.push(...added.map((sp) => sp.id));
          const dupes = report.filter((r) => r.action !== 'added').length;
          results.push({
            path: label,
            ok: added.length > 0,
            message: `${added.length} added${dupes ? `, ${dupes} already a spark` : ''}`
          });
        } catch (err) {
          results.push({ path: label, ok: false, message: `Spark not saved: ${err.message}` });
        }
      }

      if (undo.created.length + undo.renames.length + undo.moves.length + undo.folders.length) await sync.syncNow();
      return { parseError: null, files: results, undo };
    },
    [getSpaceData, ensureFolder, token, writeNoteText, folder, sync, vaultIndex, purgeFileEverywhere, bookmarks, toggleBookmark, sparks.addSparkCapture, sparks.sparks, sparks.saveSparks, sparks.loaded, sparks.categoryOrder, sparks.saveCategoryOrder, sparkSorts, workspaceStore.update, workspaceStore.workspace.dictionary, workspaceStore.loaded, workspaceStore.readFailed]
  );
  // Takes back one applyCompiledChanges run (the chat's Undo): edited notes
  // get their earlier text, created notes go to Drive's trash, deleted
  // notes and added sparks are restored/removed.
  const undoAppliedChanges = useCallback(
    async (undo) => {
      // A note changed since the apply keeps its newer text.
      const changed = [];
      const created = new Set(undo.created);
      const deleted = new Set(undo.deleted);
      for (const id of deleted) if (!created.has(id)) await driveUntrashItem(token, id);
      // Newest first: a note edited twice in one run is unwound step by step.
      for (const u of [...undo.updates].reverse()) {
        if (created.has(u.fileId)) continue;
        const buf = buffersRef.current[u.fileId];
        const now = buf && !buf.loading && !buf.loadError ? buf.content : await driveGetFileContent(token, u.fileId);
        if (buf?.dirty || now !== u.applied) changed.push(u.path);
        else await writeNoteText(u.fileId, u.previous);
      }
      for (const edit of undo.timelines || (undo.timeline ? [undo.timeline] : [])) {
        const now = workspaceStore.workspace.timelines[edit.scopeId];
        if (!now || JSON.stringify(parseTimeline(JSON.stringify(now))) !== JSON.stringify(parseTimeline(edit.applied))) changed.push(edit.path || BUILT_IN_TIMELINE);
        else await workspaceStore.update((w) => {
          const timelines = { ...w.timelines };
          if (edit.previous == null) delete timelines[edit.scopeId];
          else timelines[edit.scopeId] = typeof edit.previous === 'string' ? JSON.parse(edit.previous) : edit.previous;
          return { ...w, timelines };
        });
      }
      for (const id of undo.created) {
        if (!deleted.has(id)) await driveTrashItem(token, id);
        sync.removeFile(id);
        purgeFileEverywhere(id);
      }
      // Chats saved before these existed have no such lists.
      for (const r of [...(undo.renames || [])].reverse()) {
        if (created.has(r.id)) continue;
        await driveRenameItem(token, r.id, r.from);
        if (r.type === 'file') sync.renameFile(r.id, r.from);
        else sync.renameFolder(r.id, r.from);
      }
      const movedBack = new Map();
      for (const m of [...(undo.moves || [])].reverse()) {
        if (created.has(m.id)) continue;
        await driveMoveItem(token, m.id, m.from, m.to);
        sync.moveMany([{ id: m.id, type: m.type }], m.from);
        movedBack.set(m.id, m.from);
      }
      // What this Undo has already taken away; the lists in `sync` are still those from before it.
      const gone = new Set(undo.created);
      for (const id of [...(undo.folders || [])].reverse()) {
        // Only while still empty: a folder that got files since stays.
        const holds = (f) => !gone.has(f.id) && (movedBack.has(f.id) ? movedBack.get(f.id) === id : (f.parents || []).includes(id));
        if (sync.filesMeta.some(holds) || sync.foldersMeta.some(holds)) continue;
        await driveTrashItem(token, id);
        sync.removeFolder(id);
        gone.add(id);
      }
      if (undo.sparkIds.length || undo.sparksBefore) {
        const added = new Set(undo.sparkIds);
        const before = new Map((undo.sparksBefore || []).map((sp) => [sp.id, sp]));
        const after = undo.sparksAfter ? new Map(undo.sparksAfter.map((sp) => [sp.id, sp])) : null;
        const fieldValue = (sp, key) => JSON.stringify(sp[key] ?? (key === 'text' || key === 'category' ? '' : []));
        await sparks.saveSparks((current) => {
          const kept = current.filter((sp) => !added.has(sp.id)).map((sp) => {
            const old = before.get(sp.id);
            if (!old) return sp;
            const applied = after?.get(sp.id);
            if (after && !applied) return sp;
            const next = { ...sp };
            for (const key of ['text', 'category', 'tags', 'linkedFileIds', 'imageFileIds']) {
              if (!after && (key === 'linkedFileIds' || key === 'imageFileIds')) continue;
              if (applied && fieldValue(old, key) === fieldValue(applied, key)) continue;
              if (applied && fieldValue(sp, key) !== fieldValue(applied, key)) {
                if (!changed.includes(`Spark ${sp.id}`)) changed.push(`Spark ${sp.id}`);
              } else next[key] = old[key];
            }
            return next;
          });
          const have = new Set(kept.map((sp) => sp.id));
          return [...kept, ...[...before.values()].filter((sp) => !have.has(sp.id) && (!after || !after.has(sp.id)))];
        });
      }
      if (undo.categoryOrder) {
        if (JSON.stringify(sparks.categoryOrder) === JSON.stringify(undo.categoryOrder.applied)) await sparks.saveCategoryOrder(undo.categoryOrder.previous);
        else changed.push('Spark category order');
      }
      for (const { id, previous } of [...(undo.sorts || [])].reverse()) {
        if (previous) await sparkSorts.saveSort(previous);
        else await sparkSorts.deleteSort(id);
      }
      if (undo.words?.length) {
        const drop = new Set(undo.words);
        await workspaceStore.update((w) => ({ ...w, dictionary: (w.dictionary || []).filter((x) => !drop.has(x)) }));
      }
      if (undo.deleted.length + (undo.renames || []).length + (undo.moves || []).length + (undo.folders || []).length) await sync.syncNow();
      return { changed };
    },
    [writeNoteText, token, sync, purgeFileEverywhere, sparks.saveSparks, sparks.sparks, sparks.categoryOrder, sparks.saveCategoryOrder, sparkSorts, workspaceStore.update, workspaceStore.workspace.timelines]
  );

  // Manual save shortcut — saves whichever file the focused pane has open.
  useEffect(() => {
    const handler = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        const leaf = findLeaf(paneTree, activePaneId);
        const tab = leaf?.tabs.find((t) => t.id === leaf.activeTabId);
        if (tab) {
          if (saveTimers.current[tab.fileId]) clearTimeout(saveTimers.current[tab.fileId]);
          const buf = buffers[tab.fileId];
          if (buf) saveNow(tab.fileId, buf.content);
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [paneTree, activePaneId, buffers, saveNow]);

  // Command palette (⌘K / ⌘P) + quick switcher (⌘O).
  useEffect(() => {
    const handler = (e) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && (e.key === 'k' || e.key === 'p')) {
        e.preventDefault();
        setPaletteMode('commands');
      } else if (mod && e.key === 'o') {
        e.preventDefault();
        paletteForceNewTabRef.current = false;
        setPaletteMode('switcher');
      } else if (e.key === 'Escape') {
        setPaletteMode(null);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // --- Pane-tree actions -----------------------------------------------------
  const openFileInPane = useCallback(
    (paneId, fileId, { newTab = false } = {}) => {
      if (!paneId || !fileId) return;
      ensureFileLoaded(fileId);
      const next = updateLeaf(paneTree, paneId, (leaf) => {
        const existingTab = leaf.tabs.find((t) => t.fileId === fileId);
        if (existingTab && !newTab) {
          return { ...leaf, activeTabId: existingTab.id };
        }
        if (!newTab && leaf.activeTabId) {
          const tabs = leaf.tabs.map((t) => {
            if (t.id !== leaf.activeTabId) return t;
            const history = t.history.slice(0, t.historyIndex + 1);
            history.push(fileId);
            return { ...t, fileId, history, historyIndex: history.length - 1 };
          });
          return { ...leaf, tabs };
        }
        const tab = makeTab(fileId, 'edit');
        return { ...leaf, tabs: [...leaf.tabs, tab], activeTabId: tab.id };
      });
      setPaneTree(next);
      setActivePaneId(paneId);
      setMobileDockOpen(false);
    },
    [paneTree, ensureFileLoaded]
  );

  const noteTasksPage = useMemo(
    () => ({
      spaces: allSpaceNames,
      tasks: noteTaskRows,
      indexing: vaultIndex,
      ensureIndexed: vaultIndex.ensureIndexed,
      onOpenNote: (id) => openFileInPane(activePaneId, id),
      onToggleTask: toggleNoteTask
    }),
    [allSpaceNames, noteTaskRows, vaultIndex, toggleNoteTask, openFileInPane, activePaneId]
  );

  // Stable wrappers around openFileInPane for the always-mounted sidebar
  // panels (Explorer/Bookmarks) and the Graph modal. Perf note: without
  // these, the inline `(id) => openFileInPane(...)` arrows written directly
  // in JSX get a new identity every time App re-renders — which happens on
  // every keystroke, since note content lives in App-level `buffers` state.
  // A new function identity defeats React.memo on ExplorerPanel/TreeNode/
  // BookmarksPanel, so the entire sidebar tree was re-rendering per
  // keystroke even though nothing in it actually changed. These two
  // references only change when the active pane does.
  const handleSidebarOpenFile = useCallback(
    (id, e) => openFileInPane(activePaneId, id, { newTab: !!(e && (e.metaKey || e.ctrlKey)) }),
    [activePaneId, openFileInPane]
  );
  const handleSidebarOpenImage = useCallback(
    (file, e) => openFileInPane(activePaneId, file.id, { newTab: !!(e && (e.metaKey || e.ctrlKey)) }),
    [activePaneId, openFileInPane]
  );
  const openGraphInPane = useCallback(
    (e) => openFileInPane(activePaneId, GRAPH_PANE_FILE_ID, { newTab: !!(e && (e.metaKey || e.ctrlKey)) }),
    [activePaneId, openFileInPane]
  );

  const selectTab = useCallback(
    (paneId, tabId) => {
      setPaneTree(updateLeaf(paneTree, paneId, (leaf) => ({ ...leaf, activeTabId: tabId })));
      setActivePaneId(paneId);
    },
    [paneTree]
  );

  const closeTab = useCallback(
    (paneId, tabId) => {
      let next = updateLeaf(paneTree, paneId, (leaf) => {
        const idx = leaf.tabs.findIndex((t) => t.id === tabId);
        const tabs = leaf.tabs.filter((t) => t.id !== tabId);
        let activeTabId = leaf.activeTabId;
        if (activeTabId === tabId) {
          const fallback = tabs[idx] || tabs[idx - 1] || tabs[tabs.length - 1] || null;
          activeTabId = fallback ? fallback.id : null;
        }
        return { ...leaf, tabs, activeTabId };
      });
      const leaf = findLeaf(next, paneId);
      if (leaf && leaf.tabs.length === 0 && collectLeaves(next).length > 1) {
        next = removeLeafFromTree(next, paneId);
      }
      setPaneTree(next || makeLeaf(null));
    },
    [paneTree]
  );

  const closeOthers = useCallback(
    (paneId, tabId) => {
      setPaneTree(updateLeaf(paneTree, paneId, (leaf) => ({ ...leaf, tabs: leaf.tabs.filter((t) => t.id === tabId || t.pinned), activeTabId: tabId })));
    },
    [paneTree]
  );

  const closeAllTabs = useCallback(
    (paneId) => {
      // Pinned tabs survive "Close all" / "Close others"; unpin to close them.
      let next = updateLeaf(paneTree, paneId, (leaf) => {
        const tabs = leaf.tabs.filter((t) => t.pinned);
        return { ...leaf, tabs, activeTabId: tabs.some((t) => t.id === leaf.activeTabId) ? leaf.activeTabId : tabs[0]?.id || null };
      });
      if (!findLeaf(next, paneId).tabs.length && collectLeaves(next).length > 1) next = removeLeafFromTree(next, paneId);
      setPaneTree(next || makeLeaf(null));
    },
    [paneTree]
  );

  const togglePinTab = useCallback((paneId, tabId) => {
    setPaneTree((prev) => updateLeaf(prev, paneId, (leaf) => ({ ...leaf, tabs: sortPinnedFirst(leaf.tabs.map((t) => (t.id === tabId ? { ...t, pinned: !t.pinned } : t))) })));
  }, []);

  const moveTab = useCallback((fromPaneId, tabId, toPaneId, beforeTabId) => {
    setPaneTree((prev) => moveTabInTree(prev, fromPaneId, tabId, toPaneId, beforeTabId));
    setActivePaneId(toPaneId);
  }, []);

  const moveTabToNewSplit = useCallback(
    (fromPaneId, tabId, targetPaneId, direction) => {
      const { tree: next, paneId } = moveTabToSplit(paneTree, fromPaneId, tabId, targetPaneId, direction);
      if (!paneId) return;
      setPaneTree(next);
      setActivePaneId(paneId);
    },
    [paneTree]
  );

  const closePane = useCallback(
    (paneId) => {
      const next = removeLeafFromTree(paneTree, paneId);
      setPaneTree(next || makeLeaf(null));
    },
    [paneTree]
  );

  const splitPane = useCallback(
    (paneId, direction) => {
      const leaf = findLeaf(paneTree, paneId);
      const activeTab = leaf?.tabs.find((t) => t.id === leaf.activeTabId);
      const newLeaf = makeLeaf(activeTab?.fileId || null, activeTab?.mode || 'edit');
      setPaneTree(splitLeafInTree(paneTree, paneId, direction, newLeaf));
      setActivePaneId(newLeaf.id);
      if (activeTab?.fileId) ensureFileLoaded(activeTab.fileId);
    },
    [paneTree, ensureFileLoaded]
  );

  const splitTabDirect = useCallback(
    (paneId, tabId, direction) => {
      const leaf = findLeaf(paneTree, paneId);
      const tab = leaf?.tabs.find((t) => t.id === tabId);
      const newLeaf = makeLeaf(tab?.fileId || null, tab?.mode || 'edit');
      setPaneTree(splitLeafInTree(paneTree, paneId, direction, newLeaf));
      setActivePaneId(newLeaf.id);
    },
    [paneTree]
  );

  // Moves one tab out of the pane tree and into its own real browser
  // window instead of a pane — the note keeps editing through the exact
  // same `buffers`/`handlers` pipeline as any other open tab, so popping
  // it out doesn't fork its state, just where it's rendered. Closing that
  // tab first (rather than leaving it in place) avoids two CodeMirror
  // instances racing to be "the" editor for the same buffer in the common
  // case of popping out a tab that isn't also open in a second pane.
  const popOutTab = useCallback(
    (paneId, tabId) => {
      const leaf = findLeaf(paneTree, paneId);
      const tab = leaf?.tabs.find((t) => t.id === tabId);
      if (!tab) return;
      closeTab(paneId, tabId);
      // Force a fresh fetch rather than reusing whatever's already in
      // buffers — same reasoning and same safety check (never touch a
      // dirty/saving/loading buffer) as the stale-buffer effect above,
      // just triggered by this specific action instead of by a sync. A
      // note that's been sitting open in this session may have been
      // edited elsewhere since it was first loaded; popping it into its
      // own window is a natural moment to make sure it shows the current
      // version, not a click that accidentally preserves a stale one.
      const buf = buffers[tab.fileId];
      if (!buf || (!buf.dirty && !buf.saving && !buf.loading)) ensureFileLoaded(tab.fileId, { force: true });
      setPoppedOutFileIds((prev) => {
        const next = new Set(prev);
        next.add(tab.fileId);
        return next;
      });
    },
    [paneTree, closeTab, buffers, ensureFileLoaded]
  );

  // Fires either when the person closes the popout window natively (see
  // PopoutWindow's `win.closed` poll) or if a future in-window control
  // wants to send the note back to the main pane tree — either way, the
  // note was never removed from `buffers`, so nothing needs reloading.
  const handlePopoutClosed = useCallback((fileId) => {
    setPoppedOutFileIds((prev) => {
      if (!prev.has(fileId)) return prev;
      const next = new Set(prev);
      next.delete(fileId);
      return next;
    });
  }, []);

  const toggleTabMode = useCallback(
    (paneId, tabId) => {
      setPaneTree(
        updateLeaf(paneTree, paneId, (leaf) => ({
          ...leaf,
          tabs: leaf.tabs.map((t) => (t.id === tabId ? { ...t, mode: t.mode === 'edit' ? 'preview' : 'edit' } : t))
        }))
      );
    },
    [paneTree]
  );

  const navigateHistory = useCallback(
    (paneId, delta) => {
      const leaf = findLeaf(paneTree, paneId);
      const tab = leaf?.tabs.find((t) => t.id === leaf.activeTabId);
      if (!tab) return;
      const idx = tab.historyIndex + delta;
      if (idx < 0 || idx >= tab.history.length) return;
      const fileId = tab.history[idx];
      ensureFileLoaded(fileId);
      setPaneTree(
        updateLeaf(paneTree, paneId, (l) => ({
          ...l,
          tabs: l.tabs.map((t) => (t.id === tab.id ? { ...t, fileId, historyIndex: idx } : t))
        }))
      );
    },
    [paneTree, ensureFileLoaded]
  );

  const resizeSplit = useCallback((splitId, index, deltaPx, containerRef) => {
    // Reads/writes via the functional setPaneTree form (not the `paneTree`
    // closure) on purpose: ResizeHandle attaches its window mousemove
    // listener once, at mousedown, closing over whatever this callback
    // was at that instant. Every mousemove during that same drag was
    // calling that one stale closure, which kept computing sizes from
    // the pane tree as it existed when the drag *started* — so each
    // frame's delta got applied to the same unmoved base instead of
    // accumulating, and the divider visibly fought the cursor. Deriving
    // `node`/`sizes` from `prev` here means every call — however old the
    // closure — always reads and writes the latest state.
    setPaneTree((prev) => {
      const el = containerRef?.current;
      if (!el) return prev;
      const node = findSplitNode(prev, splitId);
      if (!node) return prev;
      const rect = el.getBoundingClientRect();
      const totalPx = node.direction === 'row' ? rect.width : rect.height;
      if (!totalPx) return prev;
      const deltaPct = (deltaPx / totalPx) * 100;
      const sizes = node.sizes.slice();
      const a = index;
      const b = index + 1;
      const minPct = 12;
      let newA = sizes[a] + deltaPct;
      let newB = sizes[b] - deltaPct;
      if (newA < minPct) {
        newB -= minPct - newA;
        newA = minPct;
      }
      if (newB < minPct) {
        newA -= minPct - newB;
        newB = minPct;
      }
      sizes[a] = newA;
      sizes[b] = newB;
      return updateSplitSizes(prev, splitId, sizes);
    });
  }, []);

  // --- Create / open-by-name / rename / delete / move / upload -------------
  const openNoteByName = useCallback(
    async (name) => {
      const resolution = resolveLinkTarget(name, sync.linkIndex);
      if (resolution.status === 'resolved' && !resolution.file.isImage) {
        openFileInPane(activePaneId, resolution.file.id);
        return;
      }
      if (!folder || !token) return;
      const skeleton = `# ${name}\n\n`;
      const created = await driveCreateFile(token, scope.rootId, name, skeleton);
      const fileRecord = {
        id: created.id,
        name: created.name,
        modifiedTime: created.modifiedTime || new Date().toISOString(),
        parents: [scope.rootId],
        kind: 'note'
      };
      sync.registerNewFile(fileRecord);
      setBuffers((prev) => ({ ...prev, [created.id]: { content: skeleton, dirty: false, saving: false, loading: false } }));
      vaultIndex.updateBody(created.id, skeleton);
      openFileInPane(activePaneId, created.id);
    },
    [sync, folder, token, activePaneId, openFileInPane, vaultIndex, scope.rootId]
  );

  // Every "new file" command: ask for a name, create the file in Drive with
  // its starting content, register it and open it in the active pane.
  const createFileIn = useCallback(
    async (parentId, { kind, label, skeleton, ext, mime }) => {
      const name = window.prompt(`New ${label} name:`)?.trim();
      if (!name) return null;
      try {
        const content = skeleton(name);
        const created = await driveCreateFile(token, parentId, name, content, ext, mime);
        sync.registerNewFile({
          id: created.id,
          name: created.name,
          modifiedTime: created.modifiedTime || new Date().toISOString(),
          parents: [parentId],
          kind
        });
        setBuffers((prev) => ({ ...prev, [created.id]: { content, dirty: false, saving: false, loading: false } }));
        if (kind === 'note') vaultIndex.updateBody(created.id, content);
        openFileInPane(activePaneId, created.id);
        return created.id;
      } catch (err) {
        window.alert(`Couldn't create ${label}: ${err.message}`);
        return null;
      }
    },
    [token, sync, activePaneId, openFileInPane, vaultIndex]
  );

  const handleCreateNoteIn = useCallback(
    (parentId) => createFileIn(parentId, { kind: 'note', label: 'note', skeleton: (name) => `# ${name}\n\n` }),
    [createFileIn]
  );

  const handleCreateDatabaseIn = useCallback(
    (parentId) =>
      createFileIn(parentId, {
        kind: 'database',
        label: 'database',
        ext: 'base',
        mime: 'application/json',
        skeleton: (name) => serializeDatabaseState(makeDefaultDatabaseState(name))
      }),
    [createFileIn]
  );

  const handleCreateCanvasIn = useCallback(
    (parentId) =>
      createFileIn(parentId, {
        kind: 'canvas',
        label: 'canvas',
        ext: 'canvas',
        mime: 'application/json',
        skeleton: () => serializeCanvasState(makeDefaultCanvasState())
      }),
    [createFileIn]
  );

  // Timelines and songs start as an empty JSON document.
  const handleCreateDiagramIn = useCallback(
    (parentId, kind) =>
      createFileIn(parentId, {
        kind,
        label: kind,
        ext: extensionForKind(kind),
        mime: 'application/json',
        skeleton: () => JSON.stringify(DIAGRAM_SKELETONS[kind])
      }),
    [createFileIn]
  );

  const handleCreateVectorIn = useCallback(
    (parentId) =>
      createFileIn(parentId, {
        kind: 'vector',
        label: 'vector art',
        ext: 'vec',
        mime: 'application/json',
        skeleton: (name) => serializeVectorState(makeDefaultVectorState(name))
      }),
    [createFileIn]
  );

  const handleCreateFolderIn = useCallback(
    async (parentId) => {
      const name = window.prompt('New folder name:');
      if (!name || !name.trim()) return;
      try {
        const created = await driveCreateFolder(token, parentId, name.trim());
        sync.registerNewFolder({ id: created.id, name: created.name, parents: [parentId] });
      } catch (err) {
        window.alert(`Couldn't create folder: ${err.message}`);
      }
    },
    [token, sync]
  );

  // One upload runs at a time; further picks/drops queue behind it instead
  // of being ignored. The explorer's bar shows the active one plus how many
  // are queued. { label, done, total }; total 0 while a dropped folder is read.
  const [uploadJob, setUploadJob] = useState(null);
  const [queuedUploadCount, setQueuedUploadCount] = useState(0);
  const uploadTail = useRef(Promise.resolve());
  const uploadBusyRef = useRef(false);

  // Uploads `files` ([{ file, path }]) under parentId, first creating
  // `folders` (paths of folder names, parents before children) so a
  // dropped folder keeps its structure. See lib/dropEntries.js.
  const uploadTree = useCallback(
    async (parentId, allFiles, allFolders = []) => {
      if (!token) return;
      // A folder named .store is the app's own data wherever it sits (3.8):
      // uploaded, it would be hidden on the next sync, so it is left out.
      const internal = (path) => path.includes(SPARK_FOLDER_NAME);
      const files = allFiles.filter((f) => !internal(f.path));
      const folders = allFolders.filter((path) => !internal(path));
      if (allFolders.length !== folders.length) {
        window.alert(`Folders named ${SPARK_FOLDER_NAME} hold the app's own data and were not uploaded.`);
      }
      const total = files.length + folders.length;
      if (!total) return;
      uploadBusyRef.current = true;
      let done = 0;
      setUploadJob({ label: 'Uploading', done, total });
      const tick = () => setUploadJob({ label: 'Uploading', done: ++done, total });
      const failed = [];
      const newFolders = [];
      const newFiles = [];
      const folderIds = new Map([['', parentId]]);
      const keyOf = (path) => path.join('/');
      try {
        for (const path of folders) {
          const into = folderIds.get(keyOf(path.slice(0, -1)));
          if (into) {
            try {
              const created = await driveCreateFolder(token, into, path[path.length - 1]);
              newFolders.push({ id: created.id, name: created.name, parents: [into] });
              folderIds.set(keyOf(path), created.id);
            } catch {
              failed.push(`${keyOf(path)}/`);
            }
          }
          tick();
        }
        await mapWithConcurrency(files, 4, async ({ file, path }) => {
          const into = folderIds.get(keyOf(path));
          try {
            // A file whose folder could not be created is not uploaded elsewhere.
            if (!into) throw new Error('no folder');
            const created = await driveUploadBinary(token, into, file);
            newFiles.push({
              id: created.id,
              name: created.name,
              modifiedTime: created.modifiedTime || new Date().toISOString(),
              parents: [into],
              kind: classifyKind(created.name, created.mimeType)
            });
          } catch {
            failed.push([...path, file.name].join('/'));
          }
          tick();
        });
      } finally {
        // One update at the end, through the ref: `sync` here is the one from
        // when the upload started, and its lists may be out of date by now.
        syncRef.current.registerMany({ files: newFiles, folders: newFolders });
        uploadBusyRef.current = false;
        setUploadJob(null);
      }
      if (failed.length) {
        const shown = failed.slice(0, 15).join(', ');
        window.alert(`Some items couldn't be uploaded: ${shown}${failed.length > 15 ? `, and ${failed.length - 15} more` : ''}`);
      }
    },
    [token]
  );

  // Uploads are serialized behind the scenes, never modally: every pick or
  // drop returns at once and its turn starts when the earlier upload ends.
  const queueUploadTree = useCallback(
    (parentId, files, folders = []) => {
      setQueuedUploadCount((n) => n + 1);
      const run = uploadTail.current.then(async () => {
        setQueuedUploadCount((n) => Math.max(0, n - 1));
        await uploadTree(parentId, files, folders);
      });
      uploadTail.current = run.catch(() => {});
      return run;
    },
    [uploadTree]
  );

  const handleUploadFiles = useCallback(
    (parentId, files) => queueUploadTree(parentId, files.map((file) => ({ file, path: [] }))),
    [queueUploadTree]
  );

  // Files and folders dropped on the explorer from the computer.
  // `reading` is readDroppedEntries' promise, started inside the drop event.
  const handleDropUpload = useCallback(
    async (parentId, reading) => {
      const showReading = !uploadBusyRef.current;
      if (showReading) setUploadJob({ label: 'Reading dropped items', done: 0, total: 0 });
      let dropped;
      try {
        dropped = await reading;
      } catch (err) {
        if (showReading && !uploadBusyRef.current) setUploadJob(null);
        window.alert(`Couldn't read the dropped items: ${err.message || err}`);
        return;
      }
      if (showReading && !uploadBusyRef.current) setUploadJob(null);
      await queueUploadTree(parentId, dropped.files, dropped.folders);
    },
    [queueUploadTree]
  );

  // Uploads a single binary file for a database attachment cell (image/
  // video/audio/file column types), registering it in the vault the same
  // way a sidebar upload would — so it's a real Drive file, not something
  // hidden inside the database's JSON.
  const uploadAttachmentFile = useCallback(
    async (parentId, file) => {
      if (!token) throw new Error('Uploading requires connected storage.');
      const created = await driveUploadBinary(token, parentId, file);
      const kind = classifyKind(created.name, created.mimeType);
      sync.registerNewFile({
        id: created.id,
        name: created.name,
        modifiedTime: created.modifiedTime || new Date().toISOString(),
        parents: [parentId],
        kind
      });
      return { id: created.id, name: created.name, kind };
    },
    [token, sync]
  );

  // Shared rename primitive: renames on Drive, then updates local sync state.
  // `kind` is only meaningful for files ('image' vs a note); ignored for folders.
  const performRename = useCallback(
    async (id, type, kind, newName) => {
      try {
        await driveRenameItem(token, id, newName);
        if (type === 'file') {
          sync.renameFile(id, newName);
        } else {
          sync.renameFolder(id, newName);
        }
        return true;
      } catch (err) {
        window.alert(`Couldn't rename: ${err.message}`);
        return false;
      }
    },
    [token, sync]
  );

  const handleRenameNode = useCallback(
    async (node) => {
      const isPage = node.type === 'file' && opensInEditorPane(node.kind);
      const isAsset = node.type === 'file' && !isPage;
      const currentDisplayName = node.type === 'file' && isPage ? node.name.replace(/\.[^.]+$/i, '') : node.name;
      const input = window.prompt('Rename to:', currentDisplayName);
      if (!input || !input.trim() || input.trim() === currentDisplayName) return;

      let newName;
      if (node.type !== 'file') {
        newName = input.trim();
      } else if (isAsset) {
        const typed = input.trim();
        newName = fileExtension(typed) ? typed : `${typed}.${fileExtension(node.name) || 'bin'}`;
      } else {
        const suffix = `.${extensionForKind(node.kind)}`;
        newName = input.trim().toLowerCase().endsWith(suffix) ? input.trim() : `${input.trim()}${suffix}`;
      }

      performRename(node.id, node.type, node.kind, newName);
    },
    [performRename]
  );

  // Rename driven by the inline title field above the note content (edit or
  // reading view) rather than the tree's context menu. `newDisplayTitle` has
  // no extension — this adds one back based on the file's current kind.
  const handleInlineRenameFile = useCallback(
    (fileId, newDisplayTitle) => {
      const file = filesById.get(fileId);
      if (!file) return;
      const trimmed = (newDisplayTitle || '').trim();
      if (!trimmed) return;
      const isPage = opensInEditorPane(file.kind);
      const currentDisplayName = isPage ? file.name.replace(/\.[^.]+$/i, '') : file.name;
      if (trimmed === currentDisplayName) return;
      let newName;
      if (isPage) {
        const suffix = `.${extensionForKind(file.kind)}`;
        newName = trimmed.toLowerCase().endsWith(suffix) ? trimmed : `${trimmed}${suffix}`;
      } else {
        newName = fileExtension(trimmed) ? trimmed : `${trimmed}.${fileExtension(file.name) || 'bin'}`;
      }
      performRename(fileId, 'file', file.kind, newName);
    },
    [filesById, performRename]
  );

  const handleToggleOffline = useCallback(async (node) => {
    const explicit = offline.offlineRoots.some((root) => root.id === node.id && root.type === node.type);
    const result = await offline.toggleOfflineRoot(node.id, node.type, !explicit);
    if (!result.ok) window.alert(result.message);
  }, [offline]);

  const nodeLabel = (node) => (node.type === 'file' && opensInEditorPane(node.kind) ? node.name.replace(/\.[^.]+$/i, '') : node.name);
  // Trashes the nodes on Drive one by one, then drops whatever went through
  // from local state in one update. Returns the ids that were trashed.
  const trashNodes = useCallback(
    async (nodes) => {
      const done = [];
      let failure = null;
      for (const node of nodes) {
        try {
          // Save pending edits first, so Undo brings back what was on screen.
          const buf = node.type === 'file' ? buffersRef.current[node.id] : null;
          if (buf?.dirty && !buf.conflict) await saveNow(node.id, buf.content);
          await driveTrashItem(token, node.id);
          done.push(node);
        } catch (err) {
          failure = err;
          break;
        }
      }
      if (done.length) {
        const removedFileIds = sync.removeMany(
          done.filter((n) => n.type === 'file').map((n) => n.id),
          done.filter((n) => n.type === 'folder').map((n) => n.id)
        );
        removedFileIds.forEach(purgeFileEverywhere);
        removedFileIds.forEach((id) => {
          if (bookmarks.has(id)) toggleBookmark(id);
        });
      }
      if (failure) window.alert(`Couldn't delete: ${failure.message}`);
      return done.map((n) => n.id);
    },
    [token, sync, purgeFileEverywhere, bookmarks, toggleBookmark, saveNow]
  );
  const handleDeleteNode = useCallback(
    async (node) => {
      const label = nodeLabel(node);
      // Files delete straight away (the toast offers Undo); a folder takes
      // everything inside with it, so that still asks first.
      if (node.type === 'folder' && !window.confirm(node.confirmText || `Delete folder "${label}" and everything inside it? This moves it to Drive's trash.`)) return;
      const ids = await trashNodes([node]);
      if (ids.length) setUndoDelete({ ids, label, key: Date.now() });
    },
    [trashNodes]
  );
  const handleCreateSpecialNote = useCallback(async () => {
    if (!folder) return null;
    const id = await handleCreateNoteIn(folder.id);
    if (id) await specialNotesStore.setBookmark(id, true).catch(() => {});
    return id;
  }, [folder, handleCreateNoteIn, specialNotesStore.setBookmark]);
  const handleDeleteSpecialNote = useCallback(
    (file) => handleDeleteNode({ ...file, type: 'file' }),
    [handleDeleteNode]
  );

  // Several picked in the file tree: one question, one Undo for all of them.
  const handleDeleteMany = useCallback(
    async (nodes) => {
      const folders = nodes.filter((n) => n.type === 'folder').length;
      if (!window.confirm(`Delete ${nodes.length} items${folders ? ` (${folders} folder${folders > 1 ? 's' : ''} with everything inside)` : ''}? This moves them to Drive's trash.`)) return;
      const ids = await trashNodes(nodes);
      if (ids.length) setUndoDelete({ ids, label: ids.length === 1 ? nodeLabel(nodes[0]) : `${ids.length} items`, key: Date.now() });
    },
    [trashNodes]
  );

  // Undo for the last delete: untrash on Drive, then a full sync brings the
  // item (and a folder's contents) back into the tree.
  const handleUndoDelete = useCallback(async () => {
    const pending = undoDelete;
    if (!pending) return;
    setUndoDelete(null);
    try {
      for (const id of pending.ids) await driveUntrashItem(token, id);
      await sync.syncNow();
    } catch (err) {
      window.alert(`Couldn't restore "${pending.label}": ${err.message}`);
    }
  }, [undoDelete, token, sync]);
  useEffect(() => {
    if (!undoDelete) return undefined;
    const t = setTimeout(() => setUndoDelete(null), 10000);
    return () => clearTimeout(t);
  }, [undoDelete]);

  // Moves files/folders into a folder: Drive one by one, then one local update.
  const handleMoveNodes = useCallback(
    async (items, targetFolderId) => {
      const parentOf = (rec) => (rec.parents && rec.parents[0]) || folder.id;
      const isInside = (candidateId, ancestorId) => {
        for (let cur = sync.foldersMeta.find((f) => f.id === candidateId); cur; cur = sync.foldersMeta.find((f) => f.id === parentOf(cur))) {
          if (cur.id === ancestorId) return true;
        }
        return false;
      };
      const moved = [];
      let failure = null;
      for (const { id, type } of items) {
        const record = type === 'folder' ? sync.foldersMeta.find((f) => f.id === id) : sync.filesMeta.find((f) => f.id === id);
        if (!record || parentOf(record) === targetFolderId) continue;
        // A folder can't go into itself or into something inside it.
        if (type === 'folder' && isInside(targetFolderId, id)) continue;
        try {
          await driveMoveItem(token, id, targetFolderId, parentOf(record));
          moved.push({ id, type });
        } catch (err) {
          failure = err;
          break;
        }
      }
      if (moved.length) sync.moveMany(moved, targetFolderId);
      if (failure) window.alert(`Couldn't move: ${failure.message}`);
    },
    [token, sync, folder]
  );

  // Selected text in the active editor, so the status bar can show
  // selection-scoped word/char counts instead of the whole note's — null
  // when nothing's selected.
  const [editorSelectionText, setEditorSelectionText] = useState(null);
  // Set by a `[[Database.base#Row Title]]` link click (see onOpenById below)
  // and consumed by the matching DatabaseView once it's mounted/updated —
  // kept outside `handlers` on purpose, so a row-link click doesn't churn
  // the memoized `handlers` identity (see EditorContent.jsx's selection
  // effects for why that churn is worth avoiding).
  const [pendingRowOpen, setPendingRowOpen] = useState(null);

  // Bridge for the Outline panel: the currently-active pane's EditorContent
  // registers its scroll-to-heading function here (see the comment in
  // EditorContent), and onNavigateToHeading below just forwards to whatever
  // is currently registered. A ref, not state — this changes on every pane
  // focus / mode toggle and doesn't need to trigger a re-render itself.
  const activeEditorNavRef = useRef(null);

  // --- General space + game projects, Codex --------------------------------
  const setScope = useCallback(
    async (id) => {
      // Drafts' folder is made the first time the space is opened.
      if (id === DRAFTS_SCOPE) {
        try {
          await ensureFolder(folder.id, DRAFTS_FOLDER_NAME);
        } catch (err) {
          window.alert(`Couldn't open Drafts: ${err.message}`);
          return;
        }
      }
      setScopeId(id);
      if (folder?.id) localStorage.setItem(`${SCOPE_STORAGE_PREFIX}${folder.id}`, id);
      setActiveSideView('explorer');
    },
    [folder?.id, ensureFolder]
  );
  // "Move to" another space puts the items at the top level of that space.
  const otherSpaces = useMemo(() => scope.otherSpaces((id) => workspaceStore.workspace.projects[id] || { icon: '' }), [scope, workspaceStore.workspace.projects]);
  const handleMoveToSpace = useCallback(
    async (items, spaceId) => {
      try {
        const targetId = spaceId === GENERAL_SCOPE ? folder.id : spaceId === DRAFTS_SCOPE ? await ensureFolder(folder.id, DRAFTS_FOLDER_NAME) : spaceId;
        await handleMoveNodes(items, targetId);
      } catch (err) {
        window.alert(`Couldn't move: ${err.message}`);
      }
    },
    [folder, ensureFolder, handleMoveNodes]
  );
  const workspaceApi = useMemo(() => {
    const { workspace, update } = workspaceStore;
    return {
      scopeId: scope.id,
      scopeName: scope.name,
      fileIds: scope.fileIds,
      projects: scope.projects,
      countFiles: scope.countFiles,
      canEdit: !!token && !!folder && workspaceStore.loaded,
      meta: (id) => workspace.projects[id] || { icon: '', description: '' },
      setScope,
      createProject: async ({ name, icon, description }) => {
        const projectsRootId = scope.projectsRootId || (await ensureFolder(folder.id, PROJECTS_FOLDER_NAME));
        const made = await driveCreateFolder(token, projectsRootId, name);
        sync.registerNewFolder({ id: made.id, name: made.name, parents: [projectsRootId] });
        update((w) => ({ ...w, projects: { ...w.projects, [made.id]: { icon, description } } }));
        setScope(made.id);
      },
      updateProject: async (id, { name, icon, description }) => {
        const current = scope.projects.find((p) => p.id === id);
        if (current && current.name !== name) {
          await driveRenameItem(token, id, name);
          sync.renameFolder(id, name);
        }
        update((w) => ({ ...w, projects: { ...w.projects, [id]: { icon, description } } }));
      },
      deleteProject: async (id) => {
        const project = scope.projects.find((p) => p.id === id);
        if (!project) return;
        if (scope.id === id) setScope(GENERAL_SCOPE);
        await handleDeleteNode({ type: 'folder', id, name: project.name, confirmText: `Delete the project "${project.name}" and everything in it? This moves it to Drive's trash.` });
      },
      codexKinds: codexKindsFor(workspace, scope.id),
      codexKindsOverridden: !!workspace.codex.byProject[scope.id],
      // `kinds` null (in a project) goes back to the shared list.
      setCodexKinds: (kinds) =>
        update((w) => {
          if (scope.id === GENERAL_SCOPE) return { ...w, codex: { ...w.codex, kinds: kinds || w.codex.kinds } };
          const byProject = { ...w.codex.byProject };
          if (kinds) byProject[scope.id] = kinds;
          else delete byProject[scope.id];
          return { ...w, codex: { ...w.codex, byProject } };
        }),
      createCodexEntry: async (kind, name) => {
        try {
          const codexId = await ensureFolder(scope.rootId, CODEX_FOLDER_NAME);
          const parentId = await ensureFolder(codexId, kind.plural);
          const existing = sync.filesMeta.find((f) => f.name.toLowerCase() === `${name.toLowerCase()}.md` && (f.parents || []).includes(parentId));
          if (existing) {
            openFileInPane(activePaneId, existing.id);
            return;
          }
          const content = codexEntryTemplate(kind, name);
          const created = await driveCreateFile(token, parentId, name, content);
          sync.registerNewFile({ id: created.id, name: created.name, modifiedTime: created.modifiedTime || new Date().toISOString(), parents: [parentId], kind: 'note' });
          setBuffers((prev) => ({ ...prev, [created.id]: { content, dirty: false, saving: false, loading: false } }));
          vaultIndex.updateBody(created.id, content);
          openFileInPane(activePaneId, created.id);
        } catch (err) {
          window.alert(`Couldn't create the entry: ${err.message}`);
        }
      }
    };
  }, [workspaceStore, scope, token, folder, setScope, ensureFolder, sync, handleDeleteNode, openFileInPane, activePaneId, vaultIndex]);

  // --- Sparks triage: promoting sparks to notes, topic image boards --------
  // Creates a note without opening it (triage keeps the Sparks page in
  // front). A taken name gets " 2", " 3"…
  const createNoteQuietly = useCallback(
    async (parentId, wantedName, content) => {
      const taken = new Set(sync.filesMeta.filter((f) => (f.parents || []).includes(parentId)).map((f) => f.name.toLowerCase()));
      let name = wantedName;
      for (let n = 2; taken.has(`${name.toLowerCase()}.md`); n++) name = `${wantedName} ${n}`;
      const created = await driveCreateFile(token, parentId, name, content);
      sync.registerNewFile({ id: created.id, name: created.name, modifiedTime: created.modifiedTime || new Date().toISOString(), parents: [parentId], kind: 'note' });
      setBuffers((prev) => ({ ...prev, [created.id]: { content, dirty: false, saving: false, loading: false } }));
      vaultIndex.updateBody(created.id, content);
      return created.id;
    },
    [sync, token, vaultIndex]
  );
  // The Links tab's unmade links and unlinked mentions (features/rightbar/LinkReports.jsx).
  const spellingReport = useMemo(
    () => ({
      files: scope.files,
      getBody: vaultIndex.getBody,
      ensureIndexed: vaultIndex.ensureIndexed,
      getFileContent: token ? (id) => driveGetFileContent(token, id) : null,
      onRewriteNote: token ? rewriteNote : null,
      dictionary: workspaceStore.workspace.dictionary,
      onAddWord: token ? (word) => workspaceStore.update((w) => ({ ...w, dictionary: cleanWords([...(w.dictionary || []), word]) })) : null
    }),
    [scope.files, vaultIndex.getBody, vaultIndex.ensureIndexed, token, rewriteNote, workspaceStore.workspace.dictionary, workspaceStore.update]
  );
  const linkReports = useMemo(
    () => ({
      files: scope.files,
      linksByFileId: sync.linksByFileId,
      getBody: vaultIndex.getBody,
      indexVersion: vaultIndex.version,
      ensureIndexed: vaultIndex.ensureIndexed,
      onRewriteNote: token ? rewriteNote : null,
      onCreateNote: token ? async (name) => openFileInPane(activePaneId, await createNoteQuietly(scope.rootId, name, '')) : null
    }),
    [scope.files, scope.rootId, sync.linksByFileId, vaultIndex.getBody, vaultIndex.version, vaultIndex.ensureIndexed, token, rewriteNote, createNoteQuietly, openFileInPane, activePaneId]
  );
  const [assetLibraryDir, setAssetLibraryDir] = useState(null);
  const sparkTriage = useMemo(() => {
    const ready = !!token && !!folder;
    // Pictures an earlier Word import left in General's `Spark images/`
    // folder: [{ id, category }], the category being the folder path.
    const looseImages = [];
    sync.linkIndex.records.forEach((r) => {
      if (r.isImage && r.dir && r.dir.startsWith(`${SPARK_IMAGES_FOLDER}/`)) looseImages.push({ id: r.id, category: r.dir.slice(SPARK_IMAGES_FOLDER.length + 1) });
    });
    return {
      projects: scope.projects.map((p) => ({ id: p.id, name: p.name, kinds: codexKindsFor(workspaceStore.workspace, p.id) })),
      // An idea note in General's Ideas folder, plus (once) an index note
      // there that lists every idea with a query block.
      makeIdeaNote: ready
        ? async (fromSparks) => {
            const ideasId = await ensureFolder(folder.id, IDEAS_FOLDER_NAME);
            const hasIndex = sync.filesMeta.some((f) => f.name.toLowerCase() === 'ideas index.md' && (f.parents || []).includes(ideasId));
            if (!hasIndex) await createNoteQuietly(ideasId, 'Ideas index', IDEAS_INDEX_NOTE);
            const name = sparkNoteName(fromSparks[0]);
            return createNoteQuietly(ideasId, name, ideaNoteTemplate(name, fromSparks));
          }
        : null,
      // A Codex entry in a game project, with the spark's text as its first line.
      sendToGame: ready
        ? async (projectId, kind, spark) => {
            const codexId = await ensureFolder(projectId, CODEX_FOLDER_NAME);
            const parentId = await ensureFolder(codexId, kind.plural);
            const name = sparkNoteName(spark);
            return createNoteQuietly(parentId, name, codexEntryTemplate(kind, name).replace(/(\n# [^\n]*\n\n)/, `$1${spark.text}\n\n`));
          }
        : null,
      // One note in Drafts holding the sparks' text, to be written out there.
      makeDraft: ready
        ? async (fromSparks) => {
            const draftsId = await ensureFolder(folder.id, DRAFTS_FOLDER_NAME);
            const name = sparkNoteName(fromSparks[0]);
            return createNoteQuietly(draftsId, name, `# ${name}\n\n${fromSparks.map((s) => s.text).filter(Boolean).join('\n\n')}\n`);
          }
        : null,
      looseImages
    };
  }, [token, folder, sync, scope.projects, scope.id, workspaceStore.workspace, ensureFolder, createNoteQuietly, setScope, openFileInPane, activePaneId]);

  // Props for the Sparks page (a pseudo-file tab, CLAUDE.md 3.6).
  const sparksPage = useMemo(
    () => ({
      triage: sparkTriage,
      similarity: sparkSimilarity,
      sorts: sparkSorts,
      searches: sparkSearches,
      dictionary: workspaceStore.workspace.dictionary,
      token,
      sparks: sparks.sparks,
      loaded: sparks.loaded,
      categoryTree: sparks.categoryTree,
      busy: sparks.busy,
      addSparkCapture: sparks.addSparkCapture,
      uploadSparkImages: sparks.uploadSparkImages,
      deleteSpark: sparks.deleteSpark,
      saveSparks: sparks.saveSparks,
      renameCategory: renameSparkCategoryPath,
      saveCategoryOrder: sparks.saveCategoryOrder,
      filesMeta: sync.filesMeta,
      getBody: vaultIndex.getBody,
      onOpenNote: (id) => openFileInPane(activePaneId, id),
      focusFileId: sparkFocusFileId,
      onClearFocusFile: () => setSparkFocusFileId(null),
      tagRequest: sparkTagRequest,
      onTagRequestHandled: () => setSparkTagRequest(null),
      autoOpenCapture: quickSparkRequested
    }),
    [sparkTriage, sparkSimilarity, sparkSorts, sparkSearches, token, sparks.sparks, sparks.loaded, sparks.categoryTree, renameSparkCategoryPath, sparks.saveCategoryOrder, sparks.busy, sparks.addSparkCapture, sparks.uploadSparkImages, sparks.deleteSpark, sparks.saveSparks, sync.filesMeta, vaultIndex.getBody, openFileInPane, activePaneId, sparkFocusFileId, sparkTagRequest, quickSparkRequested]
  );
  const imageUtility = useMemo(
    () => ({
      token,
      storeImages: [
        ...sync.linkIndex.records.filter((r) => r.isImage || r.kind === 'image'),
        ...sparks.sparks.flatMap((s) => (s.imageFileIds || []).map((id) => ({ id, name: `${s.text || 'Image spark'}.png`, caption: s.text, source: 'spark' })))
      ],
      sparks: sparks.sparks,
      addSparkCapture: sparks.addSparkCapture,
      busy: sparks.busy
    }),
    [token, sync.linkIndex, sparks.sparks, sparks.addSparkCapture, sparks.busy]
  );
  // Props for the Chat page (a pseudo-file tab, CLAUDE.md 3.6).
  // What the chat needs to draw an answer as Markdown, with working [[links]].
  const chatMarkdown = useMemo(
    () => ({
      linkIndex: scopedLinkIndex,
      handlers: {
        token,
        onOpenById: (id) => openFileInPane(activePaneId, id),
        onOpenAsset: (file) => openFileInPane(activePaneId, file.id),
        onCreateOrOpenByName: () => {},
        onOpenTag: () => {}
      }
    }),
    [scopedLinkIndex, token, openFileInPane, activePaneId]
  );
  // The built-in Timeline of the current scope (TimelinePage). `ready` is
  // false while the saved one is unread, so an edit can't replace it.
  const timelinePage = useMemo(() => {
    const save = (doc) =>
      workspaceStore.update((w) => ({ ...w, timelines: { ...w.timelines, [scope.id]: doc } })).catch((err) => window.alert(`Couldn't save the timeline: ${err.message}`));
    const page = {
      scopeId: scope.id,
      scopeName: scope.name,
      doc: workspaceStore.workspace.timelines[scope.id] || null,
      ready: !!token && !!folder && workspaceStore.loaded && !workspaceStore.readFailed,
      readFailed: workspaceStore.readFailed,
      onSave: save
    };
    page.onAddFile = (doc, fileName) => {
      // A `.timeline` file's tracks and events, copied in under new ids.
      save(mergeTimelines(parseTimeline(page.doc ? JSON.stringify(page.doc) : ''), doc, fileName, newId));
      openFileInPane(activePaneId, TIMELINE_FILE_ID);
    };
    return page;
  }, [workspaceStore, scope.id, scope.name, token, folder, openFileInPane, activePaneId]);
  // Opens the Settings page, on `tab` when one is given.
  const openSettings = useCallback(
    (tab) => {
      if (tab) setSettingsTab(tab);
      openFileInPane(activePaneId, SETTINGS_FILE_ID);
    },
    [openFileInPane, activePaneId]
  );
  // Back from adding a drive (server/src/routes/auth.js): show the result.
  useEffect(() => {
    const url = new URL(window.location.href);
    const result = url.searchParams.get('drive');
    if (!result || !folder) return;
    url.searchParams.delete('drive');
    window.history.replaceState({}, '', url);
    openSettings('store');
    if (result === 'same') window.alert('That is the account you are signed in with. Pick a different one.');
    else if (result === 'full') window.alert('No more drives can be added. Remove one first.');
    else if (result !== 'added') window.alert('Could not add the drive.');
  }, [folder, openSettings]);
  const settingsPage = useMemo(
    () => ({
      tab: settingsTab,
      onTab: setSettingsTab,
      appearance: { accent: accentColor, onChange: setAccentColor, themeMode, onThemeMode: setThemeMode, showMentions, onShowMentions: toggleMentions },
      schema: frontmatterSchema,
      onSchema: setFrontmatterSchema,
      store: {
        folderName: folder?.name,
        onChangeFolder: storageType === 'local' ? null : handlePickFolder,
        spaces: {
          activeType: storageType,
          authReady,
          googleConnected: !!googleToken,
          proxyConnected: !!proxyToken,
          onUseLocal: useLocalStorage,
          onConnectGoogle: connectGoogle,
          onPickGoogleFolder: pickGoogleFolder,
          onConnectProxy: connectProxy
        },
        drives: folder && googleToken
          ? {
              rootId: storageType === 'google' ? folder.id : null,
              folders: storageType === 'google' ? sync.foldersMeta : [],
              files: storageType === 'google' ? sync.filesMeta : [],
              internalFolder: storageType === 'google' ? sync.internalFolder : null,
              internalFolders: storageType === 'google' ? sync.internalFolders : [],
              internalFiles: storageType === 'google' ? sync.internalFiles : []
            }
          : null
      }
    }),
    [token, folder, storageType, authReady, googleToken, proxyToken, useLocalStorage, connectGoogle, pickGoogleFolder, connectProxy, sync.foldersMeta, sync.filesMeta, sync.internalFolder, sync.internalFolders, sync.internalFiles, settingsTab, accentColor, themeMode, showMentions, toggleMentions, frontmatterSchema, folder?.name, handlePickFolder]
  );
  // What Chat's lookups read besides notes and sparks (features/chat/chatTools.js).
  const chatLookups = useMemo(
    () => ({
      linksByFileId: sync.linksByFileId,
      linkIndex: scopedLinkIndex,
      backlinkIndex: sync.backlinkIndex,
      dictionary: workspaceStore.workspace.dictionary || [],
      sorts: sparkSorts.sorts,
      searches: sparkSearches.searches,
      timeline: workspaceStore.workspace.timelines[scope.id] || null,
      spaceId: scope.id,
      spaceName: scope.name,
      allSpaceNames,
      getSpaceData,
      byMedia: (kind, list, query) => rankMedia(kind, list.map((s) => mediaIds(kind, s)), query, (id) => driveGetFileBlob(token, id)),
      spaces: allSpaceNames.map((s) => ({ ...s, current: s.id === scope.id }))
    }),
    [sync.linksByFileId, scopedLinkIndex, sync.backlinkIndex, workspaceStore.workspace.dictionary, workspaceStore.workspace.timelines, scope.name, scope.id, allSpaceNames, getSpaceData, token, sparkSorts.sorts, sparkSearches.searches]
  );
  const chatPage = useMemo(
    () => ({
      onOpenSettings: openSettings,
      tree,
      token,
      storeId: folder?.id || '',
      scopeId: scope.rootId,
      lookups: chatLookups,
      sparks: sparks.sparks,
      sparkCategories: sparks.categoryTree,
      chats,
      markdown: chatMarkdown,
      getBody: vaultIndex.getBody,
      getFileContent: (id) => driveGetFileContent(token, id),
      getFileBlob: (id) => driveGetFileBlob(token, id),
      ensureIndexed: vaultIndex.ensureIndexed,
      indexReady: vaultIndex.ready,
      onApplyChanges: applyCompiledChanges,
      pasteRequest: chatPasteRequest,
      onPasteRequestHandled: () => setChatPasteRequest(false),
      onUndoChanges: undoAppliedChanges,
      onOpenNote: (id) => openFileInPane(activePaneId, id),
      onOpenSparks: () => openFileInPane(activePaneId, SPARKS_FILE_ID)
    }),
    [tree, token, folder?.id, scope.rootId, chatLookups, sparks.sparks, sparks.categoryTree, chats, chatMarkdown, vaultIndex.getBody, vaultIndex.ensureIndexed, vaultIndex.ready, applyCompiledChanges, undoAppliedChanges, openFileInPane, activePaneId, chatPasteRequest, openSettings]
  );
  // The `#/spark-quick-add` deep link (above) lands on the Sparks page. It
  // waits for the saved layout to be put back, which would otherwise
  // replace the tab it just opened.
  const clearDeepLinkHash = () => window.history.replaceState(null, '', window.location.pathname + window.location.search);
  const quickSparkOpenedRef = useRef(false);
  useEffect(() => {
    if (!quickSparkRequested || quickSparkOpenedRef.current) return;
    // A vault with no files has no layout to restore; a finished sync says so.
    const nothingToRestore = sync.cacheLoaded && !!sync.lastSyncedAt && sync.filesMeta.length === 0;
    if (!folder?.id || (layoutReadyFor !== folder.id && !nothingToRestore)) return;
    quickSparkOpenedRef.current = true;
    openFileInPane(activePaneId, SPARKS_FILE_ID);
    clearDeepLinkHash();
  }, [quickSparkRequested, openFileInPane, activePaneId, folder?.id, layoutReadyFor, sync.cacheLoaded, sync.lastSyncedAt, sync.filesMeta.length]);

  // The `#/image-utility` deep link (above) lands on the image utility,
  // after the saved layout just like the spark quick-add link.
  const imageUtilityOpenedRef = useRef(false);
  useEffect(() => {
    if (!imageUtilityRequested || imageUtilityOpenedRef.current) return;
    const nothingToRestore = sync.cacheLoaded && !!sync.lastSyncedAt && sync.filesMeta.length === 0;
    if (!folder?.id || (layoutReadyFor !== folder.id && !nothingToRestore)) return;
    imageUtilityOpenedRef.current = true;
    openFileInPane(activePaneId, IMAGE_UTILITY_FILE_ID);
    clearDeepLinkHash();
  }, [imageUtilityRequested, openFileInPane, activePaneId, folder?.id, layoutReadyFor, sync.cacheLoaded, sync.lastSyncedAt, sync.filesMeta.length]);

  // Content of a vector file that is open in a tab, unsaved edits included,
  // so an embed of it (LinkEmbeds.jsx's VectorEmbed) shows what the editor
  // shows. Recreated only when some open drawing's content changes.
  const openVectorSeen = useRef({ contents: new Map(), version: 0 });
  {
    const seen = openVectorSeen.current;
    const now = new Map();
    Object.entries(buffers).forEach(([id, b]) => {
      if (!b.loading && !b.loadError && filesByIdRef.current?.get(id)?.kind === 'vector') now.set(id, b.content);
    });
    if (now.size !== seen.contents.size || [...now].some(([id, c]) => seen.contents.get(id) !== c)) {
      seen.contents = now;
      seen.version += 1;
    }
  }
  const openVectorKey = openVectorSeen.current.version;
  const getOpenContent = useCallback((fileId) => {
    const b = buffersRef.current[fileId];
    return b && !b.loading && !b.loadError && filesByIdRef.current?.get(fileId)?.kind === 'vector' ? b.content : undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openVectorKey]);

  const handlers = useMemo(
    () => ({
      token,
      segments,
      onOpenSegments: () => openFileInPane(activePaneId, SEGMENTS_FILE_ID),
      onOpenById: (id, opts) => {
        openFileInPane(activePaneId, id);
        if (opts?.rowTarget) setPendingRowOpen({ fileId: id, rowTarget: opts.rowTarget });
      },
      onCreateOrOpenByName: (name) => openNoteByName(name),
      onOpenImage: (file) => openFileInPane(activePaneId, file.id),
      onOpenAsset: (file) => openFileInPane(activePaneId, file.id),
      onRenameFile: (fileId, newDisplayName) => handleInlineRenameFile(fileId, newDisplayName),
      onOpenTag: (tag) => {
        setActiveSideView('search');
        setSearchQuery(`tag:${tag}`);
        setMobileDockOpen(true);
      },
      onEditorSelectionChange: setEditorSelectionText,
      registerActiveEditorNav: (fn) => {
        activeEditorNavRef.current = fn;
      },
      onNavigateToHeading: (lineIndex, headingId) => {
        activeEditorNavRef.current?.(lineIndex, headingId);
        setMobileDockOpen(false);
      },
      uploadAttachment: uploadAttachmentFile,
      uploadFiles: token && folder ? (parentId, files) => handleUploadFiles(parentId || scope.rootId, files) : null,
      allTags,
      tagsByFileId,
      linksByFileId: sync.linksByFileId,
      frontmatterSchema: editorSchema,
      getGraphCenterFileId: () => lastNoteFileIdRef.current,
      showInlineMentions: showMentions,
      bookmarkedFiles,
      specialHomeNotes,
      onCreateSpecialNote: handleCreateSpecialNote,
      onDeleteSpecialNote: handleDeleteSpecialNote,
      pagesIndex,
      setNoteProperty,
      workspace: workspaceApi,
      scopedLinkIndex,
      assetLibraryDir,
      ensureVaultIndexed: vaultIndex.ensureIndexed,
      vaultIndexReady: vaultIndex.ready,
      vaultIndexProgress: vaultIndex.progress,
      getBody: vaultIndex.getBody,
      getOpenContent,
      sparksByFileId: sparks.sparksByFileId,
      onOpenSparksForFile: (fileId) => {
        setSparkFocusFileId(fileId);
        setSparkTagRequest(null);
        openFileInPane(activePaneId, SPARKS_FILE_ID);
      },
      // `request` is what SparksPanel's tagRequest takes: { query }, { tag } or { id }.
      onShowSpark: (request) => {
        setSparkFocusFileId(null);
        setSparkTagRequest(request);
        openFileInPane(activePaneId, SPARKS_FILE_ID);
      },
      onToggleNoteTask: toggleNoteTask,
      taskList,
      noteTasksPage,
      sparksPage,
      imageUtility,
      chatPage,
      settingsPage,
      timelinePage,
      onOpenSparks: () => openFileInPane(activePaneId, SPARKS_FILE_ID),
      onResolveConflict: resolveConflict
    }),
    [
      showMentions,
      bookmarkedFiles,
      specialHomeNotes,
      handleCreateSpecialNote,
      handleDeleteSpecialNote,
      token,
      resolveConflict,
      openFileInPane,
      activePaneId,
      openNoteByName,
      handleInlineRenameFile,
      uploadAttachmentFile,
      handleUploadFiles,
      folder,
      allTags,
      tagsByFileId,
      editorSchema,
      setNoteProperty,
      pagesIndex,
      sync.linksByFileId,
      vaultIndex.ensureIndexed,
      vaultIndex.ready,
      vaultIndex.progress,
      vaultIndex.getBody,
      getOpenContent,
      sparks.sparksByFileId,
      taskList,
      noteTasksPage,
      toggleNoteTask,
      sparksPage,
      imageUtility,
      chatPage,
      settingsPage,
      timelinePage,
      workspaceApi,
      scopedLinkIndex,
      assetLibraryDir,
      segments,
      scope.rootId
    ]
  );

  const handlePaletteFilePick = useCallback(
    (file, opts) => {
      setPaletteMode(null);
      openFileInPane(activePaneId, file.id, { ...opts, newTab: opts?.newTab || paletteForceNewTabRef.current });
      paletteForceNewTabRef.current = false;
    },
    [activePaneId, openFileInPane]
  );

  const commands = useMemo(() => {
    if (!folder) return [];
    return [
      { id: 'new-note', label: 'Create new note', icon: <IconFilePlus size={15} />, run: () => handleCreateNoteIn(scope.rootId) },
      { id: 'find-replace', label: 'Find and replace in note', icon: <IconSearch size={15} />, hint: '⌘F', run: () => window.dispatchEvent(new Event('store:editor-find')) },
      { id: 'new-canvas', label: 'Create new canvas', icon: <IconCanvasKind size={15} />, run: () => handleCreateCanvasIn(scope.rootId) },
      { id: 'open-timeline', label: 'Open Timeline', icon: <IconTimeline size={15} />, run: () => openFileInPane(activePaneId, TIMELINE_FILE_ID) },
      { id: 'open-segments', label: 'Open Music segments', icon: <IconAudio size={15} />, run: () => openFileInPane(activePaneId, SEGMENTS_FILE_ID) },
      { id: 'new-song', label: 'Create new song (MIDI editor)', icon: <IconAudio size={15} />, run: () => handleCreateDiagramIn(scope.rootId, 'song') },
      { id: 'open-home', label: 'Open Home and projects', icon: <IconHome size={15} />, run: () => openFileInPane(activePaneId, HOME_FILE_ID) },
      { id: 'open-note-tasks', label: 'Open note tasks', icon: <IconCheckSquare size={15} />, run: () => openFileInPane(activePaneId, NOTE_TASKS_FILE_ID) },
      { id: 'open-chat', label: 'Open Chat (ask your store)', icon: <IconMessage size={15} />, run: () => openFileInPane(activePaneId, CHAT_FILE_ID) },
      { id: 'open-sparks', label: 'Open Sparks', icon: <IconZap size={15} />, run: () => openFileInPane(activePaneId, SPARKS_FILE_ID) },
      { id: 'open-image-utility', label: 'Open image utility', icon: <IconImage size={15} />, run: () => openFileInPane(activePaneId, IMAGE_UTILITY_FILE_ID) },
      { id: 'open-codex', label: 'Open Codex', icon: <IconBook size={15} />, run: () => openFileInPane(activePaneId, CODEX_FILE_ID) },
      { id: 'asset-library', label: 'Open asset library', icon: <IconLibrary size={15} />, run: () => openFileInPane(activePaneId, ASSET_LIBRARY_FILE_ID) },
      { id: 'new-vector', label: 'Create new vector art', icon: <IconVectorKind size={15} />, run: () => handleCreateVectorIn(scope.rootId) },
      { id: 'new-database', label: 'Create new database', icon: <IconDatabase size={15} />, run: () => handleCreateDatabaseIn(scope.rootId) },
      { id: 'new-folder', label: 'Create new folder', icon: <IconFolderPlus size={15} />, run: () => handleCreateFolderIn(scope.rootId) },
      { id: 'toggle-sidebar', label: 'Toggle left sidebar', icon: <IconPanelLeft size={15} />, run: () => setMobileDockOpen((v) => !v) },
      { id: 'split-right', label: 'Split pane right', icon: <IconSplitVertical size={15} />, run: () => splitPane(activePaneId, 'row') },
      { id: 'split-down', label: 'Split pane down', icon: <IconSplitHorizontal size={15} />, run: () => splitPane(activePaneId, 'column') },
      {
        id: 'toggle-mode',
        label: 'Toggle edit / reading view',
        icon: <IconEye size={15} />,
        run: () => {
          const leaf = findLeaf(paneTree, activePaneId);
          const tab = leaf?.tabs.find((t) => t.id === leaf.activeTabId);
          if (tab) toggleTabMode(activePaneId, tab.id);
        }
      },
      { id: 'sync', label: 'Sync store now', icon: <IconRefresh size={15} />, run: () => sync.syncNow() },
      {
        id: 'open-search',
        label: 'Open search',
        icon: <IconSearch size={15} />,
        run: () => {
          setActiveSideView('search');
          setMobileDockOpen(true);
        }
      },
      {
        id: 'open-tags',
        label: 'Open tag pane',
        icon: <IconTag size={15} />,
        run: () => {
          setActiveSideView('tags');
          setMobileDockOpen(true);
        }
      },
      {
        id: 'open-bookmarks',
        label: 'Open bookmarks',
        icon: <IconStar size={15} />,
        run: () => {
          setActiveSideView('bookmarks');
          setMobileDockOpen(true);
        }
      },
      { id: 'open-outline', label: 'Show outline (Details sidebar)', icon: <IconListTree size={15} />, run: () => openDetails('outline') },
      { id: 'open-links', label: 'Show backlinks and links (Details sidebar)', icon: <IconPanelRight size={15} />, run: () => openDetails('links') },
      { id: 'open-graph', label: 'Open graph view', icon: <IconGraph size={15} />, run: () => openGraphInPane() },
      {
        id: 'quick-switcher',
        label: 'Quick switcher: jump to note',
        icon: <IconSearch size={15} />,
        hint: '⌘O',
        run: () => {
          paletteForceNewTabRef.current = false;
          setPaletteMode('switcher');
        }
      },
      { id: 'settings', label: 'Open settings', icon: <IconSettings size={15} />, run: () => openSettings() },
      { id: 'help', label: 'Open help', icon: <IconHelp size={15} />, run: () => openSettings('shortcuts') },
      ...(storageType === 'local'
        ? [{ id: 'cloud-storage', label: 'Connect cloud storage', icon: <IconFolder size={15} />, run: () => openSettings('store') }]
        : [{ id: 'change-folder', label: 'Change store folder', icon: <IconFolder size={15} />, run: handlePickFolder }]),
      ...(googleToken || proxyToken ? [{ id: 'sign-out', label: 'Sign out', icon: <IconLogOut size={15} />, run: signOut }] : [])
    ];
  }, [scope.rootId, folder, storageType, handleCreateNoteIn, handleCreateDatabaseIn, handleCreateCanvasIn, handleCreateDiagramIn, openFileInPane, handleCreateVectorIn, handleCreateFolderIn, activePaneId, splitPane, paneTree, toggleTabMode, sync, handlePickFolder, googleToken, proxyToken, signOut, openGraphInPane, openSettings]);

  const handlePaletteCommand = useCallback((cmd) => {
    setPaletteMode(null);
    cmd.run();
  }, []);

  if (folderRestoring || !folder) {
    const { label, pct } = loadingStepProps({ phase: 'opening', loaded: 0, total: 0 });
    return <OnboardingFlow step="loading" loadingLabel={label} loadingPct={pct} />;
  }
  if (!sync.cacheLoaded) {
    const { label, pct } = loadingStepProps({ phase: 'opening', loaded: 0, total: 0 });
    return <OnboardingFlow step="loading" loadingLabel={label} loadingPct={pct} />;
  }
  if (LINK_PHONE) return <SparkLinkPhone linkPhone={sparks.linkPhone} loaded={sparks.loaded} />;
  if (EMBED_SPARK) {
    return <SparkQuickCapture token={token} sparks={sparks.sparks} loaded={sparks.loaded} busy={sparks.busy} error={sparks.error} filesMeta={sync.filesMeta} getBody={vaultIndex.getBody} onSubmit={sparks.addSparkCapture} suggestSimilar={sparkSimilarity.suggestSimilar} saveSparks={sparks.saveSparks} deleteSpark={sparks.deleteSpark} />;
  }
  if (sync.filesMeta.length === 0 && sync.syncing) {
    const { label, pct } = loadingStepProps(sync.syncProgress);
    return <OnboardingFlow step="loading" loadingLabel={label} loadingPct={pct} />;
  }

  const syncPct = sync.syncProgress.total > 0 ? Math.round((sync.syncProgress.loaded / sync.syncProgress.total) * 100) : null;

  const activeLeafForStatus = findLeaf(paneTree, activePaneId);
  const activeTabForStatus = activeLeafForStatus?.tabs.find((t) => t.id === activeLeafForStatus.activeTabId);
  const activeFileForStatus = activeTabForStatus ? filesById.get(activeTabForStatus.fileId) : null;
  const activeContentForStatus = activeTabForStatus ? buffers[activeTabForStatus.fileId]?.content || '' : '';
  const activeBacklinkCount = activeFileForStatus ? (sync.backlinkIndex.get(activeFileForStatus.id) || new Set()).size : 0;
  const activeIncomingIds = activeFileForStatus ? Array.from(sync.backlinkIndex.get(activeFileForStatus.id) || []) : [];
  const activeOutgoingIds = activeFileForStatus
    ? Array.from(new Set((sync.linksByFileId.get(activeFileForStatus.id) || []).map((l) => resolveLinkTarget(l.target, sync.linkIndex)).filter((r) => r.status === 'resolved').map((r) => r.file.id)))
    : [];
  const currentOpenIds = new Set(collectLeaves(paneTree).flatMap((l) => l.tabs.map((t) => t.fileId)));

  return (
    <div className="app-shell">
      {sync.syncing && syncPct !== null && (
        <div className="topbar-progress">
          <div className="topbar-progress-fill" style={{ width: `${syncPct}%` }} />
        </div>
      )}
      <div className={`workspace ${mobileDockOpen ? 'dock-open' : ''}`}>
        <ActivityBar
          activeView={activeSideView}
          onSetView={(v) => {
            setActiveSideView(v);
            setMobileDockOpen(true);
          }}
          onOpenCommandPalette={() => setPaletteMode('commands')}
          onOpenGraph={() => openGraphInPane()}
          onOpenAssetLibrary={() => {
            openFileInPane(activePaneId, ASSET_LIBRARY_FILE_ID);
            setMobileDockOpen(false);
          }}
          onOpenNoteTasks={() => {
            openFileInPane(activePaneId, NOTE_TASKS_FILE_ID);
            setMobileDockOpen(false);
          }}
          onOpenHome={() => {
            openFileInPane(activePaneId, HOME_FILE_ID);
            setMobileDockOpen(false);
          }}
          onOpenCodex={() => {
            openFileInPane(activePaneId, CODEX_FILE_ID);
            setMobileDockOpen(false);
          }}
          onOpenSparks={() => {
            openFileInPane(activePaneId, SPARKS_FILE_ID);
            setMobileDockOpen(false);
          }}
          onOpenImageUtility={() => {
            openFileInPane(activePaneId, IMAGE_UTILITY_FILE_ID);
            setMobileDockOpen(false);
          }}
          onOpenTimeline={() => {
            openFileInPane(activePaneId, TIMELINE_FILE_ID);
            setMobileDockOpen(false);
          }}
          onOpenChat={() => {
            openFileInPane(activePaneId, CHAT_FILE_ID);
            setMobileDockOpen(false);
          }}
          onOpenSegments={() => {
            openFileInPane(activePaneId, SEGMENTS_FILE_ID);
            setMobileDockOpen(false);
          }}
          onSync={() => sync.syncNow()}
          syncing={sync.syncing}
          onSignOut={googleToken || proxyToken ? signOut : null}
        />
        <div className="side-dock" style={{ width: sideDockWidth }}>
          <ScopeSwitcher
            ws={workspaceApi}
            onOpenHome={() => {
              openFileInPane(activePaneId, HOME_FILE_ID);
              setMobileDockOpen(false);
            }}
          />
          {activeSideView !== 'tools' && (
            <div className="side-tabs">
              {SIDE_TABS.map(([view, Icon, label]) => (
                <button
                  key={view}
                  aria-pressed={activeSideView === view}
                  className={`side-tab ${activeSideView === view ? 'active' : ''}`}
                  title={label}
                  aria-label={label}
                  onClick={() => setActiveSideView(view)}
                >
                  <Icon size={15} />
                </button>
              ))}
            </div>
          )}
          <div className="side-dock-panels">
            {activeSideView === 'explorer' && (
              <ExplorerPanel
                tree={tree}
                title={scope.name}
                otherSpaces={otherSpaces}
                onMoveToSpace={handleMoveToSpace}
                vaultRootId={scope.rootId}
                currentIds={currentOpenIds}
                onOpenFile={handleSidebarOpenFile}
                onOpenImage={handleSidebarOpenImage}
                onCreateNote={handleCreateNoteIn}
                onCreateDatabase={handleCreateDatabaseIn}
                onCreateCanvas={handleCreateCanvasIn}
                onCreateDiagram={handleCreateDiagramIn}
                onCreateVector={handleCreateVectorIn}
                onCreateFolder={handleCreateFolderIn}
                onUploadFiles={handleUploadFiles}
                onDropUpload={handleDropUpload}
                uploadJob={uploadJob ? { ...uploadJob, queued: queuedUploadCount } : null}
                onRename={handleRenameNode}
                onDelete={handleDeleteNode}
                onDeleteMany={handleDeleteMany}
                onMoveNodes={handleMoveNodes}
                canUpload
                bookmarks={bookmarks}
                onToggleBookmark={toggleBookmark}
                onToggleOffline={handleToggleOffline}
                isOfflineExplicit={(id) => offline.offlineRoots.some((root) => root.id === id)}
                isOfflineEffective={(id) => offline.offlineFileIds.has(id) || offline.offlineFolderIds.has(id)}
                offlineMode={!token && !offline.isOnline}
              />
            )}
            {activeSideView === 'search' && (
              <SearchPanel
                query={searchQuery}
                setQuery={setSearchQuery}
                filesMeta={scope.files}
                linkIndex={scopedLinkIndex}
                getBody={vaultIndex.getBody}
                tagsByFileId={tagsByFileId}
                onOpenNote={(id) => openFileInPane(activePaneId, id)}
                indexing={vaultIndex}
                ensureIndexed={vaultIndex.ensureIndexed}
                indexVersion={vaultIndex.version}
                sparks={sparks.sparks}
                getFileContent={chatPage.getFileContent}
                onRewriteNote={token ? rewriteNote : null}
                onOpenSpark={(request) => {
                  setSparkFocusFileId(null);
                  setSparkTagRequest(request);
                  openFileInPane(activePaneId, SPARKS_FILE_ID);
                  setMobileDockOpen(false);
                }}
              />
            )}
            {activeSideView === 'tags' && (
              <TagsPanel
                filesMeta={scope.files}
                getBody={vaultIndex.getBody}
                sparks={sparks.sparks}
                onOpenSparkTag={(tag) => {
                  setSparkFocusFileId(null);
                  setSparkTagRequest({ tag });
                  openFileInPane(activePaneId, SPARKS_FILE_ID);
                  setMobileDockOpen(false);
                }}
                onOpenTag={(tag) => {
                  setActiveSideView('search');
                  setSearchQuery(`tag:${tag}`);
                }}
                indexing={vaultIndex}
                ensureIndexed={vaultIndex.ensureIndexed}
                indexVersion={vaultIndex.version}
              />
            )}
            {activeSideView === 'bookmarks' && (
              <BookmarksPanel
                bookmarks={bookmarks}
                filesMeta={sync.filesMeta}
                onOpenFile={handleSidebarOpenFile}
                onOpenImage={handleSidebarOpenImage}
                onToggleBookmark={toggleBookmark}
              />
            )}
            {activeSideView === 'tools' && (
              <Suspense fallback={null}>
                <ToolsPanel
                  folder={folder}
                  token={token}
                  activeNoteName={activeFileForStatus?.name}
                  activeNoteContent={activeContentForStatus}
                  uploadBinary={driveUploadBinary}
                  records={sync.linkIndex.records}
                  compile={{
                    tree,
                    getBody: vaultIndex.getBody,
                    ensureIndexed: vaultIndex.ensureIndexed,
                    indexReady: vaultIndex.ready,
                    onPasteReply: () => {
                      setChatPasteRequest(true);
                      openFileInPane(activePaneId, CHAT_FILE_ID);
                      setMobileDockOpen(false);
                    }
                  }}
                />
              </Suspense>
            )}
          </div>
          <div className="vault-footer">
            <span className="vault-footer-name">
              <IconFolder size={13} />
              {folder.name}
            </span>
            <div className="vault-footer-actions">
              <button
                className="icon-btn"
                title="Settings and help"
                aria-label="Settings and help"
                onClick={() => {
                  openSettings();
                  setMobileDockOpen(false);
                }}
              >
                <IconSettings size={15} />
              </button>
            </div>
          </div>
        </div>
        <ResizeHandle direction="row" onResize={(dx) => setSideDockWidth((w) => Math.min(480, Math.max(200, w + dx)))} />
        <div className="dock-scrim" onClick={() => setMobileDockOpen(false)} />
        <div className="pane-area">
          <PaneNode
            node={paneTree}
            filesById={filesById}
            linkIndex={sync.linkIndex}
            phantomRecords={phantomRecords}
            buffers={buffers}
            activePaneId={activePaneId}
            onFocusPane={setActivePaneId}
            onSelectTab={selectTab}
            onCloseTab={closeTab}
            onNewTab={(paneId) => {
              setActivePaneId(paneId);
              paletteForceNewTabRef.current = true;
              setPaletteMode('switcher');
            }}
            onSplitTab={splitTabDirect}
            onPopOutTab={popOutTab}
            onCloseOthers={closeOthers}
            onCloseAll={closeAllTabs}
            onTogglePin={togglePinTab}
            onMoveTab={moveTab}
            onMoveTabToSplit={moveTabToNewSplit}
            onToggleDetails={toggleDetails}
            onSplit={splitPane}
            onClosePane={closePane}
            canClosePane={collectLeaves(paneTree).length > 1}
            onBack={(paneId) => navigateHistory(paneId, -1)}
            onForward={(paneId) => navigateHistory(paneId, 1)}
            onToggleMode={toggleTabMode}
            onChange={handleContentChange}
            handlers={handlers}
            backlinkIndex={sync.backlinkIndex}
            allFiles={sync.filesMeta}
            getBody={vaultIndex.getBody}
            bookmarks={bookmarks}
            onToggleBookmark={toggleBookmark}
            onResizeSplit={resizeSplit}
            onToggleDock={() => setMobileDockOpen((v) => !v)}
            pendingRowOpen={pendingRowOpen}
            onConsumeRowOpen={() => setPendingRowOpen(null)}
          />
        </div>
        {detailsOpen && (
          <>
            <ResizeHandle direction="row" onResize={(dx) => setDetailsWidth((w) => Math.min(480, Math.max(200, w - dx)))} />
            <div className="right-scrim" onClick={toggleDetails} />
            <RightSidebar
              file={activeFileForStatus}
              content={activeContentForStatus}
              linkIndex={sync.linkIndex}
              outgoingIds={activeOutgoingIds}
              incomingIds={activeIncomingIds}
              filesById={filesById}
              onOpenFile={(id) => openFileInPane(activePaneId, id)}
              onOpenFullGraph={(id) => {
                // The Graph view reads its settings when it opens: show this note's neighbourhood.
                lastNoteFileIdRef.current = id;
                saveGraphSettings({ ...loadGraphSettings(), localMode: true });
                openGraphInPane();
                // On a phone Details is a drawer over the pane; get it out of the graph's way.
                if (window.matchMedia('(max-width: 820px)').matches) toggleDetails();
              }}
              tab={detailsTab}
              onTab={setDetailsTab}
              reports={linkReports}
              spelling={spellingReport}
              onNavigate={handlers.onNavigateToHeading}
              onClose={toggleDetails}
              width={detailsWidth}
            />
          </>
        )}
      </div>
      {Array.from(poppedOutFileIds).map((fileId) => {
        const file = filesById.get(fileId);
        // The file was deleted/trashed while it happened to be popped out
        // — nothing sensible to show, and handlePopoutClosed will run
        // anyway once the person closes (or already closed) that window.
        if (!file) return null;
        return (
          <PopoutWindow
            key={fileId}
            title={file.name.replace(/\.[^.]+$/i, '')}
            onClose={() => handlePopoutClosed(fileId)}
          >
            <PopoutNotePane
              file={file}
              buffer={buffers[fileId]}
              onChange={(value) => handleContentChange(fileId, value)}
              onSync={() => sync.syncNow()}
              syncing={sync.syncing}
              linkIndex={sync.linkIndex}
              phantomRecords={phantomRecords}
              handlers={handlers}
              backlinkIndex={sync.backlinkIndex}
              allFiles={sync.filesMeta}
              getBody={vaultIndex.getBody}
              pendingRowOpen={pendingRowOpen}
              onConsumeRowOpen={() => setPendingRowOpen(null)}
            />
          </PopoutWindow>
        );
      })}
      <StatusBar
        file={activeFileForStatus}
        content={activeContentForStatus}
        backlinkCount={activeBacklinkCount}
        onOpenLinks={() => openDetails('links')}
        syncing={sync.syncing}
        syncError={sync.syncError}
        dirty={activeTabForStatus ? !!buffers[activeTabForStatus.fileId]?.dirty : false}
        saving={activeTabForStatus ? !!buffers[activeTabForStatus.fileId]?.saving : false}
        selectionText={editorSelectionText}
        appVersion={appUpdate.version}
        updateAvailable={appUpdate.updateAvailable}
        onApplyUpdate={appUpdate.applyUpdate}
        offlineChanges={offline.hasUnsyncedOfflineEdits}
        onSyncOffline={offline.reconcileNow}
      />
      {undoDelete && (
        <div className="toast" role="status" key={undoDelete.key}>
          <span className="toast-text">Deleted "{undoDelete.label}"</span>
          <button className="toast-action" onClick={handleUndoDelete}>
            Undo
          </button>
          <button className="icon-btn" onClick={() => setUndoDelete(null)} aria-label="Dismiss">
            <IconX size={13} />
          </button>
        </div>
      )}
      <OfflineConflictsPanel conflicts={offline.pendingConflicts} onResolve={offline.resolveConflict} />
      {paletteMode && (
        <Suspense fallback={null}>
          <PaletteModal
            mode={paletteMode}
            files={sync.filesMeta}
            commands={commands}
            onClose={() => setPaletteMode(null)}
            onPickFile={handlePaletteFilePick}
            onRunCommand={handlePaletteCommand}
          />
        </Suspense>
      )}
      {showProxyFolderPicker && (
        <ProxyFolderBrowser
          token={proxyToken}
          onPick={handleProxyFolderPicked}
          onCancel={() => setShowProxyFolderPicker(false)}
          variant="modal"
        />
      )}
    </div>
  );
}
