import { useEffect, useMemo, useRef, useState } from 'react';

import { IconCursorTool, IconDownload, IconEraser, IconHand, IconHighlighter, IconImage, IconMaximize, IconPen, IconRedo, IconTrash, IconType, IconUndo, IconZoomIn, IconZoomOut } from '../../components/icons.jsx';
import { useDriveImageUrl } from '../../hooks/useDriveImageUrl.js';
import { exportDiagram } from '../diagram/exportSvg.js';
import { newId, useDiagramDoc, usePanZoom } from '../diagram/useDiagram.js';
import { BOARD_COLORS, boardBounds, hitItem, itemBounds, moveItem, parseBoard, round1, strokePath, textSize } from './boardState.js';
import '../diagram/diagram.css';

// ---------------------------------------------------------------------------
// Whiteboard (.board): freehand pen and highlighter, eraser, text and
// images from the vault on an endless surface.
//   - One finger / the mouse uses the current tool; two fingers always
//     pan and zoom, so drawing on a phone never fights scrolling.
//   - The eraser removes whole strokes/items it touches.
//   - Select moves items and resizes images; Delete removes the selection.
// ---------------------------------------------------------------------------
const TOOLS = [
  ['select', IconCursorTool, 'Select and move'],
  ['pan', IconHand, 'Pan'],
  ['pen', IconPen, 'Pen'],
  ['highlighter', IconHighlighter, 'Highlighter'],
  ['eraser', IconEraser, 'Eraser'],
  ['text', IconType, 'Text']
];
const DEFAULT_SIZE = { pen: 3, highlighter: 18, text: 20 };

function BoardImage({ token, item }) {
  const { url } = useDriveImageUrl(token, item.fileId);
  if (!url) return <rect x={item.x} y={item.y} width={item.w} height={item.h} rx="4" fill="var(--bg-3)" stroke="var(--border)" />;
  return <image href={url} x={item.x} y={item.y} width={item.w} height={item.h} />;
}

function BoardItem({ item, token }) {
  if (item.type === 'stroke') {
    return (
      <path
        d={strokePath(item.points)}
        fill="none"
        stroke={BOARD_COLORS[item.color]}
        strokeWidth={item.size}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={item.tool === 'highlighter' ? 0.35 : 1}
      />
    );
  }
  if (item.type === 'text') {
    return (
      <text fontSize={item.size} fontFamily="system-ui, sans-serif" fill={BOARD_COLORS[item.color]}>
        {item.text.split('\n').map((line, i) => (
          <tspan key={i} x={item.x} y={item.y + item.size + i * item.size * 1.25}>
            {line || ' '}
          </tspan>
        ))}
      </text>
    );
  }
  return <BoardImage token={token} item={item} />;
}

