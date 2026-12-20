import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { clamp } from '../../lib/mathUtils.js';
import { CAMERA_PRESETS, DEFAULT_CAMERA, buildVectorScene, orbitCamera, projectVectorScene, resolveLayer3DDraft } from './vector3D.js';
import { MAX_LAYER_DEPTH, setLayer3D } from './vectorState.js';

function LayerDimensions({ layer, draft, onChange, onApply, disabled }) {
  return (
    <form className="vector-3d-controls" onSubmit={(e) => { e.preventDefault(); onApply(); }}>
      <label>Depth <input className="ui-input" type="number" min="0" max={MAX_LAYER_DEPTH} required
        value={draft.depth} onChange={(e) => onChange({ ...draft, depth: e.target.value })} /></label>
      <label>Elevation <input className="ui-input" type="number" min={-MAX_LAYER_DEPTH} max={MAX_LAYER_DEPTH} required
        value={draft.elevation} onChange={(e) => onChange({ ...draft, elevation: e.target.value })} /></label>
      <button type="submit" className="ui-btn primary" disabled={disabled}>Apply to layer</button>
      {!layer.visible && <span className="vector-3d-note">Hidden layer</span>}
    </form>
  );
}

function Vector3DView({ doc, title, layerId, onSelectLayer, onCommit, onBack, onUndo, onRedo, canUndo, canRedo, frameAt, frames, onFrame }) {
  const [camera, setCamera] = useState(DEFAULT_CAMERA);
  const [shaded, setShaded] = useState(true);
  const [size, setSize] = useState({ width: 1000, height: 1000 });
  const [dragging, setDragging] = useState(null);
  const [panOnDrag, setPanOnDrag] = useState(false);
  const gesturesId = useId();
  const stageRef = useRef(null);
  const drawingRef = useRef(null);
  const dragRef = useRef(null);
  const layer = doc.layers.find((l) => l.id === layerId);
  const [draftState, setDraftState] = useState(null);
  const depth = layer.depth || 0;
  const elevation = layer.elevation || 0;
  const draft = draftState?.doc === doc && draftState?.layerId === layerId ? draftState.values : { depth, elevation };
  const { depth: previewDepth, elevation: previewElevation, valid: validDraft } = resolveLayer3DDraft(layer, draft);
  const previewDoc = useMemo(() => setLayer3D(doc, layerId, previewDepth, previewElevation), [doc, layerId, previewDepth, previewElevation]);
  const scene = useMemo(() => buildVectorScene(previewDoc), [previewDoc]);
  const geometry = useMemo(() => projectVectorScene(scene, camera, shaded), [scene, camera, shaded]);
  const units = 1000 / Math.min(size.width, size.height);
  const width = size.width * units;
  const height = size.height * units;

  useEffect(() => {
    const stage = stageRef.current;
    stage.focus();
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setSize({ width, height });
    });
    observer.observe(stage);
    const wheel = (event) => {
      event.preventDefault();
      setCamera((c) => ({ ...c, zoom: clamp(c.zoom * Math.exp(-event.deltaY * 0.002), 0.2, 8) }));
    };
    stage.addEventListener('wheel', wheel, { passive: false });
    return () => {
      observer.disconnect();
      stage.removeEventListener('wheel', wheel);
    };
  }, []);

  const zoomBy = (factor) => setCamera((c) => ({ ...c, zoom: clamp(c.zoom * factor, 0.2, 8) }));
  const apply = () => {
    if (!validDraft) return;
    if (previewDoc !== doc) onCommit(previewDoc);
    setDraftState(null);
  };
  const changeLayer = (id) => {
    setDraftState(null);
    onSelectLayer(id);
  };
  const saveSvg = () => {
    const svg = drawingRef.current.cloneNode(true);
    svg.removeAttribute('class');
    svg.setAttribute('width', Math.round(size.width));
    svg.setAttribute('height', Math.round(size.height));
    const blob = new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${title.replace(/\.vec$/i, '') || 'Drawing'}-3d.svg`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const finishDrag = (e) => {
    if (dragRef.current?.id !== e.pointerId) return;
    dragRef.current = null;
    setDragging(null);
  };
  const onKeyDown = (e) => {
    const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (dx || dy) {
      e.preventDefault();
      setCamera((c) => e.shiftKey ? { ...c, x: c.x + dx * 30, y: c.y + dy * 30 } : orbitCamera(c, dx * 8, dy * 8));
    } else if (e.key === '+' || e.key === '=' || e.key === '-') {
      e.preventDefault();
      zoomBy(e.key === '-' ? 1 / 1.2 : 1.2);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onBack();
    }
  };

  return (
    <div className="vector-view">
      <div className="vector-toolbar vector-3d-toolbar" aria-label="3D editing controls">
        <button type="button" className="ui-btn" onClick={onBack}>← Back to 2D</button>
        <label className="vector-3d-controls">Layer
          <select className="ui-select" value={layerId} onChange={(e) => changeLayer(e.target.value)}>
            {doc.layers.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
        <LayerDimensions layer={layer} draft={draft} onChange={(values) => setDraftState({ doc, layerId, values })}
          onApply={apply} disabled={!validDraft || previewDoc === doc} />
        <div className="vector-3d-controls">
          <button type="button" className="ui-btn" disabled={!canUndo} onClick={onUndo}>Undo</button>
          <button type="button" className="ui-btn" disabled={!canRedo} onClick={onRedo}>Redo</button>
        </div>
        {frames > 1 && (
          <label className="vector-3d-controls">Frame
            <select className="ui-select" value={frameAt} onChange={(e) => onFrame(Number(e.target.value))}>
              {Array.from({ length: frames }, (_, i) => <option key={i} value={i}>{i + 1} / {frames}</option>)}
            </select>
          </label>
        )}
      </div>
      <div className="vector-toolbar vector-3d-toolbar" aria-label="3D camera controls">
        <div className="vector-3d-controls" role="group" aria-label="Camera angle">
          {Object.entries(CAMERA_PRESETS).map(([name, angles]) => (
            <button type="button" className="ui-btn" key={name}
              aria-pressed={camera.yaw === angles.yaw && camera.pitch === angles.pitch}
              onClick={() => setCamera((c) => ({ ...c, ...angles }))}>{name[0].toUpperCase() + name.slice(1)}</button>
          ))}
        </div>
        <label className="vector-3d-controls">Projection
          <select className="ui-select" value={camera.projection} onChange={(e) => setCamera((c) => ({ ...c, projection: e.target.value }))}>
            <option value="perspective">Perspective</option>
            <option value="orthographic">Orthographic</option>
          </select>
        </label>
        <label className="vector-3d-controls">
          <input type="checkbox" checked={shaded} onChange={(e) => setShaded(e.target.checked)} /> Shading
        </label>
        <button type="button" className="ui-btn" aria-pressed={panOnDrag} onClick={() => setPanOnDrag((v) => !v)}>Pan</button>
        <div className="vector-3d-controls" role="group" aria-label="Camera zoom">
          <button type="button" className="ui-btn" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.2)}>−</button>
          <span className="vector-3d-zoom">{Math.round(camera.zoom * 100)}%</span>
          <button type="button" className="ui-btn" aria-label="Zoom in" onClick={() => zoomBy(1.2)}>+</button>
          <button type="button" className="ui-btn" onClick={() => setCamera(DEFAULT_CAMERA)}>Reset camera</button>
        </div>
        <button type="button" className="ui-btn" disabled={!geometry.length} onClick={saveSvg}>Export 3D view as SVG</button>
      </div>
      <div ref={stageRef} className={`vector-3d-stage ${dragging ? 'dragging' : ''}`} tabIndex={0}
        aria-label="3D viewport" aria-describedby={gesturesId}
        onPointerDown={(e) => {
          if (dragRef.current || (e.button !== 0 && e.button !== 1)) return;
          e.preventDefault();
          e.currentTarget.focus();
          e.currentTarget.setPointerCapture(e.pointerId);
          const mode = panOnDrag || e.shiftKey || e.button === 1 ? 'pan' : 'orbit';
          dragRef.current = { mode, id: e.pointerId, x: e.clientX, y: e.clientY };
          setDragging(mode);
        }}
        onPointerMove={(e) => {
          const drag = dragRef.current;
          if (!drag || drag.id !== e.pointerId) return;
          const dx = e.clientX - drag.x;
          const dy = e.clientY - drag.y;
          drag.x = e.clientX;
          drag.y = e.clientY;
          setCamera((c) => drag.mode === 'pan' ? { ...c, x: c.x + dx * units, y: c.y + dy * units } : orbitCamera(c, dx * 0.5, dy * 0.5));
        }}
        onPointerUp={finishDrag} onPointerCancel={finishDrag} onLostPointerCapture={finishDrag} onKeyDown={onKeyDown}>
        <svg ref={drawingRef} xmlns="http://www.w3.org/2000/svg" className="vector-3d-svg" aria-hidden="true"
          viewBox={`${-width / 2} ${-height / 2} ${width} ${height}`}>
          <rect x={-width / 2} y={-height / 2} width={width} height={height} fill={doc.canvas.background} />
          <g transform={`translate(${camera.x} ${camera.y})`}>
            {geometry.map(({ id, faces }) => (
              <g key={id}>{faces.map(({ d, fill, stroke, strokeWidth }, i) => (
                <path key={i} d={d} fill={fill} fillRule="evenodd" stroke={stroke} strokeWidth={strokeWidth} />
              ))}</g>
            ))}
          </g>
        </svg>
        {!geometry.length && <p className="vector-3d-empty">Nothing to show. Draw strokes, add a fill, or draw a circle in 2D first.</p>}
      </div>
      <div className="vector-3d-footer">
        <span id={gesturesId}>Drag or use arrow keys to orbit · Shift+drag or Shift+arrows to pan · Scroll or use +/− to zoom</span>
        {geometry.length > 0 && !scene.hasDepth && <span>Give a layer with a filled shape some depth to make it solid.</span>}
      </div>
    </div>
  );
}

export { Vector3DView };
