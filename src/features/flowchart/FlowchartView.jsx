import { useEffect, useMemo, useRef, useState } from 'react';

import { IconDownload, IconEdit, IconImage, IconMaximize, IconRedo, IconTrash, IconUndo, IconZoomIn, IconZoomOut } from '../../components/icons.jsx';
import { exportDiagram } from '../diagram/exportSvg.js';
import { newId, useDiagramDoc, usePanZoom } from '../diagram/useDiagram.js';
import { FLOW_SHAPES, FLOW_SHAPE_LABELS, FLOW_TONES, edgeGeometry, flowBounds, isPaired, labelHalfWidth, parseFlow, snap, wrapLabel } from './flowState.js';
import '../diagram/diagram.css';

// ---------------------------------------------------------------------------
// Flowchart editor (.flow). Shapes joined by arrows.
//   - Toolbar shape buttons add a node at the centre of the view.
//   - Drag a node to move it; drag the round handle on a selected node's
//     right edge onto another node to connect them (or use Connect mode,
//     where any drag from a node draws an arrow — easier on touch).
//   - Double-click (or the pencil) edits a node's text or an arrow's label.
//   - Drag empty space to pan; wheel / pinch to zoom.
// ---------------------------------------------------------------------------
function ShapeOutline({ n, ...rest }) {
  if (n.shape === 'ellipse') return <ellipse cx={n.x + n.w / 2} cy={n.y + n.h / 2} rx={n.w / 2} ry={n.h / 2} {...rest} />;
  if (n.shape === 'diamond') return <polygon points={`${n.x + n.w / 2},${n.y} ${n.x + n.w},${n.y + n.h / 2} ${n.x + n.w / 2},${n.y + n.h} ${n.x},${n.y + n.h / 2}`} {...rest} />;
  if (n.shape === 'note') return <polygon points={`${n.x},${n.y} ${n.x + n.w - 14},${n.y} ${n.x + n.w},${n.y + 14} ${n.x + n.w},${n.y + n.h} ${n.x},${n.y + n.h}`} {...rest} />;
  return <rect x={n.x} y={n.y} width={n.w} height={n.h} rx={n.shape === 'round' ? Math.min(n.h / 2, 30) : 6} {...rest} />;
}

function ShapeGlyph({ shape }) {
  const n = { x: 3, y: 6, w: 18, h: 12, shape };
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
      <ShapeOutline n={n} />
    </svg>
  );
}

