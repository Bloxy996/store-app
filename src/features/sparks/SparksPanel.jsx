import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';

import { IconDownload, IconImage, IconInbox, IconLink2, IconLoader, IconPlus, IconSliders, IconTrash, IconUpload, IconX, IconZap } from '../../components/icons.jsx';
import { useDriveImageUrl } from '../../hooks/useDriveImageUrl.js';
import { isProxy } from '../../lib/driveApi.js';
import { loadSortedCategories, toggleSortedCategory } from '../../lib/sortedCategories.js';
import { SPARK_KINDS, SPARK_KIND_LABELS } from '../../lib/sparkStore.js';
import { SparkCaptureForm } from './SparkCaptureForm.jsx';

const SparkSelectionBar = lazy(() => import('./SparkTriage.jsx').then((m) => ({ default: m.SparkSelectionBar })));
const SparkImportPanel = lazy(() => import('./SparkTriage.jsx').then((m) => ({ default: m.SparkImportPanel })));

// Pseudo-category for the triage inbox (sparks not looked at yet).
const INBOX = '\u0000inbox';

const CategorySorterPanel = lazy(() => import('./CategorySorterPanel.jsx').then((m) => ({ default: m.CategorySorterPanel })));

// The Android companion APK is built by CI (see deploy.yml) and published as a
// GitHub Release asset, which gives it a stable URL that works from any host
// (Vercel can't build it, GitHub Pages doesn't need to serve it). Override with
// VITE_APK_URL if it ever lives elsewhere. No probe request: a HEAD check would
// log a console error whenever the file is missing.
const APK_URL = import.meta.env.VITE_APK_URL
  || 'https://github.com/Bloxy996/store-app/releases/download/android-latest/store-sparks.apk';
function AndroidApkLink() {
  return (
    <a className="spark-apk-link muted small" href={APK_URL} rel="noopener" title="Android widget, quick-settings tile and accessibility button for quick capture">
      <IconDownload size={12} /> Get the Android app (.apk)
    </a>
  );
}

