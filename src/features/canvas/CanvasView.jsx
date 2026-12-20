import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { IconLoader, IconTrash } from '../../components/icons.jsx';
import { CanvasFilePickerModal } from './CanvasFilePickerModal.jsx';
import { CanvasEdgesLayer, CanvasNode } from './CanvasNode.jsx';
import { CanvasToolbar } from './CanvasToolbar.jsx';
import { CANVAS_COLORS, CANVAS_SHAPES, CANVAS_SHAPE_LABELS, CANVAS_CONNECT_NEAR_PX, CANVAS_GRID_SIZE, CANVAS_MIN_H, CANVAS_MIN_W, CANVAS_MOVE_THRESHOLD, CANVAS_ZOOM_MAX, CANVAS_ZOOM_MIN, canvasHitTest, canvasNearestSide, canvasNodeRect, canvasNodesNear, canvasOppositeSide, canvasSideAnchor, canvasSnap, parseCanvasContent, serializeCanvasState } from './canvasState.js';
import { clamp } from '../../lib/mathUtils.js';
import { uid } from '../../lib/paneTree.js';
import { useOutsideContent } from '../../hooks/useOutsideContent.js';
import { opensInEditorPane } from '../../lib/vaultConfig.js';


const CANVAS_HISTORY_LIMIT = 100;

function ShapeGlyph({ shape }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 };
  return (
    <svg width="18" height="14" viewBox="0 0 18 14" aria-hidden="true">
      {shape === 'ellipse' && <ellipse cx="9" cy="7" rx="7.5" ry="5" {...p} />}
      {shape === 'diamond' && <polygon points="9,1.5 16.5,7 9,12.5 1.5,7" {...p} />}
      {shape === 'note' && <polygon points="1.5,2 13,2 16.5,5.5 16.5,12 1.5,12" {...p} />}
      {shape === 'card' && <path d="M1.5 2h15v10h-15z M4 5.5h7 M4 8.5h5" {...p} />}
      {(shape === 'rect' || shape === 'round') && <rect x="1.5" y="2" width="15" height="10" rx={shape === 'round' ? 5 : 1.5} {...p} />}
    </svg>
  );
}

