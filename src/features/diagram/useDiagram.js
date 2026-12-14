import { useCallback, useEffect, useRef, useState } from 'react';

// ---------------------------------------------------------------------------
// Shared plumbing for the SVG-based editors (flowchart, whiteboard):
// a JSON document with undo/redo that saves through the pane's onChange,
// and a pan/zoom viewport with wheel + two-finger pinch.
// ---------------------------------------------------------------------------
const HISTORY_LIMIT = 100;

// `parse(text)` must return a valid document for any input (including '').
function useDiagramDoc(content, onChange, parse, loading) {
  const [doc, setDoc] = useState(() => parse(content));
  const lastSerialized = useRef(content);
  const past = useRef([]);
  const future = useRef([]);
  const [, bump] = useState(0);

  // Content changed underneath us (initial load, sync, conflict resolve).
  useEffect(() => {
    if (content === lastSerialized.current) return;
    lastSerialized.current = content;
    past.current = [];
    future.current = [];
    setDoc(parse(content));
  }, [content, parse]);

  const write = useCallback(
    (next) => {
      setDoc(next);
      if (loading) return;
      const text = JSON.stringify(next, null, 1);
      lastSerialized.current = text;
      onChange(text);
    },
    [onChange, loading]
  );

  // `commit(next, from)`: `from` is the state to return to on undo — pass
  // the pre-drag doc when a drag has been previewing with `preview`.
  const commit = useCallback(
    (next, from) => {
      past.current = [...past.current.slice(-HISTORY_LIMIT + 1), from || doc];
      future.current = [];
      write(next);
    },
    [doc, write]
  );
  const undo = useCallback(() => {
    if (!past.current.length) return;
    future.current = [doc, ...future.current];
    write(past.current.pop());
    bump((n) => n + 1);
  }, [doc, write]);
  const redo = useCallback(() => {
    if (!future.current.length) return;
    past.current = [...past.current, doc];
    write(future.current.shift());
    bump((n) => n + 1);
  }, [doc, write]);

  return { doc, preview: setDoc, commit, undo, redo, canUndo: past.current.length > 0, canRedo: future.current.length > 0 };
}

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 4;
const clampZoom = (k) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));

function usePanZoom(svgRef) {
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const pointers = useRef(new Map());
  const pinch = useRef(null);

  const local = (clientX, clientY) => {
    const r = svgRef.current.getBoundingClientRect();
    return { x: clientX - r.left, y: clientY - r.top };
  };
  const toWorld = useCallback((clientX, clientY) => {
    const p = local(clientX, clientY);
    const v = viewRef.current;
    return { x: (p.x - v.x) / v.k, y: (p.y - v.y) / v.k };
  }, []);

  const zoomAt = useCallback((factor, clientX, clientY) => {
    setView((v) => {
      const r = svgRef.current.getBoundingClientRect();
      const px = clientX === undefined ? r.width / 2 : clientX - r.left;
      const py = clientY === undefined ? r.height / 2 : clientY - r.top;
      const k = clampZoom(v.k * factor);
      return { k, x: px - ((px - v.x) / v.k) * k, y: py - ((py - v.y) / v.k) * k };
    });
  }, []);

  // Wheel needs a non-passive listener to preventDefault page scroll/zoom.
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  // Call from the editor's pointer handlers first. Each returns true while
  // a two-finger gesture owns the pointers (the editor should then drop
  // whatever single-pointer action it had started).
  const pointerDown = useCallback((e) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size !== 2) return false;
    const [a, b] = Array.from(pointers.current.values());
    pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, view: viewRef.current };
    return true;
  }, []);
  const pointerMove = useCallback((e) => {
    if (!pointers.current.has(e.pointerId)) return false;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!pinch.current || pointers.current.size < 2) return false;
    const [a, b] = Array.from(pointers.current.values());
    const p0 = pinch.current;
    const k = clampZoom(p0.view.k * (Math.hypot(a.x - b.x, a.y - b.y) / p0.dist));
    const start = local(p0.mx, p0.my);
    const now = local((a.x + b.x) / 2, (a.y + b.y) / 2);
    setView({ k, x: now.x - ((start.x - p0.view.x) / p0.view.k) * k, y: now.y - ((start.y - p0.view.y) / p0.view.k) * k });
    return true;
  }, []);
  const pointerUp = useCallback((e) => {
    pointers.current.delete(e.pointerId);
    const was = !!pinch.current;
    if (pointers.current.size < 2) pinch.current = null;
    return was;
  }, []);

  // Frame a world-space box ({ minX, minY, maxX, maxY }) in the viewport.
  const fit = useCallback((box) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r || !box) return setView({ x: 0, y: 0, k: 1 });
    const w = Math.max(1, box.maxX - box.minX);
    const h = Math.max(1, box.maxY - box.minY);
    const k = clampZoom(Math.min((r.width - 80) / w, (r.height - 80) / h, 1.5));
    return setView({ k, x: (r.width - w * k) / 2 - box.minX * k, y: (r.height - h * k) / 2 - box.minY * k });
  }, []);

  return { view, setView, toWorld, zoomAt, fit, pointerDown, pointerMove, pointerUp, isPinching: () => !!pinch.current };
}

let idCounter = 0;
const newId = (prefix) => `${prefix}-${Date.now().toString(36)}-${(idCounter += 1).toString(36)}`;

export { useDiagramDoc, usePanZoom, newId };
