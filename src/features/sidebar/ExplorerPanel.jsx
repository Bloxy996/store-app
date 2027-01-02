import React, { useMemo, useRef, useState } from 'react';

import { ProjectIcon } from '../projects/projectIcons.jsx';
import { ASSET_KIND_ICONS, IconTimeline, IconAudio, IconFlowKind, IconCanvasKind, IconCheck, IconCheckSquare, IconExternalLink, IconFolder, IconX, IconChevronDown, IconChevronRight, IconDatabase, IconEdit, IconFilePlus, IconFolderPlus, IconMoreVertical, IconOfflineAvailable, IconPlus, IconStar, IconStarFilled, IconTrash, IconUpload, IconVectorKind } from '../../components/icons.jsx';
import { WindowedList } from '../../components/WindowedList.jsx';
import { useClickOutside } from '../../hooks/useClickOutside.js';
import { opensInEditorPane } from '../../lib/vaultConfig.js';
import { hasDroppedFiles, readDroppedEntries } from '../../lib/dropEntries.js';


// ---------------------------------------------------------------------------
// File explorer — tree view, drag-and-drop reorganization, and the merged
// "add item" menu (New note / New folder / Upload files) that replaces
// the old separate +note / +folder buttons.
//
// Both the header's "add" menu and each row's "..." menu used to be a
// portaled `DropdownMenu`. Neither has the horizontal-scroll clipping
// problem the tab bar / database view-tabs had, but they're still popups,
// so both are now inline: the add menu opens a panel below the whole
// header row (outside `.side-panel-body`'s scroll area, so it's never
// clipped), and each row's menu opens a small panel directly below that
// one row, as a plain sibling in the vertical tree list — the tree already
// scrolls vertically and already varies row-to-row (folders show children
// below them), so one row temporarily growing to show its own menu is a
// harmless extension of that, not a new layout hazard. Deliberately NOT a
// single shared panel like `DbViewPanel`/`TabBar`'s tab menu: those anchor
// to one fixed-position row, but a file tree can have hundreds of rows at
// arbitrary scroll positions, so a global "one panel, moved to wherever
// was last clicked" would have to either float (a popup again) or yank
// the scroll position around. A per-row local toggle avoids both.
// ---------------------------------------------------------------------------
const DND_MIME = 'application/x-vault-node';
const ROOT_OPEN = (id) => new Set([id]);


function AddMenuButton({ active, onToggle }) {
  return (
    <button className={`icon-btn ${active ? 'active' : ''}`} onClick={onToggle} title="New note, canvas, song, vector art, database, folder, or upload" aria-label="Add">
      <IconPlus size={16} />
    </button>
  );
}


// Rendered by ExplorerPanel as a full-width block below the whole header
// row — not anchored under the button itself — so it pushes the tree down
// in normal flow instead of floating over it, matching the DbViewPanel /
// TabBar-menu-panel convention established for other former popups.
function AddMenuPanel({ onNewNote, onNewDatabase, onNewCanvas, onNewDiagram, onNewVector, onNewFolder, onUploadFiles, canUpload, onClose }) {
  const fileInputRef = useRef(null);
  const run = (fn) => {
    fn();
    onClose();
  };
  return (
    <div className="add-menu-panel-inline">
      <button className="menu-item" onClick={() => run(onNewNote)}>
        <IconFilePlus size={15} />
        <span>New note</span>
      </button>
      <button className="menu-item" onClick={() => run(onNewCanvas)}>
        <IconCanvasKind size={15} />
        <span>New canvas</span>
      </button>
      <button className="menu-item" onClick={() => run(() => onNewDiagram('song'))}>
        <IconAudio size={15} />
        <span>New song</span>
      </button>
      <button className="menu-item" onClick={() => run(onNewVector)}>
        <IconVectorKind size={15} />
        <span>New vector art</span>
      </button>
      <button className="menu-item" onClick={() => run(onNewDatabase)}>
        <IconDatabase size={15} />
        <span>New database</span>
      </button>
      <button className="menu-item" onClick={() => run(onNewFolder)}>
        <IconFolderPlus size={15} />
        <span>New folder</span>
      </button>
      <button
        className="menu-item"
        disabled={!canUpload}
        onClick={() => run(() => (canUpload ? fileInputRef.current?.click() : null))}
      >
        <IconUpload size={15} />
        <span>Upload files{!canUpload ? ' (needs connected storage)' : ''}</span>
      </button>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files?.length) onUploadFiles(Array.from(e.target.files));
          e.target.value = '';
        }}
      />
    </div>
  );
}