function FlowchartView({ file, content, onChange, loading }) {
  const svgRef = useRef(null);
  const { doc, preview, commit, undo, redo, canUndo, canRedo } = useDiagramDoc(content, onChange, parseFlow, loading);
  const pz = usePanZoom(svgRef);
  const { view } = pz;
  const [sel, setSel] = useState(null); // { type: 'node' | 'edge', id }
  const [connectMode, setConnectMode] = useState(false);
  const [rubber, setRubber] = useState(null); // { from, x, y } while drawing an arrow
  const [editing, setEditing] = useState(null); // { type, id, value }
  const drag = useRef(null);
  const didFit = useRef(false);

  const nodesById = useMemo(() => new Map(doc.nodes.map((n) => [n.id, n])), [doc.nodes]);
  const selNode = sel?.type === 'node' ? nodesById.get(sel.id) : null;
  const selEdge = sel?.type === 'edge' ? doc.edges.find((e) => e.id === sel.id) : null;

  // Frame the chart the first time real content shows up.
  useEffect(() => {
    if (didFit.current || loading || !doc.nodes.length) return;
    didFit.current = true;
    pz.fit(flowBounds(doc));
  }, [doc, loading, pz]);

  const nodeAt = (x, y) => [...doc.nodes].reverse().find((n) => x >= n.x && x <= n.x + n.w && y >= n.y && y <= n.y + n.h);

  const addNode = (shape) => {
    const r = svgRef.current.getBoundingClientRect();
    const c = pz.toWorld(r.left + r.width / 2, r.top + r.height / 2);
    const w = shape === 'diamond' ? 150 : 140;
    const h = shape === 'diamond' ? 90 : 60;
    // Nudge off any node already sitting at the centre.
    let x = snap(c.x - w / 2);
    let y = snap(c.y - h / 2);
    while (doc.nodes.some((n) => n.x === x && n.y === y)) {
      x += 20;
      y += 20;
    }
    const node = { id: newId('n'), x, y, w, h, shape, text: FLOW_SHAPE_LABELS[shape], tone: 'plain' };
    commit({ ...doc, nodes: [...doc.nodes, node] });
    setSel({ type: 'node', id: node.id });
  };

  const removeSelected = () => {
    if (selNode) commit({ ...doc, nodes: doc.nodes.filter((n) => n.id !== selNode.id), edges: doc.edges.filter((e) => e.from !== selNode.id && e.to !== selNode.id) });
    else if (selEdge) commit({ ...doc, edges: doc.edges.filter((e) => e.id !== selEdge.id) });
    setSel(null);
  };

  const startEdit = () => {
    if (selNode) setEditing({ type: 'node', id: selNode.id, value: selNode.text });
    else if (selEdge) setEditing({ type: 'edge', id: selEdge.id, value: selEdge.label });
  };
  const finishEdit = (save) => {
    const e = editing;
    setEditing(null);
    if (!e || !save) return;
    if (e.type === 'node') commit({ ...doc, nodes: doc.nodes.map((n) => (n.id === e.id ? { ...n, text: e.value } : n)) });
    else commit({ ...doc, edges: doc.edges.map((x) => (x.id === e.id ? { ...x, label: e.value.trim() } : x)) });
  };

  const onPointerDown = (e) => {
    if (e.button > 0) return;
    svgRef.current.setPointerCapture(e.pointerId);
    if (pz.pointerDown(e)) {
      // Second finger: abandon the single-pointer action and its preview.
      if (drag.current?.before) preview(drag.current.before);
      drag.current = null;
      setRubber(null);
      return;
    }
    const p = pz.toWorld(e.clientX, e.clientY);
    const role = e.target.closest('[data-role]')?.dataset.role;
    const hit = nodeAt(p.x, p.y);
    if (role === 'connect' && selNode) drag.current = { type: 'connect', from: selNode.id };
    else if (role === 'resize' && selNode) drag.current = { type: 'resize', id: selNode.id, before: doc, moved: false };
    else if (hit && connectMode) drag.current = { type: 'connect', from: hit.id };
    else if (hit) {
      setSel({ type: 'node', id: hit.id });
      drag.current = { type: 'move', id: hit.id, dx: p.x - hit.x, dy: p.y - hit.y, before: doc, moved: false };
    } else if (role === 'edge') {
      setSel({ type: 'edge', id: e.target.closest('[data-id]').dataset.id });
    } else {
      setSel(null);
      drag.current = { type: 'pan', sx: e.clientX, sy: e.clientY, view };
    }
  };

  const onPointerMove = (e) => {
    if (pz.pointerMove(e)) return;
    const d = drag.current;
    if (!d) return;
    const p = pz.toWorld(e.clientX, e.clientY);
    if (d.type === 'pan') pz.setView({ ...d.view, x: d.view.x + e.clientX - d.sx, y: d.view.y + e.clientY - d.sy });
    else if (d.type === 'connect') setRubber({ from: d.from, x: p.x, y: p.y });
    else if (d.type === 'move') {
      d.moved = true;
      preview({ ...d.before, nodes: d.before.nodes.map((n) => (n.id === d.id ? { ...n, x: snap(p.x - d.dx), y: snap(p.y - d.dy) } : n)) });
    } else if (d.type === 'resize') {
      d.moved = true;
      preview({ ...d.before, nodes: d.before.nodes.map((n) => (n.id === d.id ? { ...n, w: Math.max(60, snap(p.x - n.x)), h: Math.max(40, snap(p.y - n.y)) } : n)) });
    }
  };

  const onPointerUp = (e) => {
    const wasPinch = pz.pointerUp(e);
    const d = drag.current;
    drag.current = null;
    if (wasPinch || !d) return;
    if ((d.type === 'move' || d.type === 'resize') && d.moved) commit(doc, d.before);
    if (d.type === 'connect') {
      setRubber(null);
      const p = pz.toWorld(e.clientX, e.clientY);
      const target = nodeAt(p.x, p.y);
      if (target && target.id !== d.from && !doc.edges.some((x) => x.from === d.from && x.to === target.id)) {
        const edge = { id: newId('e'), from: d.from, to: target.id, label: '' };
        commit({ ...doc, edges: [...doc.edges, edge] });
        setSel({ type: 'edge', id: edge.id });
      }
    }
  };

  const onKeyDown = (e) => {
    if (editing) return;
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
    } else if (e.key === 'Enter' && sel) {
      e.preventDefault();
      startEdit();
    } else if (e.key === 'Escape') {
      setSel(null);
      setConnectMode(false);
    }
  };

  const runExport = async (format) => {
    const box = flowBounds(doc);
    if (!box) return;
    try {
      await exportDiagram(svgRef.current, box, file.name.replace(/\.[^.]+$/i, ''), format);
    } catch (err) {
      window.alert(err.message);
    }
  };

  // Screen-space box for the inline text editor.
  let editBox = null;
  if (editing?.type === 'node' && nodesById.get(editing.id)) {
    const n = nodesById.get(editing.id);
    editBox = { left: n.x * view.k + view.x, top: n.y * view.k + view.y, width: n.w * view.k, height: n.h * view.k };
  } else if (editing?.type === 'edge') {
    const editedEdge = doc.edges.find((x) => x.id === editing.id) || {};
    const g = edgeGeometry(editedEdge, nodesById, isPaired(editedEdge, doc.edges));
    if (g) editBox = { left: g.mid.x * view.k + view.x - 80, top: g.mid.y * view.k + view.y - 16, width: 160, height: 32 };
  }
  const rubberFrom = rubber && nodesById.get(rubber.from);

  return (
    <div className="diagram-view" tabIndex={0} onKeyDown={onKeyDown}>
      <div className="diagram-toolbar">
        <div className="diagram-toolbar-group">
          {FLOW_SHAPES.map((shape) => (
            <button key={shape} className="icon-btn" title={`Add ${FLOW_SHAPE_LABELS[shape].toLowerCase()}`} aria-label={`Add ${FLOW_SHAPE_LABELS[shape].toLowerCase()}`} onClick={() => addNode(shape)}>
              <ShapeGlyph shape={shape} />
            </button>
          ))}
        </div>
        <div className="diagram-toolbar-group">
          <button className={`diagram-text-btn ${connectMode ? 'active' : ''}`} onClick={() => setConnectMode((v) => !v)} title="Connect mode: drag from one shape to another to draw an arrow">
            Connect
          </button>
          <button className="icon-btn" disabled={!sel} onClick={startEdit} title="Edit text (Enter)">
            <IconEdit size={15} />
          </button>
          <button className="icon-btn" disabled={!sel} onClick={removeSelected} title="Delete (Del)">
            <IconTrash size={15} />
          </button>
        </div>
        {selNode && (
          <div className="diagram-toolbar-group">
            {Object.entries(FLOW_TONES).map(([tone, t]) => (
              <button
                key={tone}
                className={`diagram-swatch ${selNode.tone === tone ? 'active' : ''}`}
                style={{ background: t.fill, borderColor: t.stroke }}
                title={`Color: ${tone}`}
                aria-label={`Color: ${tone}`}
                onClick={() => commit({ ...doc, nodes: doc.nodes.map((n) => (n.id === selNode.id ? { ...n, tone } : n)) })}
              />
            ))}
          </div>
        )}
        <div className="diagram-toolbar-group diagram-toolbar-end">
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
          <button className="icon-btn" onClick={() => pz.fit(flowBounds(doc))} title="Zoom to fit">
            <IconMaximize size={15} />
          </button>
          <button className="icon-btn" disabled={!doc.nodes.length} onClick={() => runExport('svg')} title="Export as SVG">
            <IconDownload size={15} />
          </button>
          <button className="icon-btn" disabled={!doc.nodes.length} onClick={() => runExport('png')} title="Export as PNG">
            <IconImage size={15} />
          </button>
        </div>
      </div>
      <div className="diagram-stage">
        <svg
          ref={svgRef}
          className={`diagram-svg ${connectMode ? 'connecting' : ''}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={startEdit}
        >
          <defs>
            <marker id="flow-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0 0 10 5 0 10z" fill="var(--text-muted)" />
            </marker>
            <pattern id="flow-grid" width={20 * view.k} height={20 * view.k} patternUnits="userSpaceOnUse" x={view.x} y={view.y} data-noexport>
              <circle cx="1" cy="1" r="1" fill="var(--border)" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#flow-grid)" data-noexport />
          <g data-layer transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            {doc.edges.map((edge) => {
              const g = edgeGeometry(edge, nodesById, isPaired(edge, doc.edges));
              if (!g) return null;
              const on = selEdge?.id === edge.id;
              return (
                <g key={edge.id} data-role="edge" data-id={edge.id}>
                  <line x1={g.p1.x} y1={g.p1.y} x2={g.p2.x} y2={g.p2.y} stroke="transparent" strokeWidth="16" data-noexport />
                  <line x1={g.p1.x} y1={g.p1.y} x2={g.p2.x} y2={g.p2.y} stroke={on ? 'var(--accent)' : 'var(--text-muted)'} strokeWidth={on ? 2 : 1.5} markerEnd="url(#flow-arrow)" />
                  {edge.label && (
                    <>
                      <rect x={g.mid.x - labelHalfWidth(edge.label)} y={g.mid.y - 9} width={labelHalfWidth(edge.label) * 2} height="18" rx="4" fill="var(--bg-1)" />
                      <text x={g.mid.x} y={g.mid.y + 4} textAnchor="middle" fontSize="12" fontFamily="system-ui, sans-serif" fill="var(--text-muted)">
                        {edge.label}
                      </text>
                    </>
                  )}
                </g>
              );
            })}
            {doc.nodes.map((n) => {
              const tone = FLOW_TONES[n.tone];
              const on = selNode?.id === n.id;
              const lines = editing?.id === n.id ? [] : wrapLabel(n.text, n.w - (n.shape === 'diamond' ? n.w * 0.4 : 16));
              return (
                <g key={n.id}>
                  <ShapeOutline n={n} fill={tone.fill} stroke={on ? 'var(--accent)' : tone.stroke} strokeWidth={on ? 2 : 1.25} />
                  <text textAnchor="middle" fontSize="13" fontFamily="system-ui, sans-serif" fill="var(--text-normal)" pointerEvents="none">
                    {lines.map((line, i) => (
                      <tspan key={i} x={n.x + n.w / 2} y={n.y + n.h / 2 + 4.5 + (i - (lines.length - 1) / 2) * 17}>
                        {line}
                      </tspan>
                    ))}
                  </text>
                </g>
              );
            })}
            {selNode && !editing && (
              <g data-noexport>
                <circle data-role="connect" className="diagram-handle connect" cx={selNode.x + selNode.w + 14 / view.k} cy={selNode.y + selNode.h / 2} r={7 / view.k} />
                <rect data-role="resize" className="diagram-handle resize" x={selNode.x + selNode.w - 6 / view.k} y={selNode.y + selNode.h - 6 / view.k} width={12 / view.k} height={12 / view.k} rx={2 / view.k} />
              </g>
            )}
            {rubberFrom && <line data-noexport x1={rubberFrom.x + rubberFrom.w / 2} y1={rubberFrom.y + rubberFrom.h / 2} x2={rubber.x} y2={rubber.y} stroke="var(--accent)" strokeWidth={1.5 / view.k} strokeDasharray={`${5 / view.k}`} pointerEvents="none" />}
          </g>
        </svg>
        {editing && editBox && (
          <textarea
            className="diagram-inline-editor"
            style={editBox}
            autoFocus
            value={editing.value}
            placeholder={editing.type === 'edge' ? 'Arrow label' : 'Text'}
            onChange={(e) => setEditing({ ...editing, value: e.target.value })}
            onBlur={() => finishEdit(true)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') finishEdit(false);
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                finishEdit(true);
              }
            }}
          />
        )}
        {!loading && doc.nodes.length === 0 && <p className="diagram-empty muted">Add a shape from the toolbar to start the flowchart.</p>}
      </div>
    </div>
  );
}

export { FlowchartView };
