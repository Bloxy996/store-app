import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { clamp } from '../../lib/mathUtils.js';
import { planeSvg } from './vectorState.js';
import {
  AXES, DEFAULT_PLANE_VIEW, WORLD_LIMIT, cameraBasis, fitDrawingCamera, makeDrawingPlane,
  orbitPlanes, panCamera, pickDrawingPlane, planeBasis, planeCorners, planeMatrix,
  planeToWorld, projectPoint
} from './drawingPlanes.js';

const PRESETS = {
  XY: { x: 0, y: 0, z: 0 },
  XZ: { x: 90, y: 0, z: 0 },
  YZ: { x: 0, y: 90, z: 0 }
};
const SCREEN = { width: 1, height: 1 };
// Art is drawn this many times its size, so it stays sharp when zoomed.
const SHARP = 2;

// A plane's picture, rebuilt only when the plane changes.
function PlaneArt({ plane, transform }) {
  const src = useMemo(() => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(planeSvg(plane))}`, [plane]);
  return <img className="vector-plane-art" alt="" draggable="false" src={src} width={plane.width * SHARP} height={plane.height * SHARP} style={{ transform }} />;
}

function PlaneField({ label, value, min, max, step = 1, onCommit }) {
  return <label>{label}
    <input key={value} className="ui-input" type={min === undefined ? 'text' : 'number'}
      defaultValue={value} min={min} max={max} step={step} maxLength={80}
      onBlur={(e) => {
        const input = e.currentTarget;
        const text = input.value.trim();
        const next = min === undefined ? text : Number(text);
        if (text && (min === undefined || (Number.isFinite(next) && next >= min && next <= max))) {
          if (next !== value) onCommit(next);
        } else input.value = value;
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') e.currentTarget.value = value;
        if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
      }} />
  </label>;
}

function DrawingPlanesView({ planes, onChange, onEdit, onBack, undo, redo, canUndo, canRedo, readOnly, hidden }) {
  const surface = useRef(null), drag = useRef(null);
  const [size, setSize] = useState(SCREEN);
  const [camera, setCamera] = useState(() => fitDrawingCamera(DEFAULT_PLANE_VIEW, planes));
  const [selectedId, select] = useState(null);
  const [tool, setTool] = useState('orbit');
  const active = planes.find((plane) => plane.id === selectedId) || planes[0];
  const basis = cameraBasis(camera, size);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) setSize({ width: Math.max(1, entry.contentRect.width), height: Math.max(1, entry.contentRect.height) });
    });
    observer.observe(surface.current);
    return () => observer.disconnect();
  }, []);

  const update = (id, patch) => onChange(planes.map((p) => p.id === id ? { ...p, ...patch } : p));
  const addPlane = (preset, source) => {
    const id = crypto.randomUUID();
    const name = source ? `${source.name.slice(0, 75)} copy` : `${preset} plane ${planes.length + 1}`;
    const position = Object.fromEntries(AXES.map((axis) => [axis, clamp(camera.target[axis], -WORLD_LIMIT, WORLD_LIMIT)]));
    const plane = source ? { ...source, id, name } : makeDrawingPlane(id, name, position, PRESETS[preset]);
    onChange([...planes, plane]);
    select(id);
    if (!planes.length) setCamera(fitDrawingCamera(camera, [plane]));
  };
  const zoom = (factor) => setCamera((c) => ({ ...c, zoom: clamp(c.zoom * factor, 0.002, 40) }));

  useEffect(() => {
    const el = surface.current;
    const onWheel = (e) => {
      e.preventDefault();
      zoom(Math.exp(-clamp(e.deltaY, -160, 160) * 0.006));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const localScreen = (e) => {
    const rect = surface.current.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const start = (e) => {
    if (drag.current || e.button > 2) return;
    const screen = localScreen(e);
    const mode = e.button === 1 || e.shiftKey ? 'pan' : e.button === 2 ? 'orbit' : tool;
    if (mode === 'select') {
      const picked = pickDrawingPlane(planes, screen, camera, size);
      if (picked) select(picked.id);
      return;
    }
    e.preventDefault();
    surface.current.focus();
    surface.current.setPointerCapture(e.pointerId);
    drag.current = { mode, pointerId: e.pointerId, screen };
  };
  const move = (e) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    const screen = localScreen(e);
    const dx = screen.x - d.screen.x, dy = screen.y - d.screen.y;
    d.screen = screen;
    if (d.mode === 'orbit') setCamera((c) => orbitPlanes(c, dx * 0.5, -dy * 0.5));
    else setCamera((c) => panCamera(c, size, dx, dy));
  };
  const finish = (e) => {
    if (drag.current?.pointerId === e.pointerId) drag.current = null;
  };
  const editAt = (e) => {
    const picked = !readOnly && pickDrawingPlane(planes, localScreen(e), camera, size);
    if (picked) onEdit(picked.id);
  };
  const placed = planes.filter((p) => p.visible).map((plane) => {
    const local = planeBasis(plane);
    const project = (p) => projectPoint(planeToWorld(plane, p, local), camera, size, basis);
    return { plane, depth: project({ x: 0, y: 0 })?.depth ?? Infinity, project };
  }).sort((a, b) => a.depth - b.depth);
  const polyline = (points, project) => {
    let previous = false;
    return points.map((p) => {
      const screen = project(p);
      const cmd = previous ? 'L' : 'M';
      previous = !!screen;
      return screen ? `${cmd} ${screen.x} ${screen.y}` : '';
    }).join(' ');
  };
  return (
    <div className="vector-view vector-planes" style={hidden ? { display: 'none' } : undefined}>
      <div className="vector-toolbar">
        <div className="vector-toolbar-group">
          <button className="ui-btn" onClick={onBack}>Back to 2D</button>
          <strong>3D drawing planes</strong>
        </div>
        <div className="vector-toolbar-group">
          {['orbit', 'pan', 'select'].map((mode) => <button className="ui-btn" key={mode}
            aria-pressed={tool === mode}
            onClick={() => setTool(mode)}>{mode[0].toUpperCase() + mode.slice(1)}</button>)}
        </div>
        <div className="vector-toolbar-group">
          <button className="ui-btn" onClick={() => zoom(1 / 1.2)} aria-label="Zoom out">−</button>
          <button className="ui-btn" onClick={() => zoom(1.2)} aria-label="Zoom in">+</button>
          <button className="ui-btn" onClick={() => setCamera((c) => fitDrawingCamera(c, planes))}>Fit scene</button>
          <button className="ui-btn" onClick={() => setCamera(fitDrawingCamera(DEFAULT_PLANE_VIEW, planes))}>Reset camera</button>
          <select className="ui-select" aria-label="Camera projection" value={camera.projection}
            onChange={(e) => setCamera({ ...camera, projection: e.target.value })}>
            <option value="perspective">Perspective</option><option value="orthographic">Orthographic</option>
          </select>
        </div>
        {!readOnly && <div className="vector-toolbar-group">
          <button className="ui-btn" onClick={undo} disabled={!canUndo}>Undo</button>
          <button className="ui-btn" onClick={redo} disabled={!canRedo}>Redo</button>
        </div>}
      </div>
      <div className="vector-planes-body">
        <div className={`vector-planes-surface ${tool}`} ref={surface} tabIndex={0} role="group" aria-label="Drawing plane scene"
          onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish} onDoubleClick={editAt}
          onContextMenu={(e) => e.preventDefault()}>
          {placed.map(({ plane, project }) => {
            const corners = planeCorners(plane).map(project);
            const activePlane = plane.id === active?.id;
            const guide = (a, b) => polyline([a, b], project);
            const x = plane.width / 2, y = plane.height / 2;
            const transform = planeMatrix(plane, camera, size, SHARP, basis);
            // One layer per plane, far to near, so a nearer grid covers farther art.
            return <Fragment key={plane.id}>
              <svg width="100%" height="100%" aria-hidden="true">
                {corners.every(Boolean) && <polygon points={corners.map((p) => `${p.x},${p.y}`).join(' ')}
                  className={activePlane ? 'active-plane' : undefined} />}
                {Array.from({ length: 9 }, (_, i) => {
                  const px = (i - 4) * x / 5, py = (i - 4) * y / 5;
                  return <path key={i} d={`${guide({ x: px, y: -y }, { x: px, y })} ${guide({ x: -x, y: py }, { x, y: py })}`}
                    className={activePlane ? 'active-grid' : 'plane-grid'} />;
                })}
              </svg>
              {transform && plane.art && <PlaneArt plane={plane} transform={transform} />}
            </Fragment>;
          })}
          {!placed.length && <p className="vector-planes-empty">{planes.length ? 'All drawing planes are hidden.' : 'Add an XY, XZ, or YZ drawing plane to begin.'}</p>}
          <p className="vector-planes-hint">Right-drag to orbit · Middle or Shift-drag to pan · Scroll to zoom</p>
        </div>
        <aside className="vector-planes-panel" aria-label="Drawing planes">
          <strong>Planes</strong>
          {!readOnly && <div className="vector-planes-actions">{Object.keys(PRESETS).map((key) =>
            <button key={key} className="ui-btn" onClick={() => addPlane(key)}>+ {key}</button>)}</div>}
          {!!planes.length && <label>Active plane <select className="ui-select" value={active.id} onChange={(e) => select(e.target.value)}>
            {planes.map((p) => <option key={p.id} value={p.id}>{p.name}{p.visible ? '' : ' (hidden)'}</option>)}
          </select></label>}
          {active && !readOnly && <div className="vector-planes-fields" key={active.id}>
            <button className="ui-btn primary" title="Open this plane in the 2D editor (or double-click it)" onClick={() => onEdit(active.id)}>Edit plane</button>
            <PlaneField label="Name" value={active.name} onCommit={(name) => update(active.id, { name })} />
            <label><input type="checkbox" checked={active.visible} onChange={(e) => update(active.id, { visible: e.target.checked })} /> Visible</label>
            {!active.visible && <small>Show this plane before drawing on it.</small>}
            {[['position', 'Position', -WORLD_LIMIT, WORLD_LIMIT], ['rotation', 'Rotation (°)', -360, 360]].map(([key, label, min, max]) =>
              <fieldset key={key}><legend>{label}</legend><div className="vector-planes-axes">{AXES.map((axis) =>
                <PlaneField key={axis} label={axis.toUpperCase()} value={active[key][axis]} min={min} max={max}
                  onCommit={(value) => update(active.id, { [key]: { ...active[key], [axis]: value } })} />
              )}</div></fieldset>)}
            <div className="vector-planes-axes">
              {[['scale', 'Scale', 0.1, 10, 0.1], ['width', 'Width', 32, 2400, 1], ['height', 'Height', 32, 2400, 1]].map(([key, label, min, max, step]) =>
                <PlaneField key={key} label={label} value={active[key]} min={min} max={max} step={step}
                  onCommit={(value) => update(active.id, { [key]: value })} />)}
            </div>
            <div className="vector-planes-actions">
              <button className="ui-btn" onClick={() => addPlane(null, active)}>Duplicate</button>
              <button className="ui-btn" onClick={() => onChange(planes.filter((p) => p.id !== active.id))}>Delete plane</button>
            </div>
          </div>}
        </aside>
      </div>
    </div>
  );
}

export default DrawingPlanesView;