// The inline panel for one row's "..." menu — rendered by TreeNode as a
// sibling directly below that row, never portaled.
function TreeItemMenuPanel({ isFolder, isRoot, isSelected, onToggleSelect, onOpenNewTab, canUpload, onNewNote, onNewDatabase, onNewCanvas, onNewDiagram, onNewVector, onNewFolder, onUploadFiles, onRename, onToggleBookmark, isBookmarked, onDelete, onToggleOffline, isOfflineExplicit, onClose }) {
  const fileInputRef = useRef(null);
  const run = (fn) => {
    fn();
    onClose();
  };
  return (
    <div className="tree-menu-panel-inline">
      {isFolder && (
        <button className="menu-item" onClick={() => run(onNewNote)}>
          <IconFilePlus size={14} />
          <span>New note</span>
        </button>
      )}
      {isFolder && (
        <button className="menu-item" onClick={() => run(onNewCanvas)}>
          <IconCanvasKind size={14} />
          <span>New canvas</span>
        </button>
      )}
      {isFolder && (
        <button className="menu-item" onClick={() => run(() => onNewDiagram('song'))}>
          <IconAudio size={14} />
          <span>New song</span>
        </button>
      )}
      {isFolder && (
        <button className="menu-item" onClick={() => run(onNewVector)}>
          <IconVectorKind size={14} />
          <span>New vector art</span>
        </button>
      )}
      {isFolder && (
        <button className="menu-item" onClick={() => run(onNewDatabase)}>
          <IconDatabase size={14} />
          <span>New database</span>
        </button>
      )}
      {isFolder && (
        <button className="menu-item" onClick={() => run(onNewFolder)}>
          <IconFolderPlus size={14} />
          <span>New folder</span>
        </button>
      )}
      {isFolder && (
        <button
          className="menu-item"
          disabled={!canUpload}
          onClick={() => run(() => (canUpload ? fileInputRef.current?.click() : null))}
        >
          <IconUpload size={14} />
          <span>Upload files{!canUpload ? ' (needs connected storage)' : ''}</span>
        </button>
      )}
      {isFolder && !isRoot && <span className="tree-menu-panel-divider" />}
      {!isFolder && onOpenNewTab && (
        <button className="menu-item" onClick={() => run(onOpenNewTab)}>
          <IconExternalLink size={14} />
          <span>Open in new tab</span>
        </button>
      )}
      {!isRoot && (
        <button className="menu-item" onClick={() => run(onToggleSelect)}>
          <IconCheckSquare size={14} />
          <span>{isSelected ? 'Deselect' : 'Select'}</span>
        </button>
      )}
      {!isFolder && (
        <button className="menu-item" onClick={() => run(onToggleBookmark)}>
          {isBookmarked ? <IconStarFilled size={14} /> : <IconStar size={14} />}
          <span>{isBookmarked ? 'Remove bookmark' : 'Bookmark'}</span>
        </button>
      )}
      {!isRoot && <button className="menu-item" onClick={() => run(onToggleOffline)}><IconOfflineAvailable size={14} /><span>{isOfflineExplicit ? 'Remove from offline' : 'Make available offline'}</span></button>}
      {!isRoot && (
        <button className="menu-item" onClick={() => run(onRename)}>
          <IconEdit size={14} />
          <span>Rename</span>
        </button>
      )}
      {!isRoot && (
        <button className="menu-item danger" onClick={() => run(onDelete)}>
          <IconTrash size={14} />
          <span>Delete</span>
        </button>
      )}
      {isFolder && (
        <input
          ref={fileInputRef}
          type="file"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => {
            if (e.target.files?.length) onUploadFiles(Array.from(e.target.files));
            e.target.value = '';
          }}
        />
      )}
    </div>
  );
}


