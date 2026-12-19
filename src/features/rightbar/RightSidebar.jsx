import React, { useMemo } from 'react';

import { IconGraph, IconX } from '../../components/icons.jsx';
import { extractHeadings, parseFrontmatter } from '../../lib/markdownParse.js';
import { LinkReports } from './LinkReports.jsx';
import { SpellReport } from './SpellReport.jsx';
import './RightSidebar.css';

// ---------------------------------------------------------------------------
// Right sidebar: context for whatever file is active in the focused pane
// — outline, links in and out, a small local graph, and file info. A
// docked column on desktop; a slide-over from the right on mobile (see
// responsive.css), opened from the pane header.
// ---------------------------------------------------------------------------
const TABS = [
  ['outline', 'Outline'],
  ['links', 'Links'],
  ['graph', 'Graph'],
  ['spelling', 'Spelling'],
  ['info', 'Info']
];

const stripExt = (name) => name.replace(/\.[^.]+$/i, '');

function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function fmtSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

// Depth-1 neighbourhood drawn on a ring: no simulation, so it costs
// nothing to keep open while typing. Capped; the full Graph view has the rest.
const GRAPH_MAX = 24;

function LocalGraph({ file, outgoing, incoming, onOpen, onOpenFull }) {
  const nodes = useMemo(() => {
    const map = new Map();
    outgoing.forEach((f) => map.set(f.id, { file: f, out: true, in: false }));
    incoming.forEach((f) => {
      const cur = map.get(f.id);
      if (cur) cur.in = true;
      else map.set(f.id, { file: f, out: false, in: true });
    });
    map.delete(file.id);
    return Array.from(map.values());
  }, [file.id, outgoing, incoming]);
  const shown = nodes.slice(0, GRAPH_MAX);
  const R = 96;
  const C = 130;
  return (
    <div className="rs-graph">
      <svg viewBox="0 0 260 260" role="img" aria-label={`Notes linked with ${stripExt(file.name)}`}>
        {shown.map((n, i) => {
          const a = (i / shown.length) * Math.PI * 2 - Math.PI / 2;
          const x = C + Math.cos(a) * R;
          const y = C + Math.sin(a) * R;
          const label = stripExt(n.file.name);
          return (
            <g key={n.file.id} className="rs-graph-node" onClick={() => onOpen(n.file.id)}>
              <line x1={C} y1={C} x2={x} y2={y} className={n.in && !n.out ? 'rs-graph-edge in' : 'rs-graph-edge'} />
              <circle cx={x} cy={y} r="5" />
              <text x={x} y={y + (y < C ? -9 : 16)} textAnchor="middle">
                {label.length > 14 ? `${label.slice(0, 13)}…` : label}
              </text>
              <title>{label}</title>
            </g>
          );
        })}
        <circle cx={C} cy={C} r="7" className="rs-graph-center" />
      </svg>
      {nodes.length === 0 && <p className="muted small empty-hint">No links to or from this note yet.</p>}
      {nodes.length > GRAPH_MAX && <p className="muted small empty-hint">Showing {GRAPH_MAX} of {nodes.length} linked notes.</p>}
      {nodes.length > 0 && <p className="muted small rs-graph-legend">Solid: this note links there. Dashed: links here only.</p>}
      <button className="ui-btn rs-graph-full" onClick={onOpenFull} title="Open the Graph view showing only this note and the notes around it">
        <IconGraph size={14} /> Open in Graph view
      </button>
    </div>
  );
}

function FileRows({ files, empty, onOpen }) {
  if (!files.length) return <p className="muted small empty-hint">{empty}</p>;
  return files.map((f) => (
    <button key={f.id} className="toc-row" onClick={() => onOpen(f.id)} title={f.name}>
      {stripExt(f.name)}
    </button>
  ));
}

