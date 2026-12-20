import { vanishingPoints } from './perspectiveGuides.js';

const COLORS = ['#59b6ef', '#f18e7d', '#eac15e'];

function PerspectiveControls({ guide, onChange, onReset }) {
  return (
    <div className="vector-toolbar vector-perspective-controls" aria-label="Perspective guide settings">
      <label>Grid
        <select className="ui-select" value={guide.mode} onChange={(e) => onChange({ ...guide, mode: Number(e.target.value) })}>
          <option value={1}>1-point</option><option value={2}>2-point</option><option value={3}>3-point</option>
        </select>
      </label>
      <label>Opacity <input type="range" min="0.1" max="1" step="0.05" value={guide.opacity}
        onChange={(e) => onChange({ ...guide, opacity: Number(e.target.value) })} /><output>{Math.round(guide.opacity * 100)}%</output></label>
      <label>Density <input type="range" min="4" max="36" value={guide.density}
        onChange={(e) => onChange({ ...guide, density: Number(e.target.value) })} /><output>{guide.density}</output></label>
      <label><input type="checkbox" checked={guide.snap} onChange={(e) => onChange({ ...guide, snap: e.target.checked })} /> Snap strokes</label>
      <button type="button" className="ui-btn" onClick={onReset}>Reset guides</button>
      <span>Use Select to drag the vanishing points or horizon.</span>
    </div>
  );
}

function PerspectiveGrid({ guide, bounds }) {
  const vps = vanishingPoints(guide);
  const { left, right, top, bottom } = bounds;
  const pathFor = (vp, i) => {
    const extent = Math.hypot(Math.max(Math.abs(left - vp.x), Math.abs(right - vp.x)), Math.max(Math.abs(top - vp.y), Math.abs(bottom - vp.y))) + 1;
    return Array.from({ length: guide.density }, (_, n) => {
      const angle = (n + (i ? 0.4 : 0.15)) * Math.PI / guide.density;
      const dx = Math.cos(angle) * extent, dy = Math.sin(angle) * extent;
      return `M ${vp.x - dx} ${vp.y - dy} L ${vp.x + dx} ${vp.y + dy}`;
    }).join(' ');
  };
  const unit = Math.max(1, (right - left) / guide.density);
  const horizontalUnit = Math.max(1, (bottom - top) / guide.density);
  const parallel = guide.mode < 3 && Array.from({ length: guide.density + 2 }, (_, i) => {
    const x = Math.floor(left / unit) * unit + i * unit;
    const y = Math.floor(top / horizontalUnit) * horizontalUnit + i * horizontalUnit;
    return `M ${x} ${top} V ${bottom}${guide.mode === 1 && y < bottom ? ` M ${left} ${y} H ${right}` : ''}`;
  }).join(' ');
  return (
    <g opacity={guide.opacity} aria-hidden="true" fill="none" pointerEvents="none">
      {parallel && <path d={parallel} stroke="var(--text-muted)" strokeOpacity="0.65" vectorEffect="non-scaling-stroke" />}
      {vps.map((vp, i) => <path key={i} d={pathFor(vp, i)} stroke={COLORS[i]} vectorEffect="non-scaling-stroke" />)}
      <path d={`M ${left} ${guide.horizon} H ${right}`} stroke="var(--text-normal)" strokeWidth="1.5" strokeDasharray="6 5" vectorEffect="non-scaling-stroke" />
    </g>
  );
}

function PerspectiveHandles({ guide, zoom, editable, onDrag, onNudge }) {
  const vps = vanishingPoints(guide);
  const horizonX = vps.length > 1 ? (vps[0].x + vps[1].x) / 2 : vps[0].x + 50 / zoom;
  const radius = 7 / zoom;
  const nudge = (e, handle, point) => {
    const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (!dx && !dy) return;
    e.preventDefault();
    e.stopPropagation();
    const step = (e.shiftKey ? 20 : 4) / zoom;
    onNudge(handle, { x: point.x + dx * step, y: point.y + dy * step });
  };
  const controls = (handle, point, label) => editable ? {
    tabIndex: 0, 'aria-label': label, role: 'slider', 'aria-valuenow': Math.round(handle === 'horizon' ? point.y : point.x),
    onPointerDown: (e) => onDrag(e, handle), onKeyDown: (e) => nudge(e, handle, point)
  } : { 'aria-hidden': true };
  return (
    <g pointerEvents={editable ? 'all' : 'none'}>
      {vps.map((vp, i) => (
        <g key={i} transform={`translate(${vp.x} ${vp.y})`} className={editable ? 'vector-perspective-handle' : undefined}
          {...controls(i, vp, `Vanishing point ${i + 1}`)}>
          <circle r={radius * 1.5} fill="transparent" />
          <circle r={radius} fill={COLORS[i]} stroke="var(--bg-0)" strokeWidth={1.5 / zoom} />
        </g>
      ))}
      <g transform={`translate(${horizonX} ${guide.horizon})`} className={editable ? 'vector-perspective-handle horizon' : undefined}
        {...controls('horizon', { x: horizonX, y: guide.horizon }, 'Perspective horizon')}>
        <rect x={-radius * 2} y={-radius} width={radius * 4} height={radius * 2} rx={radius / 2} fill="var(--bg-0)" stroke="var(--text-normal)" strokeWidth={1 / zoom} />
        <path d={`M ${-radius} 0 H ${radius}`} stroke="var(--text-normal)" strokeWidth={1.5 / zoom} />
      </g>
    </g>
  );
}

export { PerspectiveControls, PerspectiveGrid, PerspectiveHandles };
