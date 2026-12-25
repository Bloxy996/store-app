import { useRef, useState } from 'react';
import { AUTOMATION, automationDefault, evaluateCurve, parseAutomation } from './songState.js';
import './song.css';

const LABELS = { volume: 'Volume', speed: 'Speed', reverb: 'Reverb', detune: 'Detune', cutoff: 'Cutoff' };
const PRESETS = { Swell: [0, 1, 0], 'Fade in': [0, 1], 'Fade out': [1, 0], 'Ramp up': [0.25, 0.75], 'Ramp down': [0.75, 0.25] };
const clamp = (v) => Math.max(0, Math.min(1, v));
const ordinate = (v, min, max) => 1 - (v - min) / (max - min);
const format = (key, v) => key === 'speed' ? `${Number(v.toFixed(2))}×` : key === 'cutoff' ? `${Math.round(v)} Hz` : key === 'detune' ? `${Math.round(v)}¢` : `${Math.round(v * 100)}%`;
const path = (points, fallback, min, max, w, h) => [{ t: 0, v: evaluateCurve(points, 0, fallback) }, ...points, { t: 1, v: evaluateCurve(points, 1, fallback) }]
  .map(({ t, v }) => `${t * w},${ordinate(v, min, max) * h}`).join(' ');

function AutomationPreview({ clip, ramps }) {
  const key = Object.keys(LABELS).find((k) => ramps[k]?.length);
  if (!key) return null;
  const [min, max] = AUTOMATION[key];
  return <svg aria-hidden="true" className="song-curve-preview" viewBox="0 0 100 20" preserveAspectRatio="none">
    <polyline points={path(ramps[key], automationDefault(key, clip), min, max, 100, 20)} />
  </svg>;
}

// Edits the ramps of a placed clip, or of a segment itself. `ramps` is what
// plays now; `defaults` are the ramps of the segment a clip places, which the
// clip follows until a curve is changed here.
function AutomationCurveEditor({ clip, ramps = clip.automation || {}, defaults, title = 'Clip automation', onChange }) {
  const [key, setKey] = useState('volume');
  const [draft, setDraft] = useState(null);
  const gesture = useRef(null);
  const [min, max] = AUTOMATION[key];
  const fallback = automationDefault(key, clip);
  const points = ramps[key] || [];
  const visible = draft || points;
  const save = (next) => onChange(parseAutomation({ ...clip.automation, [key]: next.length || defaults?.[key] ? next : undefined }, true));
  const inherited = !!defaults?.[key] && !clip.automation?.[key];
  // Back to the segment's curve, or to none where it has none.
  const reset = () => onChange(parseAutomation({ ...clip.automation, [key]: undefined }, true));
  const w = 600, h = 120, pad = 9;
  const at = (e) => {
    const svg = e.currentTarget;
    const local = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
    return { t: clamp((local.x - pad) / w), v: min + (max - min) * (1 - clamp((local.y - pad) / h)) };
  };
  const remove = (i) => save(points.filter((_, j) => j !== i));
  return (
    <section className="song-automation" aria-label={title}>
      <div className="song-auto-top">
        <strong>{title}</strong>
        <div className="song-auto-tabs">
          {Object.entries(LABELS).map(([id, label]) => <button type="button" key={id} className={id === key ? 'ui-btn primary' : 'ui-btn ghost'} aria-pressed={id === key} onClick={() => setKey(id)}>
            {label}{ramps[id]?.length ? <span className="song-auto-dot" aria-label="Automated" /> : null}
          </button>)}
        </div>
      </div>
      <div className="song-auto-plot">
        <div className="song-auto-axis"><span>{format(key, max)}</span><span>{format(key, (min + max) / 2)}</span><span>{format(key, min)}</span></div>
        <svg aria-label={`${LABELS[key]} curve`} viewBox={`0 0 ${w + 2 * pad} ${h + 2 * pad}`} preserveAspectRatio="none"
          onPointerDown={(e) => {
            if (e.button) return;
            const index = e.target.dataset.point;
            const point = index === undefined ? at(e) : points[Number(index)];
            const rest = index === undefined ? points : points.filter((_, i) => i !== Number(index));
            gesture.current = { rest, point, moved: index === undefined, x: e.clientX, y: e.clientY };
            if (index === undefined) e.currentTarget.setPointerCapture(e.pointerId);
            else e.target.setPointerCapture(e.pointerId);
            if (gesture.current.moved) setDraft(parseAutomation({ [key]: [...rest, point] })[key]);
          }}
          onPointerMove={(e) => {
            const g = gesture.current;
            if (!g || (!g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 3)) return;
            g.point = at(e);
            g.moved = true;
            setDraft(parseAutomation({ [key]: [...g.rest, g.point] })[key]);
          }}
          onPointerUp={() => {
            const g = gesture.current;
            gesture.current = null;
            setDraft(null);
            if (g?.moved) save([...g.rest, g.point]);
          }}
          onPointerCancel={() => { gesture.current = null; setDraft(null); }}>
          <g transform={`translate(${pad} ${pad})`}>
            <rect width={w} height={h} className="song-auto-bg" />
            {[0, 0.25, 0.5, 0.75, 1].map((v) => <path key={v} d={`M${w * v} 0V${h} M0 ${h * v}H${w}`} className="song-auto-grid" />)}
            <polyline points={path(visible, fallback, min, max, w, h)} className={visible.length ? 'song-auto-line' : 'song-auto-line empty'} />
            {visible.map(({ t, v }, i) => <circle key={i} data-point={i} cx={t * w} cy={ordinate(v, min, max) * h} r="5" tabIndex={0} role="button"
              aria-label={`Point ${Math.round(t * 100)}%, ${format(key, v)}`}
              onDoubleClick={() => remove(i)} onContextMenu={(e) => { e.preventDefault(); remove(i); }}
              onKeyDown={(e) => {
                if (e.key === 'Delete' || e.key === 'Backspace') { e.stopPropagation(); remove(i); }
              }} />)}
          </g>
        </svg>
      </div>
      <div className="song-auto-percent"><span>0%</span><span>50%</span><span>100%</span></div>
      <div className="song-auto-tools">
        {Object.entries(PRESETS).map(([label, values]) => <button key={label} className="ui-btn ghost" type="button" onClick={() => save(values.map((v, i) => ({ t: i / (values.length - 1), v: min + v * (max - min) })))}>{label}</button>)}
        <button className="ui-btn ghost" type="button" disabled={!clip.automation?.[key]} onClick={reset}>Reset</button>
        {!!defaults?.[key] && <button className="ui-btn ghost" type="button" disabled={!points.length} onClick={() => save([])}>Flat here</button>}
        {inherited && <small>From the segment.</small>}
        <small>Click to add · Drag to shape · Double-click or right-click to remove</small>
      </div>
    </section>
  );
}

export { AutomationCurveEditor, AutomationPreview };