// One row of the tree (a file, or a folder without its children). The
// panel flattens the expanded tree into rows (flattenVisibleRows) and
// renders only the ones near the viewport (WindowedList), so the DOM stays
// small however large the vault is. Memoized so a state change elsewhere
// doesn't re-render every mounted row.
const TreeNode = React.memo(function TreeNodeImpl({
  node,
  depth,
  parentId,
  isSelected,
  selectMode,
  onRowClick,
  onToggleSelect,
  onDragNodes,
  onDropNodes,
  currentIds,
  expanded,
  onToggleExpand,
  onOpenFile,
  onOpenImage,
  onCreateNote,
  onCreateDatabase,
  onCreateCanvas,
  onCreateDiagram,
  onCreateVector,
  onCreateFolder,
  onUploadFiles,
  onRename,
  onDelete,
  canUpload,
  bookmarks,
  onToggleBookmark,
  dragState,
  setDragState,
  isOfflineExplicit,
  isOfflineEffective,
  onToggleOffline,
  offlineMode
}) {
  const indent = { paddingLeft: 6 + depth * 16 };
  const isRoot = !!node.isRoot;
  const isDragOver = dragState.overId === node.id;
  // Dropping on a file means "into the folder this file is in".
  const dropTargetId = node.type === 'folder' ? node.id : parentId;
  const dropProps = {
    onDragOver: (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = hasDroppedFiles(e) ? 'copy' : 'move';
      if (dragState.overId !== dropTargetId) setDragState((s) => ({ ...s, overId: dropTargetId }));
    },
    onDrop: (e) => {
      e.preventDefault();
      e.stopPropagation();
      setDragState({ draggingId: null, overId: null });
      onDropNodes(e, dropTargetId);
    }
  };
  const [menuOpen, setMenuOpen] = useState(false);
  const rowWrapRef = useRef(null);
  useClickOutside([rowWrapRef], () => setMenuOpen(false));

  const handleDragStart = (e) => {
    e.stopPropagation();
    e.dataTransfer.setData(DND_MIME, JSON.stringify({ id: node.id, type: node.type, items: onDragNodes(node) }));
    e.dataTransfer.effectAllowed = 'move';
    setDragState({ draggingId: node.id, overId: null });
  };
  const handleDragEnd = () => setDragState({ draggingId: null, overId: null });

  if (node.type === 'file') {
    const isAsset = !opensInEditorPane(node.kind);
    const isBookmarked = bookmarks.has(node.id);
    const AssetIcon = ASSET_KIND_ICONS[node.kind] || null;
    const unavailable = offlineMode && !isOfflineEffective(node.id);
    const newTab = { ctrlKey: true };
    const openNewTab = () => (isAsset ? onOpenImage(node, newTab) : onOpenFile(node.id, newTab));
    return (
      <div ref={rowWrapRef}>
        <div className={`tree-row ${isSelected ? 'selected' : ''}`} {...dropProps}>
          <button
            className={`tree-item tree-file ${currentIds.has(node.id) ? 'active' : ''} ${unavailable ? 'offline-unavailable' : ''}`}
            aria-selected={isSelected}
            style={indent}
            draggable
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
            onClick={(e) => onRowClick(node, e, () => (unavailable ? window.alert('Reconnect to open this file.') : (isAsset ? onOpenImage(node) : onOpenFile(node.id))))}
            onAuxClick={(e) => {
              if (e.button !== 1 || unavailable) return;
              e.preventDefault();
              openNewTab();
            }}
          >
            {selectMode && <span className={`tree-check ${isSelected ? 'on' : ''}`}>{isSelected && <IconCheck size={10} />}</span>}
            {isBookmarked && <IconStarFilled className="bookmark-dot" size={11} />}
            {isOfflineEffective(node.id) && <IconOfflineAvailable className={`offline-dot ${isOfflineExplicit(node.id) ? 'explicit' : ''}`} size={12} />}
            {AssetIcon && <AssetIcon className="tree-kind-icon" size={13} />}
            <span className="tree-label">{isAsset ? node.name : node.name.replace(/\.[^.]+$/i, '')}</span>
          </button>
          <button
            className={`tree-menu-btn ${menuOpen ? 'active' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen((v) => !v);
            }}
            aria-label="More actions"
          >
            <IconMoreVertical size={14} />
          </button>
        </div>
        {menuOpen && (
          <TreeItemMenuPanel
            isFolder={false}
            isSelected={isSelected}
            onToggleSelect={() => onToggleSelect(node)}
            onOpenNewTab={unavailable ? null : openNewTab}
            isBookmarked={isBookmarked}
            onToggleBookmark={() => onToggleBookmark(node.id)}
            onRename={() => onRename(node)}
            onDelete={() => onDelete(node)}
            onToggleOffline={() => onToggleOffline(node)}
            isOfflineExplicit={isOfflineExplicit(node.id)}
            onClose={() => setMenuOpen(false)}
          />
        )}
      </div>
    );
  }

  const isOpen = expanded.has(node.id);
  return (
    <div ref={rowWrapRef}>
      <div className={`tree-row ${isDragOver ? 'drag-over' : ''} ${isSelected ? 'selected' : ''} ${isRoot ? 'tree-root-row' : ''}`} {...dropProps}>
        <button
          className="tree-item tree-folder"
          style={indent}
          aria-selected={isSelected}
          draggable={!isRoot}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onClick={(e) => onRowClick(node, e, () => onToggleExpand(node.id))}
        >
          {selectMode && !isRoot && <span className={`tree-check ${isSelected ? 'on' : ''}`}>{isSelected && <IconCheck size={10} />}</span>}
          <span className="tree-caret">{isOpen ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}</span>
          <span className="tree-label">{node.name}</span>{isOfflineEffective(node.id) && <IconOfflineAvailable className={`offline-dot ${isOfflineExplicit(node.id) ? 'explicit' : ''}`} size={12} />}
        </button>
        <button
          className={`tree-menu-btn ${menuOpen ? 'active' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            setMenuOpen((v) => !v);
          }}
          aria-label="More actions"
        >
          <IconMoreVertical size={14} />
        </button>
      </div>
      {menuOpen && (
        <TreeItemMenuPanel
          isFolder
          isRoot={isRoot}
          isSelected={isSelected}
          onToggleSelect={() => onToggleSelect(node)}
          canUpload={canUpload}
          onNewNote={() => onCreateNote(node.id)}
          onNewDatabase={() => onCreateDatabase(node.id)}
          onNewCanvas={() => onCreateCanvas(node.id)}
          onNewDiagram={(kind) => onCreateDiagram(node.id, kind)}
          onNewVector={() => onCreateVector(node.id)}
          onNewFolder={() => onCreateFolder(node.id)}
          onUploadFiles={(files) => onUploadFiles(node.id, files)}
          onRename={() => onRename(node)}
          onDelete={() => onDelete(node)}
          onToggleOffline={() => onToggleOffline(node)}
          isOfflineExplicit={isOfflineExplicit(node.id)}
          onClose={() => setMenuOpen(false)}
        />
      )}
    </div>
  );
});


// The rows the tree shows right now, top to bottom: every root node, and
// the children of each expanded folder under its parent.
function flattenVisibleRows(tree, expanded, depth = 0, parentId = null) {
  const rows = [];
  const walk = (nodes, d, pid) =>
    nodes.forEach((node) => {
      rows.push({ node, depth: d, parentId: pid });
      if (node.type === 'folder' && expanded.has(node.id)) walk(node.children, d + 1, node.id);
    });
  walk(tree, depth, parentId);
  return rows;
}


// id -> { node, parentId } for every node under the root.
function indexTree(tree, rootId) {
  const byId = new Map();
  const walk = (nodes, pid) =>
    nodes.forEach((node) => {
      byId.set(node.id, { node, parentId: pid });
      if (node.type === 'folder') walk(node.children, node.id);
    });
  walk(tree, rootId);
  return byId;
}


// The picked nodes minus any that sit inside another picked folder: moving
// or deleting the folder already takes them along.
function topLevelOf(ids, byId) {
  const picked = new Set(ids);
  return ids
    .filter((id) => {
      if (!byId.has(id)) return false;
      for (let p = byId.get(id).parentId; byId.has(p); p = byId.get(p).parentId) if (picked.has(p)) return false;
      return true;
    })
    .map((id) => byId.get(id).node);
}


// "Move to..." for the selection: a filterable list of every folder that can
// take it. The only way to move things on a phone, where rows can't be dragged.
function MoveToPanel({ rootId, rootName, tree, blocked, onPick, spaces = [], onPickSpace }) {
  const [filter, setFilter] = useState('');
  const folders = useMemo(() => {
    const out = [{ id: rootId, name: rootName, depth: 0 }];
    const walk = (nodes, depth, path) =>
      nodes.forEach((n) => {
        if (n.type !== 'folder' || blocked.has(n.id)) return;
        out.push({ id: n.id, name: n.name, depth, path });
        walk(n.children, depth + 1, path ? `${path}/${n.name}` : n.name);
      });
    walk(tree, 1, '');
    return out;
  }, [tree, rootId, rootName, blocked]);
  const q = filter.trim().toLowerCase();
  const shown = q ? folders.filter((f) => f.name.toLowerCase().includes(q)) : folders;
  const shownSpaces = onPickSpace ? spaces.filter((s) => !q || s.name.toLowerCase().includes(q)) : [];
  return (
    <div className="tree-move-panel">
      <input className="tree-move-filter" placeholder="Move to folder…" value={filter} onChange={(e) => setFilter(e.target.value)} autoFocus />
      <div className="tree-move-list">
        {shown.slice(0, 200).map((f) => (
          <button key={f.id} className="menu-item" style={{ paddingLeft: 8 + (q ? 0 : f.depth * 12) }} onClick={() => onPick(f.id)}>
            <IconFolder size={13} />
            <span>{f.name}</span>
            {/* Filtered results lose their indent, so say where each one is. */}
            {q && f.path && <span className="tree-move-path">{f.path}</span>}
          </button>
        ))}
        {shown.length > 200 && <p className="muted small empty-hint">Type to narrow {shown.length} folders.</p>}
        {/* The other spaces (General, Drafts, games): the items land at that space's top level. */}
        {shownSpaces.length > 0 && <div className="tree-move-heading">Another space</div>}
        {shownSpaces.map((s) => (
          <button key={s.id} className="menu-item" onClick={() => onPickSpace(s.id)}>
            <ProjectIcon icon={s.icon} size={13} />
            <span>{s.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}


function collectAllFolderIds(tree) {
  const ids = [];
  const walk = (nodes) =>
    nodes.forEach((n) => {
      if (n.type === 'folder') {
        ids.push(n.id);
        walk(n.children);
      }
    });
  walk(tree);
  return ids;
}


const ExplorerPanel = React.memo(function ExplorerPanel({
  tree,
  vaultRootId,
  currentIds,
  onOpenFile,
  onOpenImage,
  onCreateNote,
  onCreateDatabase,
  onCreateCanvas,
  onCreateDiagram,
  onCreateVector,
  onCreateFolder,
  onUploadFiles,
  onDropUpload,
  uploadJob,
  onRename,
  onDelete,
  onDeleteMany,
  onMoveNodes,
  otherSpaces,
  onMoveToSpace,
  canUpload,
  bookmarks,
  onToggleBookmark,
  isOfflineExplicit = () => false,
  isOfflineEffective = () => false,
  onToggleOffline = () => {},
  offlineMode = false,
  title = 'Files'
}) {
  const [expanded, setExpanded] = useState(new Set());
  const [dragState, setDragState] = useState({ draggingId: null, overId: null });
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const headerWrapRef = useRef(null);
  useClickOutside([headerWrapRef], () => setAddMenuOpen(false));
  const toggleExpand = (id) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  // The store (or project) root is a row of its own at the top, like the
  // workspace folder in VS Code: it is a drop target and carries the "new"
  // menu, but can't be renamed, moved, deleted or selected.
  const [rootOpen, setRootOpen] = useState(true);
  const rootNode = useMemo(() => ({ id: vaultRootId, type: 'folder', name: title, isRoot: true, children: tree }), [vaultRootId, title, tree]);
  const rows = useMemo(
    () => [{ node: rootNode, depth: 0, parentId: null }, ...(rootOpen ? flattenVisibleRows(tree, expanded, 1, vaultRootId) : [])],
    [rootNode, rootOpen, tree, expanded, vaultRootId]
  );
  const byId = useMemo(() => indexTree(tree, vaultRootId), [tree, vaultRootId]);
  const bodyRef = useRef(null);
  const collapseAll = () => setExpanded(new Set());
  const expandAll = () => {
    setRootOpen(true);
    setExpanded(new Set(collectAllFolderIds(tree)));
  };
  const toggleExpandRow = (id) => (id === vaultRootId ? setRootOpen((v) => !v) : toggleExpand(id));

  // Multi-select. Ctrl/Cmd-click toggles a row, Shift-click selects the
  // range from the last clicked row, and Select mode (the header tick box)
  // makes a plain tap toggle, for touch. Ids of rows that have since gone
  // are simply ignored.
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [selectMode, setSelectMode] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const anchorRef = useRef(null);
  const selected = useMemo(() => [...selectedIds].filter((id) => byId.has(id)), [selectedIds, byId]);
  const clearSelection = () => {
    setSelectedIds(new Set());
    setMoveOpen(false);
  };
  const toggleSelect = (node) => {
    if (node.isRoot) return;
    anchorRef.current = node.id;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.has(node.id) ? next.delete(node.id) : next.add(node.id);
      return next;
    });
  };
  const handleRowClick = (node, e, activate) => {
    if (node.isRoot) return activate();
    if (e.shiftKey && anchorRef.current && anchorRef.current !== node.id) {
      const ids = rows.filter((r) => !r.node.isRoot).map((r) => r.node.id);
      const a = ids.indexOf(anchorRef.current);
      const b = ids.indexOf(node.id);
      if (a >= 0 && b >= 0) {
        const range = ids.slice(Math.min(a, b), Math.max(a, b) + 1);
        setSelectedIds((prev) => new Set(e.ctrlKey || e.metaKey ? [...prev, ...range] : range));
        return undefined;
      }
    }
    if (e.ctrlKey || e.metaKey || selectMode) return toggleSelect(node);
    anchorRef.current = node.id;
    if (selectedIds.size) clearSelection();
    return activate();
  };
  // Dragging a selected row carries the whole selection; any other row goes alone.
  const dragNodes = (node) => (selectedIds.has(node.id) ? topLevelOf(selected, byId) : [node]).map((n) => ({ id: n.id, type: n.type }));
  const moveMany = (items, targetId) => {
    // Dropping a selection on one of its own folders, or inside one, would
    // move only part of it: do nothing instead.
    const ids = new Set(items.map((it) => it.id));
    for (let p = targetId; p; p = byId.get(p)?.parentId) if (ids.has(p)) return;
    onMoveNodes(items, targetId);
  };
  const dropNodes = (e, targetId) => {
    if (hasDroppedFiles(e)) {
      // From the computer: upload into the folder dropped on.
      if (!canUpload) window.alert('Uploading files needs connected storage.');
      else onDropUpload(targetId, readDroppedEntries(e.dataTransfer));
      return;
    }
    const raw = e.dataTransfer.getData(DND_MIME);
    if (!raw) return;
    const dragged = JSON.parse(raw);
    moveMany(dragged.items || [dragged], targetId);
  };
  const deleteSelected = () => {
    const nodes = topLevelOf(selected, byId);
    if (!nodes.length) return;
    clearSelection();
    if (nodes.length === 1) onDelete(nodes[0]);
    else onDeleteMany(nodes);
  };
  // Folders the selection can't go into: the selected folders and everything under them.
  const moveBlocked = useMemo(() => new Set(selected.filter((id) => byId.get(id).node.type === 'folder')), [selected, byId]);

  return (
    <div className="side-panel">
      <div ref={headerWrapRef}>
        <div className="side-panel-header">
          <span className="side-panel-title">{title}</span>
          <div className="side-panel-actions">
            <AddMenuButton active={addMenuOpen} onToggle={() => setAddMenuOpen((v) => !v)} />
            <button
              className={`icon-btn ${selectMode ? 'active' : ''}`}
              title="Select mode: tap rows to select several, then move or delete them together (or Ctrl/Cmd-click and Shift-click without it)"
              aria-label="Select mode"
              onClick={() => {
                if (selectMode) clearSelection();
                setSelectMode((v) => !v);
              }}
            >
              <IconCheckSquare size={15} />
            </button>
            <button className="icon-btn" title="Expand all" onClick={expandAll}>
              <IconChevronDown size={15} />
            </button>
            <button className="icon-btn" title="Collapse all" onClick={collapseAll}>
              <IconChevronRight size={15} />
            </button>
          </div>
        </div>
        {addMenuOpen && (
          <AddMenuPanel
            onNewNote={() => onCreateNote(vaultRootId)}
            onNewDatabase={() => onCreateDatabase(vaultRootId)}
            onNewCanvas={() => onCreateCanvas(vaultRootId)}
            onNewDiagram={(kind) => onCreateDiagram(vaultRootId, kind)}
            onNewVector={() => onCreateVector(vaultRootId)}
            onNewFolder={() => onCreateFolder(vaultRootId)}
            onUploadFiles={(files) => onUploadFiles(vaultRootId, files)}
            canUpload={canUpload}
            onClose={() => setAddMenuOpen(false)}
          />
        )}
        {uploadJob && (
          <div className="explorer-upload" role="status">
            <span className="explorer-upload-label">
              {uploadJob.label}
              {uploadJob.total > 0 ? ` ${uploadJob.done} of ${uploadJob.total}` : '…'}
              {uploadJob.queued > 0 ? ` · ${uploadJob.queued} queued` : ''}
            </span>
            <progress className="explorer-upload-bar" {...(uploadJob.total > 0 ? { value: uploadJob.done, max: uploadJob.total } : {})} />
          </div>
        )}
        {selected.length > 0 && (
          <div className="tree-selection-bar">
            <span className="tree-selection-count">{selected.length} selected</span>
            <button className={`tree-bar-btn ${moveOpen ? "active" : ""}`} onClick={() => setMoveOpen((v) => !v)}>Move to…</button>
            <button className="tree-bar-btn danger" onClick={deleteSelected}>Delete</button>
            <button className="icon-btn" title="Deselect all (Esc)" aria-label="Deselect all" onClick={clearSelection}>
              <IconX size={13} />
            </button>
          </div>
        )}
        {selected.length > 0 && moveOpen && (
          <MoveToPanel
            rootId={vaultRootId}
            rootName={title}
            tree={tree}
            blocked={moveBlocked}
            spaces={otherSpaces}
            onPickSpace={
              onMoveToSpace &&
              ((spaceId) => {
                const nodes = topLevelOf(selected, byId).map((n) => ({ id: n.id, type: n.type }));
                clearSelection();
                onMoveToSpace(nodes, spaceId);
              })
            }
            onPick={(targetId) => {
              const nodes = topLevelOf(selected, byId);
              clearSelection();
              moveMany(nodes, targetId);
            }}
          />
        )}
      </div>
      <div
        ref={bodyRef}
        className="side-panel-body file-tree"
        onKeyDown={(e) => {
          if (e.target.closest('input, textarea')) return;
          if (e.key === 'Escape' && selectedIds.size) clearSelection();
          else if (e.key === 'Delete' && selected.length) deleteSelected();
          else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
            e.preventDefault();
            setSelectedIds(new Set(rows.filter((r) => !r.node.isRoot).map((r) => r.node.id)));
          }
        }}
        onClick={(e) => {
          // A click on the empty part of the panel deselects.
          if (!e.target.closest('.tree-row, .tree-menu-panel-inline') && selectedIds.size && !selectMode) clearSelection();
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (dragState.overId !== vaultRootId) setDragState((s) => ({ ...s, overId: vaultRootId }));
        }}
        onDragLeave={(e) => {
          // A drag from the computer fires no dragend here: clear the
          // drop highlight when it leaves the panel.
          if (!e.currentTarget.contains(e.relatedTarget)) setDragState((st) => ({ ...st, overId: null }));
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragState({ draggingId: null, overId: null });
          dropNodes(e, vaultRootId);
        }}
      >
        <WindowedList
          count={rows.length}
          scrollRef={bodyRef}
          renderRow={(i) => (
          <TreeNode
            key={rows[i].node.id}
            node={rows[i].node}
            depth={rows[i].depth}
            parentId={rows[i].parentId}
            isSelected={selectedIds.has(rows[i].node.id)}
            selectMode={selectMode}
            onRowClick={handleRowClick}
            onToggleSelect={toggleSelect}
            onDragNodes={dragNodes}
            onDropNodes={dropNodes}
            currentIds={currentIds}
            expanded={rows[i].node.isRoot ? (rootOpen ? ROOT_OPEN(vaultRootId) : expanded) : expanded}
            onToggleExpand={toggleExpandRow}
            onOpenFile={onOpenFile}
            onOpenImage={onOpenImage}
            onCreateNote={onCreateNote}
            onCreateDatabase={onCreateDatabase}
            onCreateCanvas={onCreateCanvas}
            onCreateDiagram={onCreateDiagram}
            onCreateVector={onCreateVector}
            onCreateFolder={onCreateFolder}
            onUploadFiles={onUploadFiles}
            onRename={onRename}
            onDelete={onDelete}
            canUpload={canUpload}
            bookmarks={bookmarks}
            onToggleBookmark={onToggleBookmark}
            dragState={dragState}
            setDragState={setDragState}
            isOfflineExplicit={isOfflineExplicit}
            isOfflineEffective={isOfflineEffective}
            onToggleOffline={onToggleOffline}
            offlineMode={offlineMode}
          />
          )}
        />
        {tree.length === 0 && <p className="muted small empty-hint">Empty store — use + to add a note.</p>}
        <div className="root-drop-zone" />
      </div>
    </div>
  );
});

export { DND_MIME, AddMenuButton, AddMenuPanel, TreeItemMenuPanel, TreeNode, flattenVisibleRows, collectAllFolderIds, ExplorerPanel };