function WhiteboardView({ file, content, onChange, loading, handlers, allFiles }) {
  const svgRef = useRef(null);
  const { doc, preview, commit, undo, redo, canUndo, canRedo } = useDiagramDoc(content, onChange, parseBoard, loading);
  const pz = usePanZoom(svgRef);
  const { view } = pz;
  const [tool, setTool] = useState('pen');
  const [color, setColor] = useState('ink');
  const [sizes, setSizes] = useState(DEFAULT_SIZE);
  const [selId, setSelId] = useState(null);
  const [draft, setDraft] = useState(null); // stroke being drawn
  const [editing, setEditing] = useState(null); // { id?, x, y, value }
  const [picker, setPicker] = useState(null); // image search text, or null when closed
  const drag = useRef(null);
  const didFit = useRef(false);

  const sel = selId ? doc.items.find((it) => it.id === selId) : null;
  const sizeKey = tool === 'highlighter' || tool === 'text' ? tool : 'pen';
  const images = useMemo(() => (allFiles || []).filter((f) => f.kind === 'image'), [allFiles]);
  const pickerMatches = useMemo(() => {
    if (picker === null) return [];
    const q = picker.trim().toLowerCase();
    return images.filter((f) => !q || f.name.toLowerCase().includes(q)).slice(0, 100);
  }, [images, picker]);

  useEffect(() => {
    if (didFit.current || loading || !doc.items.length) return;
    didFit.current = true;
    pz.fit(boardBounds(doc));
  }, [doc, loading, pz]);

  const eraseAt = (p, d) => {
    const hit = hitItem(d.current, p.x, p.y, 8 / view.k);
    if (!hit) return;
    d.current = { ...d.current, items: d.current.items.filter((it) => it.id !== hit.id) };
    d.changed = true;
    preview(d.current);
  };

  const finishText = (save) => {
    const e = editing;
    setEditing(null);
    if (!e || !save) return;
    const text = e.value.replace(/\s+$/, '');
    if (e.id) {
      commit({ ...doc, items: text ? doc.items.map((it) => (it.id === e.id ? { ...it, text } : it)) : doc.items.filter((it) => it.id !== e.id) });
    } else if (text) {
      commit({ ...doc, items: [...doc.items, { id: newId('t'), type: 'text', x: round1(e.x), y: round1(e.y), text, color, size: sizes.text }] });
    }
  };

  const onPointerDown = (e) => {
    if (e.button > 0) return;
    svgRef.current.setPointerCapture(e.pointerId);
    if (pz.pointerDown(e)) {
      if (drag.current?.before) preview(drag.current.before);
      drag.current = null;
      setDraft(null);
      return;
    }
    if (editing) {
      // Clicking the board while typing keeps the text instead of dropping it.
      finishText(true);
      return;
    }
    const p = pz.toWorld(e.clientX, e.clientY);
    if (tool === 'pan') drag.current = { type: 'pan', sx: e.clientX, sy: e.clientY, view };
    else if (tool === 'pen' || tool === 'highlighter') {
      drag.current = { type: 'draw' };
      setDraft({ id: newId('s'), type: 'stroke', tool, color, size: sizes[tool], points: [[round1(p.x), round1(p.y)]] });
    } else if (tool === 'eraser') {
      drag.current = { type: 'erase', before: doc, current: doc, changed: false };
      eraseAt(p, drag.current);
    } else if (tool === 'text') {
      const hit = hitItem(doc, p.x, p.y, 0);
      e.preventDefault(); // keep focus for the textarea that is about to mount
      if (hit?.type === 'text') setEditing({ id: hit.id, x: hit.x, y: hit.y, value: hit.text, size: hit.size });
      else setEditing({ x: p.x, y: p.y, value: '', size: sizes.text });
    } else if (e.target.dataset.role === 'resize' && sel) {
      drag.current = { type: 'resize', id: sel.id, before: doc, moved: false, ratio: sel.h / sel.w };
    } else {
      const hit = hitItem(doc, p.x, p.y, 6 / view.k);
      setSelId(hit?.id || null);
      drag.current = hit ? { type: 'move', id: hit.id, sx: p.x, sy: p.y, before: doc, moved: false } : { type: 'pan', sx: e.clientX, sy: e.clientY, view };
    }
  };

  const onPointerMove = (e) => {
    if (pz.pointerMove(e)) return;
    const d = drag.current;
    if (!d) return;
    const p = pz.toWorld(e.clientX, e.clientY);
    if (d.type === 'pan') pz.setView({ ...d.view, x: d.view.x + e.clientX - d.sx, y: d.view.y + e.clientY - d.sy });
    else if (d.type === 'draw') {
      // Coalesced events keep fast strokes smooth; skip sub-pixel moves.
      const events = e.nativeEvent.getCoalescedEvents?.() || [];
      const pts = (events.length ? events : [e]).map((ev) => pz.toWorld(ev.clientX, ev.clientY));
      setDraft((s) => {
        if (!s) return s;
        const points = [...s.points];
        pts.forEach((q) => {
          const last = points[points.length - 1];
          if (Math.hypot(q.x - last[0], q.y - last[1]) * view.k >= 1.5) points.push([round1(q.x), round1(q.y)]);
        });
        return { ...s, points };
      });
    } else if (d.type === 'erase') eraseAt(p, d);
    else if (d.type === 'move') {
      d.moved = true;
      preview({ ...d.before, items: d.before.items.map((it) => (it.id === d.id ? moveItem(it, p.x - d.sx, p.y - d.sy) : it)) });
    } else if (d.type === 'resize') {
      d.moved = true;
      preview({ ...d.before, items: d.before.items.map((it) => (it.id === d.id ? { ...it, w: round1(Math.max(24, p.x - it.x)), h: round1(Math.max(24, p.x - it.x) * d.ratio) } : it)) });
    }
  };

  const onPointerUp = (e) => {
    const wasPinch = pz.pointerUp(e);
    const d = drag.current;
    drag.current = null;
    if (wasPinch || !d) return;
    if (d.type === 'draw' && draft) {
      commit({ ...doc, items: [...doc.items, draft] });
      setDraft(null);
    } else if (d.type === 'erase' && d.changed) commit(d.current, d.before);
    else if ((d.type === 'move' || d.type === 'resize') && d.moved) commit(doc, d.before);
  };

  const removeSelected = () => {
    if (!sel) return;
    commit({ ...doc, items: doc.items.filter((it) => it.id !== sel.id) });
    setSelId(null);
  };

  const onKeyDown = (e) => {
    if (editing || picker !== null) return;
    const mod = e.metaKey || e.ctrlKey;
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel) {
      e.preventDefault();
      removeSelected();
    } else if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
    } else if (e.key === 'Escape') setSelId(null);
  };

  const addImage = (f) => {
    setPicker(null);
    const r = svgRef.current.getBoundingClientRect();
    const c = pz.toWorld(r.left + r.width / 2, r.top + r.height / 2);
    const item = { id: newId('i'), type: 'image', x: round1(c.x - 160), y: round1(c.y - 120), w: 320, h: 240, fileId: f.id };
    commit({ ...doc, items: [...doc.items, item] });
    setTool('select');
    setSelId(item.id);
  };

  const runExport = async (format) => {
    const box = boardBounds(doc);
    if (!box) return;
    try {
      await exportDiagram(svgRef.current, box, file.name.replace(/\.[^.]+$/i, ''), format);
    } catch (err) {
      window.alert(err.message);
    }
  };

  const selBox = sel && tool === 'select' ? itemBounds(sel) : null;
  const editSize = editing ? textSize({ text: editing.value || ' ', size: editing.size }) : null;

  return (
    <div className="diagram-view" tabIndex={0} onKeyDown={onKeyDown}>
      <div className="diagram-toolbar">
        <div className="diagram-toolbar-group">
          {TOOLS.map(([id, Icon, label]) => (
            <button key={id} className={`icon-btn ${tool === id ? 'active' : ''}`} title={label} aria-label={label} aria-pressed={tool === id} onClick={() => setTool(id)}>
              <Icon size={16} />
            </button>
          ))}
          <button className="icon-btn" title="Add an image from the store" aria-label="Add an image from the store" onClick={() => setPicker(picker === null ? '' : null)}>
            <IconImage size={16} />
          </button>
        </div>
        <div className="diagram-toolbar-group">
          {Object.entries(BOARD_COLORS).map(([key, value]) => (
            <button key={key} className={`diagram-swatch ${color === key ? 'active' : ''}`} style={{ background: value }} title={`Color: ${key}`} aria-label={`Color: ${key}`} onClick={() => setColor(key)} />
          ))}
          <input
            className="diagram-size"
            type="range"
            min={sizeKey === 'text' ? 10 : 1}
            max={sizeKey === 'pen' ? 16 : 48}
            value={sizes[sizeKey]}
            title="Size"
            aria-label="Size"
            onChange={(e) => setSizes({ ...sizes, [sizeKey]: Number(e.target.value) })}
          />
        </div>
        <div className="diagram-toolbar-group diagram-toolbar-end">
          <button className="icon-btn" disabled={!sel} onClick={removeSelected} title="Delete selected (Del)">
            <IconTrash size={15} />
          </button>
          <button className="icon-btn" disabled={!canUndo} onClick={undo} title="Undo">
            <IconUndo size={15} />
          </button>
          <button className="icon-btn" disabled={!canRedo} onClick={redo} title="Redo">
            <IconRedo size={15} />
          </button>
          <button className="icon-btn" onClick={() => pz.zoomAt(1 / 1.25)} title="Zoom out">
            <IconZoomOut size={15} />
          </button>
          <button className="icon-btn" onClick={() => pz.zoomAt(1.25)} title="Zoom in">
            <IconZoomIn size={15} />
          </button>
          <button className="icon-btn" onClick={() => pz.fit(boardBounds(doc))} title="Zoom to fit">
            <IconMaximize size={15} />
          </button>
          <button className="icon-btn" disabled={!doc.items.length} onClick={() => runExport('svg')} title="Export as SVG">
            <IconDownload size={15} />
          </button>
          <button className="diagram-text-btn" disabled={!doc.items.length} onClick={() => runExport('png')} title="Export as PNG">
            PNG
          </button>
        </div>
      </div>
      <div className="diagram-stage">
        <svg
          ref={svgRef}
          className={`diagram-svg ${tool === 'pan' ? 'panning' : tool === 'select' ? '' : 'drawing'}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <g data-layer transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            {doc.items.map((item) => (editing?.id === item.id ? null : <BoardItem key={item.id} item={item} token={handlers?.token} />))}
            {draft && <BoardItem item={draft} />}
            {selBox && (
              <g data-noexport>
                <rect
                  x={selBox.minX - 4 / view.k}
                  y={selBox.minY - 4 / view.k}
                  width={selBox.maxX - selBox.minX + 8 / view.k}
                  height={selBox.maxY - selBox.minY + 8 / view.k}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth={1 / view.k}
                  strokeDasharray={`${4 / view.k}`}
                  pointerEvents="none"
                />
                {sel.type === 'image' && <rect data-role="resize" className="diagram-handle resize" x={selBox.maxX - 6 / view.k} y={selBox.maxY - 6 / view.k} width={12 / view.k} height={12 / view.k} rx={2 / view.k} />}
              </g>
            )}
          </g>
        </svg>
        {editing && (
          <textarea
            className="diagram-inline-editor board-text-editor"
            style={{
              left: editing.x * view.k + view.x - 7,
              top: editing.y * view.k + view.y - 7,
              width: Math.max(120, editSize.w * view.k + 40),
              height: editSize.h * view.k + 16,
              fontSize: editing.size * view.k,
              color: BOARD_COLORS[color]
            }}
            autoFocus
            value={editing.value}
            placeholder="Type…"
            onChange={(e) => setEditing({ ...editing, value: e.target.value })}
            onBlur={() => finishText(true)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') finishText(false);
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) finishText(true);
            }}
          />
        )}
        {picker !== null && (
          <div className="diagram-picker">
            <input autoFocus placeholder="Search images in the store…" value={picker} onChange={(e) => setPicker(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setPicker(null)} />
            <div className="diagram-picker-list">
              {pickerMatches.map((f) => (
                <button key={f.id} className="menu-item" onClick={() => addImage(f)}>
                  <IconImage size={14} />
                  <span>{f.name}</span>
                </button>
              ))}
              {!pickerMatches.length && <p className="muted small" style={{ padding: '6px 10px' }}>{images.length ? 'No matching images.' : 'No images in the store yet. Upload one from the file tree.'}</p>}
            </div>
          </div>
        )}
        {!loading && doc.items.length === 0 && !draft && !editing && <p className="diagram-empty muted">Draw with the pen, or add text and images from the toolbar.</p>}
      </div>
    </div>
  );
}

export { WhiteboardView };