function CanvasView({ file, content, onChange, handlers, linkIndex, loading, allFiles }) {
  const [state, setState] = useState(() => parseCanvasContent(content));
  const [viewport, setViewport] = useState({ x: 0, y: 0, zoom: 1 });
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [selectedEdgeId, setSelectedEdgeId] = useState(null);
  const [hoveredId, setHoveredId] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [liveOverrides, setLiveOverrides] = useState(null);
  const [marquee, setMarquee] = useState(null);
  const [connecting, setConnecting] = useState(null);
  const [connectTargetId, setConnectTargetId] = useState(null);
  const [nearbyConnectIds, setNearbyConnectIds] = useState(null);
  const [filePickerOpen, setFilePickerOpen] = useState(false);
  const [spaceDown, setSpaceDown] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  // Off by default: nothing snaps unless the user turns this on from the
  // toolbar. See CanvasToolbar's grid-snap button.
  const [snapEnabled, setSnapEnabled] = useState(false);

  const containerRef = useRef(null);
  const dragRef = useRef(null);
  const rafRef = useRef(null);
  const pendingOverridesRef = useRef(null);
  const pointersRef = useRef(new Map());
  const loadedOnceRef = useRef(!loading);

  // Undo/redo: whole-document snapshots, one per commit (a drag commits once, on pointer-up).
  const stateRef = useRef(state);
  stateRef.current = state;
  const history = useRef({ past: [], future: [] });
  const [, setHistoryTick] = useState(0);
  // This component mounts once per open tab and its local state is the
  // source of truth, except for content it did not send itself: the file
  // arriving from Drive after an empty start (see ensureFileLoaded in App),
  // and a change written from outside (Chat's card and arrow commands),
  // which becomes one more step the board's own undo can take back.
  const sent = useOutsideContent(content, loading, (text) => {
    history.current = loadedOnceRef.current ? { past: [...history.current.past.slice(-(CANVAS_HISTORY_LIMIT - 1)), stateRef.current], future: [] } : { past: [], future: [] };
    loadedOnceRef.current = true;
    setEditingId(null);
    setState(parseCanvasContent(text));
    setHistoryTick((t) => t + 1);
  });
  useEffect(() => {
    if (!loading) loadedOnceRef.current = true;
  }, [loading]);
  const apply = useCallback(
    (next) => {
      stateRef.current = next;
      setState(next);
      const text = serializeCanvasState(next);
      sent(text);
      onChange(text);
      setHistoryTick((t) => t + 1);
    },
    [onChange, sent]
  );
  const commit = useCallback(
    (updater) => {
      const prev = stateRef.current;
      const next = typeof updater === 'function' ? updater(prev) : updater;
      if (next === prev) return;
      history.current = { past: [...history.current.past.slice(-(CANVAS_HISTORY_LIMIT - 1)), prev], future: [] };
      apply(next);
    },
    [apply]
  );
  const stepHistory = useCallback(
    (from, to) => {
      const h = history.current;
      if (!h[from].length) return;
      const next = h[from][h[from].length - 1];
      history.current = { ...h, [from]: h[from].slice(0, -1), [to]: [...h[to], stateRef.current] };
      setSelectedIds(new Set());
      setSelectedEdgeId(null);
      setEditingId(null);
      apply(next);
    },
    [apply]
  );
  const undo = useCallback(() => stepHistory('past', 'future'), [stepHistory]);
  const redo = useCallback(() => stepHistory('future', 'past'), [stepHistory]);

  const allFilesById = useMemo(() => new Map((allFiles || []).map((f) => [f.id, f])), [allFiles]);

  const nodesForRender = useMemo(() => {
    if (!liveOverrides) return state.nodes;
    return state.nodes.map((n) => (liveOverrides.has(n.id) ? { ...n, ...liveOverrides.get(n.id) } : n));
  }, [state.nodes, liveOverrides]);

  const scheduleLiveOverrides = useCallback((map) => {
    pendingOverridesRef.current = map;
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      setLiveOverrides(pendingOverridesRef.current);
    });
  }, []);

  useEffect(() => () => rafRef.current && cancelAnimationFrame(rafRef.current), []);

  const screenToWorld = useCallback(
    (sx, sy) => {
      const rect = containerRef.current.getBoundingClientRect();
      return { x: (sx - rect.left - viewport.x) / viewport.zoom, y: (sy - rect.top - viewport.y) / viewport.zoom };
    },
    [viewport]
  );

  const zoomBy = useCallback((factor, centerScreen) => {
    setViewport((v) => {
      const nextZoom = clamp(v.zoom * factor, CANVAS_ZOOM_MIN, CANVAS_ZOOM_MAX);
      const rect = containerRef.current.getBoundingClientRect();
      const cx = centerScreen ? centerScreen.x - rect.left : rect.width / 2;
      const cy = centerScreen ? centerScreen.y - rect.top : rect.height / 2;
      const worldX = (cx - v.x) / v.zoom;
      const worldY = (cy - v.y) / v.zoom;
      return { x: cx - worldX * nextZoom, y: cy - worldY * nextZoom, zoom: nextZoom };
    });
  }, []);

  const fitToContent = useCallback(() => {
    if (!containerRef.current) return;
    if (!state.nodes.length) {
      setViewport({ x: 0, y: 0, zoom: 1 });
      return;
    }
    const xs = state.nodes.flatMap((n) => [n.x, n.x + n.width]);
    const ys = state.nodes.flatMap((n) => [n.y, n.y + n.height]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const rect = containerRef.current.getBoundingClientRect();
    const pad = 60;
    const zoom = clamp(
      Math.min((rect.width - pad * 2) / Math.max(1, maxX - minX), (rect.height - pad * 2) / Math.max(1, maxY - minY)),
      CANVAS_ZOOM_MIN,
      1.5
    );
    setViewport({ x: rect.width / 2 - ((minX + maxX) / 2) * zoom, y: rect.height / 2 - ((minY + maxY) / 2) * zoom, zoom });
  }, [state.nodes]);

  useEffect(() => {
    const raf = requestAnimationFrame(() => fitToContent());
    return () => cancelAnimationFrame(raf);
    // Only re-fit when a different canvas file is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.id]);

  // Space bar toggles pan-drag mode (Obsidian convention): plain click-drag
  // on empty canvas draws a selection box; hold Space (or use a middle-
  // mouse / one-finger touch drag) to pan instead.
  useEffect(() => {
    const kd = (e) => {
      if (e.code === 'Space' && !e.repeat && document.activeElement?.tagName !== 'TEXTAREA') setSpaceDown(true);
    };
    const ku = (e) => {
      if (e.code === 'Space') setSpaceDown(false);
    };
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    return () => {
      window.removeEventListener('keydown', kd);
      window.removeEventListener('keyup', ku);
    };
  }, []);

  // Wheel is attached natively (not passive) so preventDefault actually
  // stops the page from scrolling/zooming underneath the canvas.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        zoomBy(Math.exp(-e.deltaY * 0.012), { x: e.clientX, y: e.clientY });
      } else {
        setViewport((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomBy]);

  const deleteSelection = useCallback(() => {
    if (selectedEdgeId) {
      commit((s) => ({ ...s, edges: s.edges.filter((e) => e.id !== selectedEdgeId) }));
      setSelectedEdgeId(null);
      return;
    }
    if (!selectedIds.size) return;
    commit((s) => ({
      ...s,
      nodes: s.nodes.filter((n) => !selectedIds.has(n.id)),
      edges: s.edges.filter((e) => !selectedIds.has(e.fromNode) && !selectedIds.has(e.toNode))
    }));
    setSelectedIds(new Set());
  }, [selectedIds, selectedEdgeId, commit]);

  // Shape applies to text cards only; 'card' (the plain card) is stored as no shape.
  const selectedTextNodes = state.nodes.filter((n) => selectedIds.has(n.id) && n.type === 'text');
  const setSelectionShape = (shape) => {
    commit((s) => ({
      ...s,
      nodes: s.nodes.map((n) => {
        if (!selectedIds.has(n.id) || n.type !== 'text') return n;
        const { shape: _old, ...rest } = n;
        return shape === 'card' ? rest : { ...rest, shape };
      })
    }));
  };
  const setSelectionColor = (color) => {
    if (!selectedIds.size) return;
    commit((s) => ({ ...s, nodes: s.nodes.map((n) => (selectedIds.has(n.id) ? { ...n, color } : n)) }));
  };

  const commitTextEdit = useCallback(
    (id, text) => {
      setEditingId(null);
      // Leaving a card without changing its text is not an edit, so it keeps Redo.
      commit((s) => (s.nodes.some((n) => n.id === id && n.text !== text) ? { ...s, nodes: s.nodes.map((n) => (n.id === id ? { ...n, text } : n)) } : s));
    },
    [commit]
  );

  const onBgPointerDown = useCallback(
    (e) => {
      containerRef.current.focus();
      containerRef.current.setPointerCapture(e.pointerId);
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointersRef.current.size >= 2) {
        const pts = Array.from(pointersRef.current.values());
        dragRef.current = {
          mode: 'pinch',
          startDist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1,
          startMid: { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 },
          startViewport: viewport
        };
        return;
      }
      // Plain click-and-drag on empty canvas pans by default — this used to
      // require the middle mouse button, which has no equivalent on a
      // trackpad. Middle-click and space+drag still work too (muscle
      // memory / mouse users), and two-finger trackpad scroll already pans
      // via the wheel handler below. Box-select now needs Shift held, the
      // same modifier already used to multi-select individual cards.
      const marqueeMode = e.button === 0 && e.shiftKey && !spaceDown;
      if (!marqueeMode) {
        setIsPanning(true);
        dragRef.current = { mode: 'pan', startClient: { x: e.clientX, y: e.clientY }, startViewport: viewport };
      } else {
        const world = screenToWorld(e.clientX, e.clientY);
        setSelectedIds(new Set());
        setSelectedEdgeId(null);
        dragRef.current = { mode: 'marquee', startWorld: world };
        setMarquee({ x0: world.x, y0: world.y, x1: world.x, y1: world.y });
      }
    },
    [viewport, spaceDown, screenToWorld]
  );

  const onBackgroundDoubleClick = useCallback(
    (e) => {
      const world = screenToWorld(e.clientX, e.clientY);
      const newNode = { id: uid('node'), type: 'text', x: world.x - 90, y: world.y - 30, width: 200, height: 80, text: '' };
      commit((s) => ({ ...s, nodes: [...s.nodes, newNode] }));
      setSelectedIds(new Set([newNode.id]));
      setEditingId(newNode.id);
    },
    [screenToWorld, commit]
  );

  const beginMove = useCallback(
    (e, node) => {
      if (editingId === node.id) return;
      // A touch starting inside an embedded note preview that actually
      // overflows: bail out before touching anything (no stopPropagation,
      // no preventDefault, no pointer capture) so the browser's own touch
      // scrolling — allowed in by `.canvas-node:has(.canvas-embed-note-
      // body)`'s `pan-y` in canvas.css — owns this gesture instead of us
      // dragging the card. A card whose content doesn't overflow falls
      // through to the normal drag path below unaffected.
      if (e.pointerType !== 'mouse') {
        const scrollEl = e.target.closest?.('.canvas-embed-note-body');
        if (scrollEl && scrollEl.scrollHeight > scrollEl.clientHeight + 1) return;
      }
      e.stopPropagation();
      // Touch-only: without this, iOS/Android still arm their own
      // scroll/long-press gesture recognizer alongside ours even though
      // .canvas-surface has touch-action:none, because that ancestor value
      // isn't reliably honored for a nested hit target on every mobile
      // WebKit/Blink build. The drag would then follow the finger for the
      // first few pixels (our pointermove handler), then the browser's own
      // gesture would win and fire pointercancel, snapping the node back —
      // exactly the "follows then stops" symptom. preventDefault() here
      // suppresses that native gesture for this pointer without affecting
      // the click/dblclick that still follow (see setPointerCapture note
      // below for why those still work).
      if (e.pointerType !== 'mouse') e.preventDefault();
      containerRef.current.focus();
      // Capture on the node's own element, not the container: capturing on
      // an ancestor makes the browser retarget the click/dblclick events
      // that follow this pointerdown to the capturing element instead of
      // the node underneath the cursor, so a double-click here was being
      // reported to canvas-surface as a background double-click (creating
      // a stray node) rather than to the node (entering text-edit mode).
      e.currentTarget.setPointerCapture(e.pointerId);
      let ids;
      if (e.shiftKey) {
        ids = new Set(selectedIds);
        ids.has(node.id) ? ids.delete(node.id) : ids.add(node.id);
        setSelectedIds(ids);
      } else if (selectedIds.has(node.id)) {
        ids = selectedIds;
      } else {
        ids = new Set([node.id]);
        setSelectedIds(ids);
      }
      setSelectedEdgeId(null);
      let dragIds = Array.from(ids);
      if (node.type === 'group') {
        const r = canvasNodeRect(node);
        const contained = state.nodes
          .filter((n) => n.id !== node.id && n.type !== 'group' && n.x >= r.left && n.y >= r.top && n.x + n.width <= r.right && n.y + n.height <= r.bottom)
          .map((n) => n.id);
        dragIds = Array.from(new Set([...dragIds, ...contained]));
      }
      const startPositions = new Map(state.nodes.filter((n) => dragIds.includes(n.id)).map((n) => [n.id, { x: n.x, y: n.y }]));
      dragRef.current = { mode: 'move', ids: dragIds, startPositions, startWorld: screenToWorld(e.clientX, e.clientY), moved: false };
    },
    [editingId, selectedIds, state.nodes, screenToWorld]
  );

  const beginResize = useCallback(
    (e, node) => {
      e.stopPropagation();
      if (e.pointerType !== 'mouse') e.preventDefault(); // see beginMove
      e.currentTarget.setPointerCapture(e.pointerId);
      dragRef.current = { mode: 'resize', id: node.id, startW: node.width, startH: node.height, startWorld: screenToWorld(e.clientX, e.clientY), moved: false };
    },
    [screenToWorld]
  );

  const beginConnect = useCallback((e, node, side) => {
    e.stopPropagation();
    if (e.pointerType !== 'mouse') e.preventDefault(); // see beginMove
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = canvasSideAnchor(node, side);
    dragRef.current = { mode: 'connect', fromNodeId: node.id, fromSide: side, startClient: { x: e.clientX, y: e.clientY } };
    setConnecting({ fromNodeId: node.id, fromSide: side, fromPt: pt, toPt: pt });
  }, []);

  const onNodeDoubleClick = useCallback(
    (e, node) => {
      e.stopPropagation();
      if (node.type === 'text') {
        setSelectedIds(new Set([node.id]));
        setEditingId(node.id);
      } else if (node.type === 'group') {
        const label = window.prompt('Group name:', node.label || '');
        if (label != null) commit((s) => ({ ...s, nodes: s.nodes.map((n) => (n.id === node.id ? { ...n, label } : n)) }));
      } else if (node.type === 'file') {
        const meta = allFilesById.get(node.file);
        if (meta) (opensInEditorPane(meta.kind) ? handlers.onOpenById(meta.id) : handlers.onOpenAsset(meta));
      } else if (node.type === 'link') {
        window.open(node.url, '_blank', 'noreferrer');
      }
    },
    [commit, allFilesById, handlers]
  );

  const onEdgeDoubleClick = useCallback(
    (edgeId) => {
      const edge = state.edges.find((e) => e.id === edgeId);
      const label = window.prompt('Edge label:', edge?.label || '');
      if (label != null) commit((s) => ({ ...s, edges: s.edges.map((e) => (e.id === edgeId ? { ...e, label } : e)) }));
    },
    [state.edges, commit]
  );

  const onContainerPointerMove = (e) => {
    if (pointersRef.current.has(e.pointerId)) pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.mode === 'pan') {
      const dx = e.clientX - drag.startClient.x;
      const dy = e.clientY - drag.startClient.y;
      setViewport({ ...drag.startViewport, x: drag.startViewport.x + dx, y: drag.startViewport.y + dy });
    } else if (drag.mode === 'pinch') {
      const pts = Array.from(pointersRef.current.values());
      if (pts.length < 2) return;
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      const nextZoom = clamp(drag.startViewport.zoom * (dist / drag.startDist), CANVAS_ZOOM_MIN, CANVAS_ZOOM_MAX);
      const rect = containerRef.current.getBoundingClientRect();
      const worldX = (drag.startMid.x - rect.left - drag.startViewport.x) / drag.startViewport.zoom;
      const worldY = (drag.startMid.y - rect.top - drag.startViewport.y) / drag.startViewport.zoom;
      setViewport({ x: mid.x - rect.left - worldX * nextZoom, y: mid.y - rect.top - worldY * nextZoom, zoom: nextZoom });
    } else if (drag.mode === 'marquee') {
      const world = screenToWorld(e.clientX, e.clientY);
      setMarquee({ x0: drag.startWorld.x, y0: drag.startWorld.y, x1: world.x, y1: world.y });
    } else if (drag.mode === 'move') {
      const world = screenToWorld(e.clientX, e.clientY);
      const dx = world.x - drag.startWorld.x;
      const dy = world.y - drag.startWorld.y;
      if (drag.moved || Math.abs(dx) > CANVAS_MOVE_THRESHOLD || Math.abs(dy) > CANVAS_MOVE_THRESHOLD) {
        drag.moved = true;
        const overrides = new Map();
        drag.ids.forEach((id) => {
          const base = drag.startPositions.get(id);
          if (base) overrides.set(id, { x: base.x + dx, y: base.y + dy });
        });
        scheduleLiveOverrides(overrides);
      }
    } else if (drag.mode === 'resize') {
      const world = screenToWorld(e.clientX, e.clientY);
      const w = Math.max(CANVAS_MIN_W, drag.startW + (world.x - drag.startWorld.x));
      const h = Math.max(CANVAS_MIN_H, drag.startH + (world.y - drag.startWorld.y));
      if (w !== drag.startW || h !== drag.startH) drag.moved = true;
      scheduleLiveOverrides(new Map([[drag.id, { width: w, height: h }]]));
    } else if (drag.mode === 'connect') {
      const world = screenToWorld(e.clientX, e.clientY);
      setConnecting((c) => c && { ...c, toPt: world });
      // Highlight whatever existing card the pointer is over so it's clear
      // a drop here will connect to it, instead of silently succeeding (or
      // silently missing and creating a new card) with no visual feedback.
      const target = canvasHitTest(state.nodes, world, drag.fromNodeId);
      setConnectTargetId(target ? target.id : null);
      // Also reveal the 4 dots on any card within a screen-constant radius
      // of the pointer (not just the one directly under it), so the user
      // can see and drag onto a precise connection point on a nearby card
      // instead of only ever landing a plain body-to-body edge.
      setNearbyConnectIds(canvasNodesNear(state.nodes, world, drag.fromNodeId, CANVAS_CONNECT_NEAR_PX / viewport.zoom));
    }
  };

  const onContainerPointerUp = (e) => {
    pointersRef.current.delete(e.pointerId);
    const drag = dragRef.current;
    dragRef.current = null;
    setIsPanning(false);
    if (!drag) return;
    if (drag.mode === 'marquee') {
      const m = marquee;
      setMarquee(null);
      if (m) {
        const box = { x0: Math.min(m.x0, m.x1), y0: Math.min(m.y0, m.y1), x1: Math.max(m.x0, m.x1), y1: Math.max(m.y0, m.y1) };
        const ids = state.nodes.filter((n) => n.x < box.x1 && n.x + n.width > box.x0 && n.y < box.y1 && n.y + n.height > box.y0).map((n) => n.id);
        if (ids.length) setSelectedIds(new Set(ids));
      }
    } else if (drag.mode === 'move' || drag.mode === 'resize') {
      if (drag.moved && pendingOverridesRef.current) {
        const overrides = pendingOverridesRef.current;
        // Snap on commit only (not on every live-preview frame), so the
        // card still glides smoothly under the pointer while dragging and
        // only jumps to the grid once at drop — same feel as Obsidian's
        // canvas snap.
        commit((s) => ({
          ...s,
          nodes: s.nodes.map((n) => {
            if (!overrides.has(n.id)) return n;
            const patch = overrides.get(n.id);
            const snapped = { ...patch };
            if ('x' in snapped) snapped.x = canvasSnap(snapped.x, snapEnabled);
            if ('y' in snapped) snapped.y = canvasSnap(snapped.y, snapEnabled);
            if ('width' in snapped) snapped.width = canvasSnap(snapped.width, snapEnabled);
            if ('height' in snapped) snapped.height = canvasSnap(snapped.height, snapEnabled);
            return { ...n, ...snapped };
          })
        }));
      }
      setLiveOverrides(null);
      pendingOverridesRef.current = null;
    } else if (drag.mode === 'connect') {
      const world = screenToWorld(e.clientX, e.clientY);
      const dist = Math.hypot(e.clientX - (drag.startClient?.x ?? e.clientX), e.clientY - (drag.startClient?.y ?? e.clientY));
      const target = canvasHitTest(state.nodes, world, drag.fromNodeId);
      if (target) {
        const toSide = canvasNearestSide(target, world);
        commit((s) => ({ ...s, edges: [...s.edges, { id: uid('edge'), fromNode: drag.fromNodeId, fromSide: drag.fromSide, toNode: target.id, toSide }] }));
      } else if (dist > 12) {
        const newNode = { id: uid('node'), type: 'text', x: world.x - 90, y: world.y - 30, width: 180, height: 60, text: '' };
        const toSide = canvasOppositeSide(drag.fromSide);
        commit((s) => ({
          ...s,
          nodes: [...s.nodes, newNode],
          edges: [...s.edges, { id: uid('edge'), fromNode: drag.fromNodeId, fromSide: drag.fromSide, toNode: newNode.id, toSide }]
        }));
        setSelectedIds(new Set([newNode.id]));
        setEditingId(newNode.id);
      }
      setConnecting(null);
      setConnectTargetId(null);
      setNearbyConnectIds(null);
    }
  };

  const onKeyDown = (e) => {
    if (editingId) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      deleteSelection();
    } else if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
      e.preventDefault();
      if (e.key.toLowerCase() === 'y' || e.shiftKey) redo();
      else undo();
    } else if (e.key === 'Escape') {
      setSelectedIds(new Set());
      setSelectedEdgeId(null);
      setConnecting(null);
      setConnectTargetId(null);
      setNearbyConnectIds(null);
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      setSelectedIds(new Set(state.nodes.map((n) => n.id)));
    } else if ((e.metaKey || e.ctrlKey) && (e.key === '=' || e.key === '+')) {
      e.preventDefault();
      zoomBy(1.2);
    } else if ((e.metaKey || e.ctrlKey) && e.key === '-') {
      e.preventDefault();
      zoomBy(1 / 1.2);
    } else if ((e.metaKey || e.ctrlKey) && e.key === '0') {
      e.preventDefault();
      setViewport((v) => ({ ...v, zoom: 1 }));
    }
  };

  const centerWorld = useCallback(() => {
    const rect = containerRef.current.getBoundingClientRect();
    return screenToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
  }, [screenToWorld]);

  const addTextNodeAtCenter = () => {
    const world = centerWorld();
    const newNode = { id: uid('node'), type: 'text', x: world.x - 100, y: world.y - 40, width: 200, height: 90, text: '' };
    commit((s) => ({ ...s, nodes: [...s.nodes, newNode] }));
    setSelectedIds(new Set([newNode.id]));
    setEditingId(newNode.id);
  };
  const addLinkNodeAtCenter = () => {
    const url = window.prompt('URL to embed:');
    if (!url || !url.trim()) return;
    const world = centerWorld();
    const newNode = { id: uid('node'), type: 'link', x: world.x - 110, y: world.y - 30, width: 240, height: 56, url: url.trim() };
    commit((s) => ({ ...s, nodes: [...s.nodes, newNode] }));
    setSelectedIds(new Set([newNode.id]));
  };
  const addGroupAtCenter = () => {
    const world = centerWorld();
    const newNode = { id: uid('node'), type: 'group', x: world.x - 160, y: world.y - 110, width: 320, height: 220, label: 'Group' };
    commit((s) => ({ ...s, nodes: [newNode, ...s.nodes] }));
    setSelectedIds(new Set([newNode.id]));
  };
  const addFileNodeFromPicker = (fileMeta) => {
    setFilePickerOpen(false);
    const world = centerWorld();
    const isMedia = fileMeta.kind === 'image' || fileMeta.kind === 'video' || fileMeta.kind === 'audio';
    const newNode = {
      id: uid('node'),
      type: 'file',
      x: world.x - 150,
      y: world.y - 100,
      width: 300,
      height: isMedia ? 220 : 260,
      file: fileMeta.id
    };
    commit((s) => ({ ...s, nodes: [...s.nodes, newNode] }));
    setSelectedIds(new Set([newNode.id]));
  };

  if (loading) {
    return (
      <div className="db-loading">
        <IconLoader size={18} /> Loading canvas…
      </div>
    );
  }

  const selectionBounds =
    selectedIds.size > 0
      ? (() => {
          const nodes = nodesForRender.filter((n) => selectedIds.has(n.id));
          if (!nodes.length) return null;
          const minX = Math.min(...nodes.map((n) => n.x));
          const minY = Math.min(...nodes.map((n) => n.y));
          return { x: minX * viewport.zoom + viewport.x, y: minY * viewport.zoom + viewport.y };
        })()
      : null;

  return (
    <div className="canvas-view">
      <CanvasToolbar
        zoom={viewport.zoom}
        onZoomIn={() => zoomBy(1.2)}
        onZoomOut={() => zoomBy(1 / 1.2)}
        onZoomReset={() => setViewport((v) => ({ ...v, zoom: 1 }))}
        onFitToContent={fitToContent}
        onUndo={undo}
        onRedo={redo}
        canUndo={history.current.past.length > 0}
        canRedo={history.current.future.length > 0}
        onAddText={addTextNodeAtCenter}
        onAddFile={() => setFilePickerOpen(true)}
        onAddLink={addLinkNodeAtCenter}
        onAddGroup={addGroupAtCenter}
        snapEnabled={snapEnabled}
        onToggleSnap={() => setSnapEnabled((v) => !v)}
      />
      {filePickerOpen && <CanvasFilePickerModal files={allFiles || []} onPick={addFileNodeFromPicker} onClose={() => setFilePickerOpen(false)} />}
      <div
        className={`canvas-surface ${isPanning || spaceDown ? 'panning' : ''}`}
        ref={containerRef}
        tabIndex={0}
        style={{ backgroundPosition: `${viewport.x}px ${viewport.y}px`, backgroundSize: `${22 * viewport.zoom}px ${22 * viewport.zoom}px` }}
        onPointerDown={(e) => {
          if (e.target === containerRef.current || e.target.classList.contains('canvas-world')) onBgPointerDown(e);
        }}
        onPointerMove={onContainerPointerMove}
        onPointerUp={onContainerPointerUp}
        onPointerCancel={onContainerPointerUp}
        onDoubleClick={(e) => {
          if (e.target === containerRef.current || e.target.classList.contains('canvas-world')) onBackgroundDoubleClick(e);
        }}
        onKeyDown={onKeyDown}
      >
        <div className="canvas-world" style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})` }}>
          <CanvasEdgesLayer
            nodes={nodesForRender}
            edges={state.edges}
            selectedEdgeId={selectedEdgeId}
            connecting={connecting}
            onSelectEdge={setSelectedEdgeId}
            onDoubleClickEdge={onEdgeDoubleClick}
          />
          {nodesForRender.map((node) => (
            <CanvasNode
              key={node.id}
              node={node}
              selected={selectedIds.has(node.id)}
              hovered={hoveredId === node.id}
              editing={editingId === node.id}
              connectTarget={connectTargetId === node.id}
              connectHighlight={!!connecting && nearbyConnectIds?.has(node.id)}
              allFilesById={allFilesById}
              handlers={handlers}
              linkIndex={linkIndex}
              onPointerDownBody={beginMove}
              onPointerDownResize={beginResize}
              onPointerDownDot={beginConnect}
              onDoubleClick={onNodeDoubleClick}
              onHoverChange={setHoveredId}
              onCommitEdit={commitTextEdit}
            />
          ))}
          {marquee && (
            <div
              className="canvas-marquee"
              style={{
                left: Math.min(marquee.x0, marquee.x1),
                top: Math.min(marquee.y0, marquee.y1),
                width: Math.abs(marquee.x1 - marquee.x0),
                height: Math.abs(marquee.y1 - marquee.y0)
              }}
            />
          )}
        </div>
        {selectionBounds && (
          <div className="canvas-selection-toolbar" style={{ left: Math.max(4, Math.min(selectionBounds.x, (containerRef.current?.clientWidth || 0) - 360)), top: Math.max(4, selectionBounds.y - 40) }}>
            {CANVAS_COLORS.map((c) => (
              <button key={c} className="canvas-color-swatch" style={{ background: c }} onClick={() => setSelectionColor(c)} title="Set color" />
            ))}
            <button className="canvas-color-swatch canvas-color-none" onClick={() => setSelectionColor(null)} title="Clear color">
              ×
            </button>
            {selectedTextNodes.length > 0 && (
              <>
                <span className="canvas-selection-sep" />
                {['card', ...CANVAS_SHAPES].map((shape) => (
                  <button
                    key={shape}
                    className={`canvas-shape-btn ${selectedTextNodes.every((n) => (n.shape || 'card') === shape) ? 'active' : ''}`}
                    title={`Shape: ${CANVAS_SHAPE_LABELS[shape]}`}
                    aria-label={`Shape: ${CANVAS_SHAPE_LABELS[shape]}`}
                    onClick={() => setSelectionShape(shape)}
                  >
                    <ShapeGlyph shape={shape} />
                  </button>
                ))}
                <span className="canvas-selection-sep" />
              </>
            )}
            <button className="icon-btn" onClick={deleteSelection} title="Delete">
              <IconTrash size={14} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export { CanvasView };