const RightSidebar = React.memo(function RightSidebar({ file, content, linkIndex, outgoingIds, incomingIds, filesById, onOpenFile, onOpenFullGraph, onNavigate, onClose, width, tab, onTab: setTab, spelling, reports }) {
  const isNote = file?.kind === 'note';
  const headings = useMemo(() => (isNote && tab === 'outline' ? extractHeadings(content) : []), [isNote, tab, content]);
  const toFiles = (ids) => ids.map((id) => filesById.get(id)).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
  const outgoing = useMemo(() => toFiles(outgoingIds), [outgoingIds, filesById]);
  const incoming = useMemo(() => toFiles(incomingIds), [incomingIds, filesById]);
  const info = useMemo(() => {
    if (!file || tab !== 'info') return null;
    const rec = linkIndex.records.find((r) => r.id === file.id);
    const body = isNote ? parseFrontmatter(content || '').body : '';
    const words = body.trim() ? body.trim().split(/\s+/).length : 0;
    return { path: rec?.dir || '', words, chars: body.length };
  }, [file, tab, linkIndex, isNote, content]);

  return (
    <aside className="right-dock" style={{ width }} aria-label="File details">
      <div className="rs-tabs" role="tablist">
        {TABS.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={`rs-tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
        <button className="icon-btn rs-close" onClick={onClose} title="Close details sidebar" aria-label="Close details sidebar">
          <IconX size={14} />
        </button>
      </div>
      <div className="rs-body">
        {!file || ['graph', 'assetlib', 'home', 'codex', 'sparks', 'chat', 'settings', 'timelinepage'].includes(file.kind) ? (
          tab === 'links' && reports ? (
            <LinkReports file={null} linkIndex={linkIndex} onOpenFile={onOpenFile} {...reports} />
          ) : tab === 'spelling' && spelling ? (
            <SpellReport file={null} onOpenFile={onOpenFile} {...spelling} />
          ) : (
            <p className="muted small empty-hint">{reports ? 'Open a file to see its details. The Links tab lists unmade links and unlinked mentions for the whole space, and Spelling checks all of it.' : 'Open a file to see its details.'}</p>
          )
        ) : tab === 'outline' ? (
          !isNote ? (
            <p className="muted small empty-hint">Outlines are for notes.</p>
          ) : headings.length === 0 ? (
            <p className="muted small empty-hint">No headings in this note yet.</p>
          ) : (
            headings.map((h, idx) => (
              <button key={`${h.id}-${idx}`} className="toc-row" style={{ paddingLeft: `${10 + (h.level - 1) * 14}px` }} onClick={() => onNavigate(h.lineIndex, h.id)} title={h.text}>
                {h.text || <span className="muted">Untitled heading</span>}
              </button>
            ))
          )
        ) : tab === 'links' ? (
          <>
            <div className="rs-section-title">Backlinks <span className="rs-count">{incoming.length}</span></div>
            <FileRows files={incoming} empty="Nothing links here yet." onOpen={onOpenFile} />
            <div className="rs-section-title">Outgoing links <span className="rs-count">{outgoing.length}</span></div>
            <FileRows files={outgoing} empty="This file links to nothing yet." onOpen={onOpenFile} />
            {isNote && reports && <LinkReports file={file} linkIndex={linkIndex} onOpenFile={onOpenFile} {...reports} />}
          </>
        ) : tab === 'spelling' ? (
          spelling ? <SpellReport file={file} onOpenFile={onOpenFile} {...spelling} /> : null
        ) : tab === 'graph' ? (
          <LocalGraph file={file} outgoing={outgoing} incoming={incoming} onOpen={onOpenFile} onOpenFull={() => onOpenFullGraph(file.id)} />
        ) : (
          <dl className="rs-info">
            <dt>Name</dt>
            <dd>{file.name}</dd>
            <dt>Folder</dt>
            <dd>{info?.path || 'Store root'}</dd>
            <dt>Type</dt>
            <dd>{file.kind}</dd>
            <dt>Modified</dt>
            <dd>{fmtDate(file.modifiedTime)}</dd>
            {file.createdTime && (
              <>
                <dt>Created</dt>
                <dd>{fmtDate(file.createdTime)}</dd>
              </>
            )}
            {fmtSize(file.size) && (
              <>
                <dt>Size</dt>
                <dd>{fmtSize(file.size)}</dd>
              </>
            )}
            {isNote && (
              <>
                <dt>Words</dt>
                <dd>{info?.words ?? 0}</dd>
                <dt>Characters</dt>
                <dd>{info?.chars ?? 0}</dd>
              </>
            )}
            <dt>Links</dt>
            <dd>{outgoing.length} out · {incoming.length} in</dd>
          </dl>
        )}
      </div>
    </aside>
  );
});

export { RightSidebar };
