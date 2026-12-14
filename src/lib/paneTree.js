// ---------------------------------------------------------------------------
// Split-pane tree math: the recursive layout/tab data structure behind
// PaneNode.jsx's split/close/resize behavior (pure logic, no React).
// ---------------------------------------------------------------------------
import { history } from '@codemirror/commands';

let uidCounter = 0;

function uid(prefix) {
  uidCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${uidCounter}`;
}


function makeTab(fileId, mode = 'edit') {
  return { id: uid('tab'), fileId, mode, history: [fileId], historyIndex: 0 };
}


function makeLeaf(fileId, mode) {
  const tab = makeTab(fileId, mode);
  return { type: 'leaf', id: uid('pane'), tabs: fileId ? [tab] : [], activeTabId: fileId ? tab.id : null };
}


function equalSizes(n) {
  const each = 100 / n;
  return Array.from({ length: n }, () => each);
}


function findLeaf(node, paneId) {
  if (!node) return null;
  if (node.type === 'leaf') return node.id === paneId ? node : null;
  for (const c of node.children) {
    const found = findLeaf(c, paneId);
    if (found) return found;
  }
  return null;
}


function getFirstLeaf(node) {
  if (!node) return null;
  if (node.type === 'leaf') return node;
  return getFirstLeaf(node.children[0]);
}


function collectLeaves(node, out = []) {
  if (!node) return out;
  if (node.type === 'leaf') out.push(node);
  else node.children.forEach((c) => collectLeaves(c, out));
  return out;
}


function updateLeaf(node, paneId, updater) {
  if (node.type === 'leaf') return node.id === paneId ? updater(node) : node;
  return { ...node, children: node.children.map((c) => updateLeaf(c, paneId, updater)) };
}


function updateSplitSizes(node, splitId, sizes) {
  if (node.type === 'leaf') return node;
  if (node.id === splitId) return { ...node, sizes };
  return { ...node, children: node.children.map((c) => updateSplitSizes(c, splitId, sizes)) };
}


function removeLeafFromTree(node, paneId) {
  if (node.type === 'leaf') return node.id === paneId ? null : node;
  const newChildren = node.children.map((c) => removeLeafFromTree(c, paneId)).filter(Boolean);
  if (newChildren.length === 0) return null;
  if (newChildren.length === 1) return newChildren[0];
  return { ...node, children: newChildren, sizes: equalSizes(newChildren.length) };
}


function splitLeafInTree(node, paneId, direction, newLeaf) {
  if (node.type === 'leaf') {
    if (node.id !== paneId) return node;
    return { type: 'split', id: uid('split'), direction, children: [node, newLeaf], sizes: [50, 50] };
  }
  const idx = node.children.findIndex((c) => c.type === 'leaf' && c.id === paneId);
  if (idx !== -1) {
    if (node.direction === direction) {
      const children = node.children.slice();
      children.splice(idx + 1, 0, newLeaf);
      return { ...node, children, sizes: equalSizes(children.length) };
    }
    const children = node.children.slice();
    children[idx] = { type: 'split', id: uid('split'), direction, children: [node.children[idx], newLeaf], sizes: [50, 50] };
    return { ...node, children };
  }
  return { ...node, children: node.children.map((c) => splitLeafInTree(c, paneId, direction, newLeaf)) };
}


// Pinned tabs sit first in the strip, in their existing relative order.
function sortPinnedFirst(tabs) {
  return [...tabs.filter((t) => t.pinned), ...tabs.filter((t) => !t.pinned)];
}


// Drops any leaf left with no tabs after a move, keeping at least one leaf.
function pruneEmptyLeaf(tree, paneId) {
  const leaf = findLeaf(tree, paneId);
  if (leaf && leaf.tabs.length === 0 && collectLeaves(tree).length > 1) return removeLeafFromTree(tree, paneId);
  return tree;
}

function takeTab(tree, paneId, tabId) {
  let taken = null;
  const next = updateLeaf(tree, paneId, (leaf) => {
    const idx = leaf.tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return leaf;
    taken = leaf.tabs[idx];
    const tabs = leaf.tabs.filter((t) => t.id !== tabId);
    const activeTabId = leaf.activeTabId === tabId ? (tabs[idx] || tabs[idx - 1] || null)?.id || null : leaf.activeTabId;
    return { ...leaf, tabs, activeTabId };
  });
  return { next, taken };
}

// Drag-and-drop: move a tab to another pane (or reorder within one),
// inserting before `beforeTabId` or at the end when it is null.
function moveTabInTree(tree, fromPaneId, tabId, toPaneId, beforeTabId = null) {
  if (tabId === beforeTabId || !findLeaf(tree, toPaneId)) return tree;
  const { next, taken } = takeTab(tree, fromPaneId, tabId);
  if (!taken) return tree;
  const placed = updateLeaf(next, toPaneId, (leaf) => {
    const tabs = leaf.tabs.slice();
    const at = beforeTabId ? tabs.findIndex((t) => t.id === beforeTabId) : -1;
    tabs.splice(at === -1 ? tabs.length : at, 0, taken);
    return { ...leaf, tabs: sortPinnedFirst(tabs), activeTabId: taken.id };
  });
  return fromPaneId === toPaneId ? placed : pruneEmptyLeaf(placed, fromPaneId);
}

// Drag-and-drop onto a pane's edge: the tab leaves its pane and becomes a
// new pane split off `targetPaneId`. Returns { tree, paneId } (paneId null
// when nothing changed, e.g. splitting a pane's only tab off itself).
function moveTabToSplit(tree, fromPaneId, tabId, targetPaneId, direction) {
  const from = findLeaf(tree, fromPaneId);
  if (!from || !findLeaf(tree, targetPaneId) || (fromPaneId === targetPaneId && from.tabs.length < 2)) return { tree, paneId: null };
  const { next, taken } = takeTab(tree, fromPaneId, tabId);
  if (!taken) return { tree, paneId: null };
  const newLeaf = { type: 'leaf', id: uid('pane'), tabs: [taken], activeTabId: taken.id };
  return { tree: pruneEmptyLeaf(splitLeafInTree(next, targetPaneId, direction, newLeaf), fromPaneId), paneId: newLeaf.id };
}


// Layout restore: the saved tree minus tabs whose file no longer exists
// (deleted or moved out of the store since), with emptied panes collapsed.
// Null when nothing survives.
function restorePaneTree(node, hasFile) {
  if (!node || typeof node !== 'object') return null;
  if (node.type === 'leaf') {
    const tabs = (Array.isArray(node.tabs) ? node.tabs : []).filter((t) => t && hasFile(t.fileId)).map((t) => {
      const history = (t.history || []).filter(hasFile);
      const at = history.lastIndexOf(t.fileId);
      return { ...t, history: at === -1 ? [t.fileId] : history, historyIndex: at === -1 ? 0 : at };
    });
    if (!tabs.length) return null;
    return { type: 'leaf', id: node.id || uid('pane'), tabs, activeTabId: tabs.some((t) => t.id === node.activeTabId) ? node.activeTabId : tabs[0].id };
  }
  const kept = [];
  const sizes = [];
  (node.children || []).forEach((c, i) => {
    const r = restorePaneTree(c, hasFile);
    if (r) {
      kept.push(r);
      sizes.push(node.sizes?.[i] ?? 0);
    }
  });
  if (!kept.length) return null;
  if (kept.length === 1) return kept[0];
  const total = sizes.reduce((a, b) => a + b, 0);
  return { type: 'split', id: node.id || uid('split'), direction: node.direction === 'column' ? 'column' : 'row', children: kept, sizes: total > 0 ? sizes.map((v) => (v / total) * 100) : equalSizes(kept.length) };
}

export { sortPinnedFirst, moveTabInTree, moveTabToSplit, restorePaneTree, uid, makeTab, makeLeaf, equalSizes, findLeaf, getFirstLeaf, collectLeaves, updateLeaf, updateSplitSizes, removeLeafFromTree, splitLeafInTree };