// Web addresses in a spark's text become links (resources stay sparks).
function linkify(text) {
  return text.split(/(https?:\/\/[^\s<>"')\]]+)/g).map((part, i) =>
    i % 2 ? (
      <a key={i} href={part} target="_blank" rel="noopener noreferrer">
        {part}
      </a>
    ) : (
      part
    )
  );
}

// Clicking a thumbnail opens the screenshot as a normal image tab (App.jsx
// registers `.store/` images in filesById for this).
function SparkScreenshotThumb({ token, fileId, onOpen }) {
  const { url } = useDriveImageUrl(token, fileId);
  if (!url) return <div className="spark-thumb spark-thumb-loading" />;
  return (
    <button className="spark-thumb-btn" title="Open image" onClick={onOpen}>
      <img className="spark-thumb" src={url} alt="" />
    </button>
  );
}

// `focusFileId`, when set (via a note's "N sparks" indicator — see
// SparkFileMentions.jsx), pre-filters the list to sparks linked to that
// file instead of by category, and shows a "clear filter" chip.
const SparksPanel = React.memo(function SparksPanel({ token, sparks, loaded = true, categoryTree, busy, addSparkCapture, deleteSpark, saveSparks, filesMeta, getBody, onOpenNote, focusFileId, onClearFocusFile, autoOpenCapture, page, triage }) {
  const [activeCategory, setActiveCategory] = useState(null);
  const [captureOpen, setCaptureOpen] = useState(!!autoOpenCapture);
  const [importOpen, setImportOpen] = useState(false);
  // Triage (page only): a kind filter and the ticked sparks.
  const [kindFilter, setKindFilter] = useState('all');
  const [selected, setSelected] = useState(() => new Set());
  const inboxCount = useMemo(() => sparks.filter((s) => s.untriaged).length, [sparks]);
  useEffect(() => setSelected(new Set()), [activeCategory, focusFileId, kindFilter]);
  const toggleSelected = (id) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  // Which categories the user has toggled into "sorter" mode (lib/
  // sortedCategories.js) — any number of them, independently. Re-read from
  // localStorage into state on toggle so the tree/panel below re-render.
  const [sortedCategories, setSortedCategories] = useState(() => loadSortedCategories());
  const activeIsSorted = !!activeCategory && sortedCategories.has(activeCategory);

  const handleToggleSorter = (path, e) => {
    e.stopPropagation();
    setSortedCategories(toggleSortedCategory(path));
  };

  const visible = useMemo(() => {
    let list = sparks;
    if (focusFileId) {
      list = list.filter((s) => (s.linkedFileIds || []).includes(focusFileId));
    } else if (activeCategory === INBOX) {
      list = list.filter((s) => s.untriaged);
    } else if (activeCategory) {
      list = list.filter((s) => s.category === activeCategory || s.category.startsWith(`${activeCategory}/`));
    } else {
      return [];
    }
    if (page && kindFilter !== 'all') list = list.filter((s) => (s.kind || 'none') === kindFilter);
    // Stable sort: sparks imported together keep their document order.
    return list.slice().sort((a, b) => b.createdAt - a.createdAt);
  }, [sparks, activeCategory, focusFileId, page, kindFilter]);
  const selectedIds = useMemo(() => new Set(visible.filter((s) => selected.has(s.id)).map((s) => s.id)), [visible, selected]);
  const topicImages = page && triage && activeCategory && activeCategory !== INBOX ? triage.topicImageCount(activeCategory) : 0;

  return (
    <div className={page ? 'side-panel sparks-page' : 'side-panel'}>
      <div className="side-panel-header">
        <span className="side-panel-title">Sparks</span>
        <span className="side-panel-count">{sparks.length}</span>
        {page && triage && (
          <button className="ws-btn" title="Import a Word document as sparks" disabled={!loaded} onClick={() => setImportOpen((v) => !v)}>
            <IconUpload size={14} /> Import
          </button>
        )}
        <button className={page ? 'ws-btn' : 'icon-btn'} title="New spark" onClick={() => setCaptureOpen((v) => !v)}>
          <IconPlus size={14} />{page && ' New spark'}
        </button>
      </div>
      {captureOpen && (
        <div className="spark-capture-panel">
          <SparkCaptureForm
            sparks={sparks}
            filesMeta={filesMeta}
            getBody={getBody}
            busy={busy}
            autoFocus={autoOpenCapture}
            canAttachScreenshot={!isProxy(token)}
            onSubmit={async (payload) => {
              await addSparkCapture(payload);
            }}
          />
        </div>
      )}
      {importOpen && (
        <Suspense fallback={null}>
          <SparkImportPanel sparks={sparks} saveSparks={saveSparks} triage={triage} onDone={() => setImportOpen(false)} />
        </Suspense>
      )}
      {focusFileId && (
        <div className="spark-focus-banner">
          Showing sparks linked to this file
          <button className="icon-btn" onClick={onClearFocusFile} title="Show all sparks">
            <IconX size={12} />
          </button>
        </div>
      )}
      <div className="side-panel-body spark-panel-body">
        {!focusFileId && (
          <div className="spark-category-list">
            {categoryTree.length === 0 && <p className="muted small empty-hint">No sparks yet. Tap + to capture one.</p>}
            {page && inboxCount > 0 && (
              <div className="tag-row" style={{ paddingLeft: 10 }}>
                <button className={`spark-category-select ${activeCategory === INBOX ? 'active' : ''}`} title="Sparks waiting to be triaged" onClick={() => setActiveCategory(activeCategory === INBOX ? null : INBOX)}>
                  <IconInbox size={13} className="tag-row-icon" />
                  <span className="tag-row-name">Inbox</span>
                  <span className="tag-row-count">{inboxCount}</span>
                </button>
              </div>
            )}
            {categoryTree.map(({ path, name, depth, count }) => (
              <div key={path} className="tag-row" style={{ paddingLeft: 10 + depth * 16 }}>
                <button
                  className={`spark-category-select ${activeCategory === path ? 'active' : ''}`}
                  title={path}
                  onClick={() => setActiveCategory(activeCategory === path ? null : path)}
                >
                  <IconZap size={13} className="tag-row-icon" />
                  <span className="tag-row-name">{name}</span>
                  <span className="tag-row-count">{count}</span>
                </button>
                <button
                  className={`icon-btn ${sortedCategories.has(path) ? 'active' : ''}`}
                  title={
                    sortedCategories.has(path)
                      ? 'Similarity sorter is on for this category (sparks filed directly under it, not nested sub-categories) — click to turn off'
                      : 'Turn on the similarity sorter for this category (sparks filed directly under it, not nested sub-categories)'
                  }
                  onClick={(e) => handleToggleSorter(path, e)}
                >
                  <IconSliders size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
        {(activeCategory || focusFileId) && !activeIsSorted && (
          <div className="spark-list">
            {page && triage && (
              <div className="spark-list-tools">
                <label className="spark-select-all" title="Select all shown">
                  <input
                    type="checkbox"
                    checked={visible.length > 0 && selectedIds.size === visible.length}
                    onChange={(e) => setSelected(e.target.checked ? new Set(visible.map((s) => s.id)) : new Set())}
                  />
                </label>
                {[['all', 'All'], ...SPARK_KINDS, ['none', 'No kind']].map(([id, label]) => (
                  <button key={id} className={`spark-kind-filter ${kindFilter === id ? 'active' : ''}`} onClick={() => setKindFilter(id)}>
                    {label}
                  </button>
                ))}
                {topicImages > 0 && (
                  <button className="spark-kind-filter spark-topic-images" title="Open this topic's image board" onClick={() => triage.openTopicImages(activeCategory)}>
                    <IconImage size={12} /> {topicImages} image{topicImages === 1 ? '' : 's'}
                  </button>
                )}
              </div>
            )}
            {page && triage && selectedIds.size > 0 && (
              <Suspense fallback={null}>
                <SparkSelectionBar sparks={sparks} selectedIds={selectedIds} onClear={() => setSelected(new Set())} saveSparks={saveSparks} busy={busy} triage={triage} />
              </Suspense>
            )}
            {visible.length === 0 && <p className="muted small empty-hint">No sparks here.</p>}
            {visible.map((s) => (
              <div className={`spark-row ${selectedIds.has(s.id) ? 'selected' : ''}`} key={s.id}>
                {page && triage && <input type="checkbox" className="spark-row-check" aria-label="Select" checked={selectedIds.has(s.id)} onChange={() => toggleSelected(s.id)} />}
                {s.screenshotFileId && <SparkScreenshotThumb token={token} fileId={s.screenshotFileId} onOpen={() => onOpenNote(s.screenshotFileId)} />}
                <div className="spark-row-body">
                  {s.text && <div className="spark-row-text">{linkify(s.text)}</div>}
                  <div className="spark-row-meta">
                    {s.kind && <span className="spark-kind-badge">{SPARK_KIND_LABELS[s.kind]}</span>}
                    <span className="spark-row-category">{s.category}</span>
                    {(s.linkedFileIds || []).map((fid) => {
                      const f = filesMeta.find((ff) => ff.id === fid);
                      if (!f) return null;
                      return (
                        <button key={fid} className="spark-chip" onClick={() => onOpenNote(fid)}>
                          <IconLink2 size={10} />
                          {f.name.replace(/\.md$/i, '')}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <button className="icon-btn spark-delete-btn" title="Delete spark" onClick={() => deleteSpark(s.id)}>
                  {busy ? <IconLoader size={13} /> : <IconTrash size={13} />}
                </button>
              </div>
            ))}
          </div>
        )}
        {page && !activeCategory && !focusFileId && categoryTree.length > 0 && (
          <p className="muted small empty-hint spark-list">Pick a category to see its sparks.</p>
        )}
        {activeIsSorted && (
          <Suspense fallback={null}>
            <CategorySorterPanel sparks={sparks} category={activeCategory} busy={busy} saveSparks={saveSparks} />
          </Suspense>
        )}
      </div>
      <AndroidApkLink />
    </div>
  );
});

export { SparksPanel };
