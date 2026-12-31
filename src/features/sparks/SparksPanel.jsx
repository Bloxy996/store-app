import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { IconAudio, IconVideo, IconChevronDown, IconEraser, IconCheck, IconDownload, IconEdit, IconImage, IconInbox, IconLink2, IconLoader, IconPlus, IconSearch, IconSliders, IconTrash, IconUpload, IconX, IconZap } from '../../components/icons.jsx';
import { isProxy } from '../../lib/driveApi.js';
import { addSparkTags, allSparkTags, cleanCategoryPath, dedupeSparks, filterSparkCategoryTree, hasSparkTag, isAudioSpark, isImageSpark, isTextSpark, isVideoSpark, makeSparkId, removeSparkTag, shiftCategoryOrder, splitMediaSparks, mergeSparkCopies } from '../../lib/sparkStore.js';
import { NEAR_TITLE, likenessLabel, sortMembers, sortPositions } from '../../lib/sparkSorts.js';
import { searchMembers, searchPositions } from '../../lib/sparkSearches.js';
import { SparkCaptureForm } from './SparkCaptureForm.jsx';
import { SparkEditRow } from './SparkEditRow.jsx';
import { SparkAudioCard } from './SparkAudio.jsx';
import { SparkImageCard, SparkLightbox } from './SparkImages.jsx';
import { SparkTagEditor } from './SparkTags.jsx';

const SparkSortForm = lazy(() => import('./SparkSortForm.jsx').then((m) => ({ default: m.SparkSortForm })));
const SparkSearchForm = lazy(() => import('./SparkSearchForm.jsx').then((m) => ({ default: m.SparkSearchForm })));
const SparkSelectionBar = lazy(() => import('./SparkTriage.jsx').then((m) => ({ default: m.SparkSelectionBar })));
const SparkLookupPanel = lazy(() => import('./SparkLookupPanel.jsx').then((m) => ({ default: m.SparkLookupPanel })));
const SparkSpellPanel = lazy(() => import('./SparkSpellPanel.jsx').then((m) => ({ default: m.SparkSpellPanel })));
const SparkImportPanel = lazy(() => import('./SparkTriage.jsx').then((m) => ({ default: m.SparkImportPanel })));

// Pseudo-category for the triage inbox (sparks not looked at yet).
const INBOX = '\u0000inbox';
// Pseudo-category for every spark at once.
const ALL = '\u0000all';
// Prefixes of a saved sort or search picked in the same list.
const SORT = '\u0000sort:';
const SEARCH = '\u0000search:';
const VIEW_OF = { text: 'text', image: 'images', audio: 'audio', video: 'video' };
// Rows are mounted a page at a time (more as the list is scrolled), so a
// category with thousands of sparks opens as fast as one with ten.
const PAGE_SIZE = 200;
// Drag payloads: spark ids onto a category, or a category onto another.
const DRAG_SPARKS = 'application/x-store-sparks';
const DRAG_CATEGORY = 'application/x-store-spark-category';


// The Android companion APK is built by CI (see deploy.yml) and published as a
// GitHub Release asset, which gives it a stable URL that works from any host
// (Vercel can't build it, GitHub Pages doesn't need to serve it). Override with
// VITE_APK_URL if it ever lives elsewhere. No probe request: a HEAD check would
// log a console error whenever the file is missing.
const APK_URL = import.meta.env.VITE_APK_URL
  || 'https://github.com/Bloxy996/store-app/releases/download/android-latest/store-sparks.apk';
function AndroidApkLink() {
  return (
    <a className="spark-apk-link muted small" href={APK_URL} rel="noopener" title="Android floating bubble, widget and quick-settings tile for quick capture">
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

// One dense line per spark: text, then kind/category/links on the right
// (under the text when the pane is narrow). Text is clamped to two lines;
// clicking it shows the rest.
const SparkRow = React.memo(function SparkRow({ spark: s, index, selectable, selected, showCategory, fileNames, busy, score, knownTags, onToggle, onOpenNote, onDelete, onDragStart, onAddTags, onRemoveTag, onPickTag, onEdit, near }) {
  return (
    <div className={`spark-row ${selected ? 'selected' : ''}`}>
      {selectable && <span className="spark-row-grip" draggable title="Drag onto a category to move" onDragStart={(e) => onDragStart(e, s.id)} />}
      {selectable && <input type="checkbox" className="spark-row-check" aria-label="Select" checked={selected} onClick={(e) => onToggle(s.id, index, e.shiftKey)} onChange={() => {}} />}
      <div className="spark-row-body">
        {s.text && (
          <div className="spark-row-text">{linkify(s.text)}</div>
        )}
        <div className="spark-row-meta">
          {score !== undefined && <span className="spark-row-score" title="Similarity to the phrase">{score.toFixed(2)}</span>}
          {near && <span className="spark-row-score" title={NEAR_TITLE}>{near}</span>}
          {showCategory && <span className="spark-row-category">{s.category}</span>}
          <SparkTagEditor tags={s.tags} known={knownTags} disabled={busy} onAdd={(tags) => onAddTags(s.id, tags)} onRemove={(tag) => onRemoveTag(s.id, tag)} onPick={onPickTag} />
          {(s.linkedFileIds || []).map((fid) => {
            const name = fileNames.get(fid);
            if (!name) return null;
            return (
              <button key={fid} className="spark-chip" onClick={() => onOpenNote(fid)}>
                <IconLink2 size={10} />
                {name}
              </button>
            );
          })}
        </div>
      </div>
      {onEdit && (
        <button className="icon-btn spark-delete-btn" title="Edit text, category and links" disabled={busy} onClick={() => onEdit(s.id)}>
          <IconEdit size={12} />
        </button>
      )}
      <button className="icon-btn spark-delete-btn" title="Delete spark" disabled={busy} onClick={() => onDelete(s.id)}>
        {busy ? <IconLoader size={12} /> : <IconTrash size={12} />}
      </button>
    </div>
  );
});

// `focusFileId`, when set (via a note's "N sparks" indicator — see
// SparkFileMentions.jsx), pre-filters the list to sparks linked to that
// file instead of by category, and shows a "clear filter" chip.
const SparksPanel = React.memo(function SparksPanel({ token, sparks, loaded = true, categoryTree, busy, addSparkCapture, uploadSparkImages, deleteSpark, saveSparks, filesMeta, getBody, onOpenNote, focusFileId, onClearFocusFile, tagRequest, onTagRequestHandled, autoOpenCapture, page, triage, similarity, dictionary = [], renameCategory, saveCategoryOrder, sorts, searches }) {
  const [activeCategory, setActiveCategory] = useState(null);
  const [captureOpen, setCaptureOpen] = useState(!!autoOpenCapture);
  const [captureError, setCaptureError] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [importJob, setImportJob] = useState(null);
  const [lookupOpen, setLookupOpen] = useState(false);
  const [categoryQuery, setCategoryQuery] = useState('');
  // Triage (page only): a kind filter and the ticked sparks.
  // '' = any; otherwise only sparks carrying this tag.
  const [tagFilter, setTagFilter] = useState(tagRequest?.tag || '');
  const knownTags = useMemo(() => allSparkTags(sparks), [sparks]);
  const filteredCategoryTree = useMemo(() => filterSparkCategoryTree(categoryTree || [], categoryQuery), [categoryTree, categoryQuery]);
  // The filtered tag may lose its last spark (removed, deleted, renamed).
  // The tag as the dropdown spells it, so a click on `boss` selects `Boss`.
  const activeTag = (tagFilter && knownTags.find((k) => k.tag.toLowerCase() === tagFilter.toLowerCase())?.tag) || '';
  // A filter whose tag is gone is dropped, not kept to come back later.
  useEffect(() => {
    if (loaded && tagFilter && !activeTag) setTagFilter('');
  }, [loaded, tagFilter, activeTag]);
  const sparksRef = useRef(sparks);
  sparksRef.current = sparks;
  const addTags = useCallback((id, tags) => saveSparks((current) => current.map((s) => (s.id === id ? addSparkTags(s, tags) : s))), [saveSparks]);
  const removeTag = useCallback((id, tag) => saveSparks((current) => current.map((s) => (s.id === id ? removeSparkTag(s, tag) : s))), [saveSparks]);
  const [editingId, setEditingId] = useState(null);
  const saveEdit = async (id, changes, newImageFiles = [], newAudioFiles = [], clipField = 'audioFileIds', splitMedia = false) => {
    const added = newImageFiles.length ? await uploadSparkImages(newImageFiles) : [];
    const addedAudio = newAudioFiles.length ? await uploadSparkImages(newAudioFiles) : [];
    await saveSparks((current) => {
      const updated = current.map((s) => {
        if (s.id !== id) return s;
        const next = { ...s, ...changes };
        if (added.length) next.imageFileIds = [...(next.imageFileIds || []), ...added];
        if (addedAudio.length) next[clipField] = [...(next[clipField] || []), ...addedAudio];
        return next;
      });
      return splitMedia ? splitMediaSparks(updated, [id]).sparks : updated;
    });
    setEditingId(null);
  };
  // 'text', 'images', 'audio' or 'video': which sparks of the current selection are listed.
  const [view, setView] = useState('text');
  const images = view === 'images';
  const audio = view === 'audio';
  const video = view === 'video';
  const media = images || audio || video;
  const clips = audio || video;
  const activeSort = activeCategory?.startsWith(SORT) ? sorts?.sorts.find((s) => s.id === activeCategory.slice(SORT.length)) : null;
  const activeSearch = activeCategory?.startsWith(SEARCH) ? searches?.searches.find((s) => s.id === activeCategory.slice(SEARCH.length)) : null;
  // The sort/search being made ('new') or edited (its id).
  const [sortForm, setSortForm] = useState(null);
  const [searchForm, setSearchForm] = useState(null);
  // Picking anything else in the list closes the forms.
  useEffect(() => {
    setSortForm(null);
    setSearchForm(null);
  }, [activeCategory]);
  const openSort = (sort) => {
    setActiveCategory(`${SORT}${sort.id}`);
    setView(VIEW_OF[sort.kinds[0]] || 'text');
    setSortForm(null);
  };
  const openSearch = (search) => {
    setActiveCategory(`${SEARCH}${search.id}`);
    setView(VIEW_OF[search.kinds[0]] || 'text');
    setSearchForm(null);
  };
  // The image spark open in the full-size viewer: { id, at }.
  const [viewing, setViewing] = useState(null);
  const viewImage = useCallback((id, at) => setViewing({ id, at }), []);
  const viewingSpark = viewing && sparks.find((s) => s.id === viewing.id);
  // Result of the Spelling button: [{ id, issues }], or null when closed.
  const [spelling, setSpelling] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [query, setQuery] = useState('');
  // The Tags panel asked for a tag: show every spark carrying it, so drop
  // the other filters and make sure the view (Text / Images) has matches.
  // The request is handed back once applied, so a later remount of this
  // page does not apply it again.
  useEffect(() => {
    if (!tagRequest || !loaded) return;
    // The Search panel asks the same way with `query` instead of `tag`, or
    // with `id` for a spark that has no text to filter by (a bare picture):
    // that one opens its category.
    const asked = (tagRequest.query || '').toLowerCase();
    const tagged = sparksRef.current.filter((s) => (tagRequest.id ? s.id === tagRequest.id : tagRequest.tag ? hasSparkTag(s, tagRequest.tag) : (s.text || '').toLowerCase().includes(asked)));
    setTagFilter(tagRequest.tag || '');
    setActiveCategory((tagRequest.id && tagged[0]?.category) || ALL);
    setQuery(tagRequest.query || '');
    // Only leave the current view when it has no spark with the tag.
    const has = { text: tagged.some(isTextSpark), images: tagged.some(isImageSpark), audio: tagged.some(isAudioSpark), video: tagged.some(isVideoSpark) };
    setView((v) => (has[v] ? v : ['text', 'images', 'audio', 'video'].find((k) => has[k]) || v));
    onTagRequestHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tagRequest, loaded]);
  const [shown, setShown] = useState(PAGE_SIZE);
  const inboxCount = useMemo(() => sparks.filter((s) => s.untriaged).length, [sparks]);
  useEffect(() => {
    setSelected(new Set());
    setShown(PAGE_SIZE);
  }, [activeCategory, focusFileId, activeTag, query, view]);
  // Result of a "Similar" search: scores for the list as it was when the
  // search ran. Dropped as soon as the list or the phrase changes.
  const [similar, setSimilar] = useState(null);
  useEffect(() => setSimilar(null), [activeCategory, focusFileId, activeTag, query, view]);
  useEffect(() => setSpelling(null), [activeCategory, focusFileId, view]);

  // The list before the text filter: what a Similar search runs against.
  const visibleAllRef = useRef([]);
  // The current selection (category, inbox, all, or a file's sparks),
  // text and image sparks together.
  const scoped = useMemo(() => {
    let list = sparks;
    if (focusFileId) {
      list = list.filter((s) => (s.linkedFileIds || []).includes(focusFileId));
    } else if (activeCategory === INBOX) {
      list = list.filter((s) => s.untriaged);
    } else if (activeCategory === ALL) {
      // every spark
    } else if (activeCategory?.startsWith(SORT)) {
      list = activeSort ? activeSort.kinds.flatMap((k) => sortMembers(activeSort, list, k)) : [];
    } else if (activeCategory?.startsWith(SEARCH)) {
      list = activeSearch ? activeSearch.kinds.flatMap((k) => searchMembers(activeSearch, list, k)) : [];
    } else if (activeCategory) {
      list = list.filter((s) => s.category === activeCategory || s.category.startsWith(`${activeCategory}/`));
    } else {
      return [];
    }
    return list;
  }, [sparks, activeCategory, focusFileId, activeSort, activeSearch]);
  // Where each listed spark stands in the open sort.
  const positions = useMemo(() => {
    const kind = media ? view.replace(/s$/, '') : 'text';
    if (activeSort) return sortPositions(activeSort, kind);
    if (activeSearch) return searchPositions(activeSearch, kind);
    return null;
  }, [activeSort, activeSearch, media, view]);
  const nearOf = (id) => {
    if (!positions) return undefined;
    if (activeSearch) {
      const score = positions.get(id)?.score;
      return score === undefined ? undefined : `${Math.round(score * 100)}% match`;
    }
    return likenessLabel(positions.get(id));
  };
  const imageCount = useMemo(() => scoped.filter(isImageSpark).length, [scoped]);
  const audioCount = useMemo(() => scoped.filter(isAudioSpark).length, [scoped]);
  const videoCount = useMemo(() => scoped.filter(isVideoSpark).length, [scoped]);
  const visible = useMemo(() => {
    let list = scoped.filter(video ? isVideoSpark : audio ? isAudioSpark : images ? isImageSpark : isTextSpark);
    if (activeTag) list = list.filter((s) => hasSparkTag(s, activeTag));
    visibleAllRef.current = list;
    if (similar) {
      // Best matches first; the typed phrase is the search, not a text filter.
      return list.filter((s) => similar.has(s.id)).sort((a, b) => similar.get(b.id) - similar.get(a.id));
    }
    const q = query.trim().toLowerCase();
    if (q) list = list.filter((s) => s.text.toLowerCase().includes(q) || s.category.toLowerCase().includes(q) || (s.tags || []).some((t) => t.toLowerCase().includes(q)));
    // Newest on top (stable, so sparks imported together keep their document
    // order). In a sort: its order, those not placed yet first.
    const place = (s) => positions.get(s.id)?.at ?? -1;
    return [...list].sort(positions ? (a, b) => place(a) - place(b) : (a, b) => b.createdAt - a.createdAt);
  }, [scoped, images, audio, video, page, activeTag, query, similar, positions]);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  // Ticking with Shift held selects everything between this and the last tick.
  // Id (not row number) of the last ticked spark, so the range anchor
  // survives filtering and deletes.
  const lastTicked = useRef(null);
  const toggleSelected = useCallback((id, index, range) => {
    const from = lastTicked.current ? visibleRef.current.findIndex((s) => s.id === lastTicked.current) : -1;
    lastTicked.current = id;
    setSelected((prev) => {
      const next = new Set(prev);
      if (range && from >= 0 && from !== index) {
        visibleRef.current.slice(Math.min(from, index), Math.max(from, index) + 1).forEach((s) => next.add(s.id));
      } else if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const fileNames = useMemo(() => new Map(filesMeta.map((f) => [f.id, f.name.replace(/\.md$/i, '')])), [filesMeta]);
  // Mount the next page of rows when the end of the list scrolls into view.
  const moreRef = useRef(null);
  const hasMore = visible.length > shown;
  useEffect(() => {
    const el = moreRef.current;
    if (!el || !hasMore) return undefined;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setShown((n) => n + PAGE_SIZE), { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, shown]);
  // A category's own name is noise on its own rows; show it where it varies.
  const showCategory = !!focusFileId || !!activeSort || !!activeSearch || activeCategory === INBOX || activeCategory === ALL;
  const selectedIds = useMemo(() => new Set(visible.filter((s) => selected.has(s.id)).map((s) => s.id)), [visible, selected]);
  // Similarity actions work on the ticked sparks, or the whole list if none.
  const selectedRef = useRef(selectedIds);
  selectedRef.current = selectedIds;
  const sortTargets = useMemo(() => (selectedIds.size > 0 ? visible.filter((s) => selectedIds.has(s.id)) : visible), [visible, selectedIds]);
  const job = similarity?.job;
  const runSimilar = async () => {
    const phrase = query.trim();
    if (!phrase) return;
    const scores = await similarity.findSimilar(phrase, visibleAllRef.current.map((s) => s.id));
    if (scores) setSimilar(scores);
  };
  // Category tools (page only): rename in place, reorder, drag and drop.
  const canEditCategories = !!(page && triage && renameCategory);
  const [renaming, setRenaming] = useState(null); // { path, value }
  const [dropPath, setDropPath] = useState(null);
  const commitRename = async () => {
    const { path, value } = renaming;
    const to = cleanCategoryPath(value);
    setRenaming(null);
    if (busy || !to || to === path) return;
    if (to.startsWith(`${path}/`)) {
      window.alert('A category cannot be moved inside itself.');
      return;
    }
    if (categoryTree.some((c) => c.path === to) && !window.confirm(`"${to}" already exists. Merge "${path}" into it?`)) return;
    await renameCategory(path, to);
    setActiveCategory(to);
  };
  const shiftCategory = (path, step) => {
    const order = shiftCategoryOrder(categoryTree, path, step);
    if (order) saveCategoryOrder(order).catch(() => {});
  };
  const deleteCategory = async (path, count) => {
    if (!window.confirm(`Delete the category "${path}" and all ${count} spark${count === 1 ? '' : 's'} in it and its subcategories?`)) return;
    await saveSparks((current) => current.filter((s) => s.category !== path && !s.category.startsWith(`${path}/`)));
    setSelected(new Set());
    if (activeCategory === path || activeCategory?.startsWith(`${path}/`)) setActiveCategory(null);
  };
  const startSparkDrag = useCallback((e, id) => {
    const ids = selectedRef.current.has(id) ? Array.from(selectedRef.current) : [id];
    e.dataTransfer.setData(DRAG_SPARKS, JSON.stringify(ids));
    e.dataTransfer.effectAllowed = 'move';
  }, []);
  const dropOnCategory = async (e, target) => {
    e.preventDefault();
    setDropPath(null);
    // Another save (e.g. a capture) is running: a write now could undo it.
    if (busy) return;
    const from = e.dataTransfer.getData(DRAG_CATEGORY);
    if (from) {
      const to = `${target}/${from.slice(from.lastIndexOf('/') + 1)}`;
      if (to === from || target === from || target.startsWith(`${from}/`)) return;
      if (categoryTree.some((c) => c.path === to) && !window.confirm(`"${to}" already exists. Merge "${from}" into it?`)) return;
      await renameCategory(from, to);
      if (activeCategory === from) setActiveCategory(to);
      return;
    }
    const raw = e.dataTransfer.getData(DRAG_SPARKS);
    if (!raw) return;
    const ids = new Set(JSON.parse(raw));
    await saveSparks((current) => current.map((s) => (ids.has(s.id) && s.category !== target ? { ...s, category: target } : s)));
    setSelected(new Set());
  };
  const dedupe = async () => {
    const next = media ? await similarity.findMediaCopies(sortTargets.map((s) => s.id)) : dedupeSparks(sparks, sortTargets.map((s) => s.id));
    if (!next) return;
    if (!next.removed) {
      window.alert('No duplicates found.');
      return;
    }
    if (!window.confirm(`Remove ${next.removed} duplicate spark${next.removed === 1 ? '' : 's'}? The first of each stays.`)) return;
    await saveSparks((current) => (media ? mergeSparkCopies(current, next.pairs || []) : dedupeSparks(current, sortTargets.map((s) => s.id))).sparks);
    setSelected(new Set());
  };
  const checkSpelling = async () => {
    const targets = sortTargets.filter((s) => s.text);
    setSpelling(null);
    const found = await similarity.checkSpelling(targets.map((s) => s.text), dictionary);
    // One result per text, in order (sparks never have blank text here).
    if (found) setSpelling(found.map((r, i) => ({ id: targets[i].id, issues: r.issues })).filter((r) => r.issues.length));
  };
  // Pictures an older Word import left in General's "Spark images" folder
  // that no image spark shows yet.
  const looseImages = useMemo(() => {
    if (!page || !triage?.looseImages?.length) return [];
    const used = new Set(sparks.flatMap((s) => s.imageFileIds || []));
    return triage.looseImages.filter((img) => !used.has(img.id));
  }, [page, triage, sparks]);
  const adoptLooseImages = async () => {
    if (!window.confirm(`Make ${looseImages.length} image spark${looseImages.length === 1 ? '' : 's'} from the pictures in "Spark images"? One per picture, in the category its folder is named after. The files stay where they are.`)) return;
    const now = Date.now();
    await saveSparks((current) => [...current, ...looseImages.map((img) => ({ id: makeSparkId(), createdAt: now, category: img.category, linkedFileIds: [], imageFileIds: [img.id], untriaged: true, text: '' }))]);
    setView('images');
  };

  return (
    <div className={page ? 'side-panel sparks-page' : 'side-panel'}>
      <div className="side-panel-header">
        <span className="side-panel-title">Sparks</span>
        <span className="side-panel-count">{sparks.length}</span>
        {page && triage && (
          <button className="ws-btn" title="Import a Word document as sparks" disabled={!loaded} onClick={() => setImportOpen((v) => !v)}>
            <IconUpload size={13} /> Import
          </button>
        )}
        <button className={page ? 'ws-btn' : 'icon-btn'} title="New spark" onClick={() => setCaptureOpen((v) => !v)}>
          <IconPlus size={13} />{page && ' New spark'}
        </button>
      </div>
      {captureOpen && (
        <div className="spark-capture-panel">
          <SparkCaptureForm
            sparks={sparks}
            filesMeta={filesMeta}
            getBody={getBody}
            busy={!loaded}
            autoFocus={autoOpenCapture}
            canAttachImages={!isProxy(token) && !!uploadSparkImages}
            suggestSimilar={similarity?.suggestSimilar}
            onSubmit={async (payload) => {
              setCaptureError('');
              try {
                return await addSparkCapture(payload);
              } catch (err) {
                // The draft stays in the form; say why it was not saved.
                setCaptureError(err.message || 'The spark could not be saved.');
                throw err;
              }
            }}
          />
          {captureError && <div className="small" role="alert" style={{ color: 'var(--danger)' }}>{captureError}</div>}
        </div>
      )}
      {importOpen && (
        <Suspense fallback={null}>
          <SparkImportPanel sparks={sparks} saveSparks={saveSparks} triage={triage} uploadImages={isProxy(token) ? null : uploadSparkImages} onDone={() => setImportOpen(false)} onJob={setImportJob} />
        </Suspense>
      )}
      {page && job && (
        <div className="spark-job" role="status">
          <span className="spark-job-label">
            {job.label}
            {job.total > 0 && ` ${job.done} / ${job.total}`}
          </span>
          <progress className="spark-job-bar" {...(job.total > 0 ? { value: job.done, max: job.total } : {})} />
          <button className="icon-btn" title="Cancel" onClick={similarity.cancel}>
            <IconX size={12} />
          </button>
        </div>
      )}
      {page && similarity?.error && !job && <div className="spark-job spark-job-error">{similarity.error}</div>}
      {page && importJob && (
        <div className={`spark-job ${importJob.error ? 'spark-job-error' : ''}`} role="status">
          <span className="spark-job-label">{importJob.label}{importJob.error ? ` — ${importJob.error}` : ''}</span>
          {!importJob.finished && <progress className="spark-job-bar" />}
          {importJob.finished && (
            <button className="icon-btn" title="Close" onClick={() => setImportJob(null)}>
              <IconX size={12} />
            </button>
          )}
        </div>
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
            {categoryTree.length > 0 && (
              <label className="spark-category-search">
                <IconSearch size={12} />
                <input type="search" placeholder="Search categories…" aria-label="Search categories" value={categoryQuery} onChange={(e) => setCategoryQuery(e.target.value)} />
              </label>
            )}
            {page && sparks.length > 0 && (
              <div className="spark-cat">
                <button className={`spark-category-select ${activeCategory === ALL ? 'active' : ''}`} onClick={() => setActiveCategory(activeCategory === ALL ? null : ALL)}>
                  <IconZap size={12} className="spark-cat-icon" />
                  <span className="spark-cat-name">All sparks</span>
                  <span className="spark-cat-count">{sparks.length}</span>
                </button>
              </div>
            )}
            {page && inboxCount > 0 && (
              <div className="spark-cat">
                <button className={`spark-category-select ${activeCategory === INBOX ? 'active' : ''}`} title="Sparks waiting to be triaged" onClick={() => setActiveCategory(activeCategory === INBOX ? null : INBOX)}>
                  <IconInbox size={12} className="spark-cat-icon" />
                  <span className="spark-cat-name">Inbox</span>
                  <span className="spark-cat-count">{inboxCount}</span>
                </button>
              </div>
            )}
            {page && sorts?.loaded && categoryTree.length > 0 && (
              <>
                <div className="spark-cat">
                  <button className="spark-category-select" title="Make a sort: an order by similarity that keeps itself up to date" onClick={() => { setSearchForm(null); setSortForm('new'); }}>
                    <IconPlus size={12} className="spark-cat-icon" />
                    <span className="spark-cat-name">New sort</span>
                  </button>
                </div>
                <div className="spark-cat">
                  <button className="spark-category-select" title="Make a saved search: results by meaning that keep themselves up to date" onClick={() => { setSortForm(null); setSearchForm('new'); }}>
                    <IconPlus size={12} className="spark-cat-icon" />
                    <span className="spark-cat-name">New search</span>
                  </button>
                </div>
                {sorts.sorts.map((sort) => (
                  <div className="spark-cat" key={sort.id}>
                    <button className={`spark-category-select ${activeSort?.id === sort.id ? 'active' : ''}`} onClick={() => (activeSort?.id === sort.id ? setActiveCategory(null) : openSort(sort))}>
                      <IconSliders size={12} className="spark-cat-icon" />
                      <span className="spark-cat-name">{sort.name}</span>
                      {sorts.progress?.id === sort.id && <IconLoader size={12} />}
                    </button>
                  </div>
                ))}
                {(searches?.searches || []).map((search) => (
                  <div className="spark-cat" key={search.id}>
                    <button className={`spark-category-select ${activeSearch?.id === search.id ? 'active' : ''}`} title={search.query} onClick={() => (activeSearch?.id === search.id ? setActiveCategory(null) : openSearch(search))}>
                      <IconSearch size={12} className="spark-cat-icon" />
                      <span className="spark-cat-name">{search.name}</span>
                      {searches.progress?.id === search.id && <IconLoader size={12} />}
                    </button>
                  </div>
                ))}
              </>
            )}
            {categoryQuery.trim() && filteredCategoryTree.length === 0 && <p className="muted small empty-hint">No categories match.</p>}
            {filteredCategoryTree.map(({ path, name, depth, count }) =>
              renaming?.path === path ? (
                <div key={path} className="spark-cat">
                  <input
                    className="spark-cat-rename"
                    autoFocus
                    aria-label="Category name (use / to nest)"
                    title="Use / to nest it under another category"
                    value={renaming.value}
                    onChange={(e) => setRenaming({ path, value: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitRename();
                      else if (e.key === 'Escape') setRenaming(null);
                    }}
                    onBlur={() => setRenaming(null)}
                  />
                </div>
              ) : (
                <div
                  key={path}
                  className={`spark-cat ${dropPath === path ? 'drop' : ''}`}
                  draggable={canEditCategories}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(DRAG_CATEGORY, path);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragOver={
                    canEditCategories
                      ? (e) => {
                          e.preventDefault();
                          if (dropPath !== path) setDropPath(path);
                        }
                      : undefined
                  }
                  onDragLeave={() => dropPath === path && setDropPath(null)}
                  onDrop={canEditCategories ? (e) => dropOnCategory(e, path) : undefined}
                >
                  <button
                    className={`spark-category-select ${activeCategory === path ? 'active' : ''}`}
                    style={{ paddingLeft: 8 + depth * 12 }}
                    title={path}
                    onClick={() => setActiveCategory(activeCategory === path ? null : path)}
                    onDoubleClick={canEditCategories ? () => setRenaming({ path, value: path }) : undefined}
                  >
                    <span className="spark-cat-name">{name}</span>
                    <span className="spark-cat-count">{count}</span>
                  </button>
                  {canEditCategories && activeCategory === path && (
                    <span className="spark-cat-tools">
                      <button className="icon-btn" title="Move up" disabled={busy} onClick={() => shiftCategory(path, -1)}>
                        <IconChevronDown size={12} className="spark-cat-up" />
                      </button>
                      <button className="icon-btn" title="Move down" disabled={busy} onClick={() => shiftCategory(path, 1)}>
                        <IconChevronDown size={12} />
                      </button>
                      <button className="icon-btn" title="Rename (use / to nest it under another category)" disabled={busy} onClick={() => setRenaming({ path, value: path })}>
                        <IconEdit size={12} />
                      </button>
                      <button className="icon-btn" title="Delete this category and its sparks" disabled={busy} onClick={() => deleteCategory(path, count)}>
                        <IconTrash size={12} />
                      </button>
                    </span>
                  )}
                </div>
              )
            )}
          </div>
        )}
        {sortForm && (
          <div className="spark-list">
            <Suspense fallback={null}>
              <SparkSortForm
                key={sortForm}
                sort={sorts.sorts.find((s) => s.id === sortForm)}
                categoryTree={categoryTree}
                onCancel={() => setSortForm(null)}
                onSave={async (sort) => {
                  await sorts.saveSort(sort);
                  openSort(sort);
                }}
              />
            </Suspense>
          </div>
        )}
        {searchForm && (
          <div className="spark-list">
            <Suspense fallback={null}>
              <SparkSearchForm
                key={searchForm}
                search={searches?.searches.find((s) => s.id === searchForm)}
                categoryTree={categoryTree}
                onCancel={() => setSearchForm(null)}
                onSave={async (search) => {
                  await searches.saveSearch(search);
                  openSearch(search);
                }}
              />
            </Suspense>
          </div>
        )}
        {!sortForm && !searchForm && (activeCategory || focusFileId) && (
          <div className="spark-list">
            {activeSort && (
              <div className="spark-job" role="status">
                <span className="spark-job-label">
                  {activeSort.name}
                  {sorts.progress?.id === activeSort.id && ` · ${sorts.progress.label}${sorts.progress.total > 0 ? ` ${sorts.progress.done} / ${sorts.progress.total}` : ''}`}
                </span>
                {sorts.error && <span className="spark-job-error">{sorts.error}</span>}
                <button className="icon-btn spark-sort-edit" title="Edit this sort" onClick={() => { setSearchForm(null); setSortForm(activeSort.id); }}>
                  <IconEdit size={12} />
                </button>
                <button
                  className="icon-btn"
                  title="Delete this sort (its sparks stay)"
                  onClick={() => window.confirm(`Delete the sort "${activeSort.name}"? Its sparks stay.`) && sorts.deleteSort(activeSort.id).then(() => setActiveCategory(null)).catch((err) => window.alert(err.message))}
                >
                  <IconTrash size={12} />
                </button>
              </div>
            )}
            {activeSearch && (
              <div className="spark-job" role="status">
                <span className="spark-job-label">
                  {activeSearch.name}: {activeSearch.query}
                  {searches.progress?.id === activeSearch.id && ` · ${searches.progress.label}${searches.progress.total > 0 ? ` ${searches.progress.done} / ${searches.progress.total}` : ''}`}
                </span>
                {searches.error && <span className="spark-job-error">{searches.error}</span>}
                <button className="icon-btn spark-sort-edit" title="Edit this search" onClick={() => { setSortForm(null); setSearchForm(activeSearch.id); }}>
                  <IconEdit size={12} />
                </button>
                <button
                  className="icon-btn"
                  title="Delete this search (its sparks stay)"
                  onClick={() => window.confirm(`Delete the search "${activeSearch.name}"? Its sparks stay.`) && searches.deleteSearch(activeSearch.id).then(() => setActiveCategory(null)).catch((err) => window.alert(err.message))}
                >
                  <IconTrash size={12} />
                </button>
              </div>
            )}
            <div className="spark-view-switch" role="tablist" aria-label="Kind of spark">
              <button role="tab" aria-selected={view === 'text'} className={view === 'text' ? 'active' : ''} onClick={() => setView('text')}>
                Text <span className="spark-cat-count">{scoped.length - imageCount - audioCount - videoCount}</span>
              </button>
              <button role="tab" aria-selected={images} className={images ? 'active' : ''} onClick={() => setView('images')}>
                <IconImage size={12} /> Images <span className="spark-cat-count">{imageCount}</span>
              </button>
              <button role="tab" aria-selected={audio} className={audio ? 'active' : ''} onClick={() => setView('audio')}>
                <IconAudio size={12} /> Audio <span className="spark-cat-count">{audioCount}</span>
              </button>
              <button role="tab" aria-selected={video} className={video ? 'active' : ''} onClick={() => setView('video')}>
                <IconVideo size={12} /> Video <span className="spark-cat-count">{videoCount}</span>
              </button>
              {images && looseImages.length > 0 && (
                <button className="spark-view-adopt" disabled={busy} title='Pictures from an earlier Word import, kept in the "Spark images" folder' onClick={adoptLooseImages}>
                  Bring in {looseImages.length} imported picture{looseImages.length === 1 ? '' : 's'}
                </button>
              )}
            </div>
            {page && triage && (
              <div className="spark-list-tools">
                <label className="spark-select-all" title="Select all shown">
                  <input
                    type="checkbox"
                    checked={visible.length > 0 && selectedIds.size === visible.length}
                    onChange={(e) => setSelected(e.target.checked ? new Set(visible.map((s) => s.id)) : new Set())}
                  />
                </label>
                {knownTags.length > 0 && (
                  <select className={`spark-tag-filter ${activeTag ? 'active' : ''}`} aria-label="Filter by tag" title="Show only sparks with this tag" value={activeTag} onChange={(e) => setTagFilter(e.target.value)}>
                    <option value="">Any tag</option>
                    {knownTags.map((k) => (
                      <option key={k.tag} value={k.tag}>{k.tag} ({k.count})</option>
                    ))}
                  </select>
                )}
                <input
                  className="spark-filter-input"
                  type="search"
                  placeholder={video ? 'Filter, or find videos of…' : audio ? 'Filter, or find clips that sound like…' : images ? 'Filter, or find pictures of…' : 'Filter, or find similar…'}
                  aria-label="Filter sparks"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && similarity && !job && runSimilar()}
                />
                <span className="spark-list-count">{visible.length}</span>
                {similarity && (
                  <>
                    <button className={`spark-kind-filter ${similar ? 'active' : ''}`} title={video ? 'Rank this list by how well each video fits the typed words (Enter)' : audio ? 'Rank this list by how well each clip\'s sound fits the typed words (Enter)' : images ? 'Rank this list by how well each picture fits the typed words (Enter)' : 'Rank this list by how similar each spark is to the typed phrase (Enter)'} disabled={!!job || !query.trim()} onClick={() => (similar ? setSimilar(null) : runSimilar())}>
                      <IconSearch size={12} /> Similar
                    </button>
                    {!media && (
                      <button className={`spark-kind-filter ${lookupOpen ? 'active' : ''}`} title="Look up several phrases at once: the closest sparks in this list for each" onClick={() => setLookupOpen((v) => !v)}>
                        <IconSearch size={12} /> Lookup
                      </button>
                    )}
                  </>
                )}
                {(!media || similarity) && <button
                  className="spark-kind-filter"
                  title={`Remove duplicates among ${selectedIds.size > 1 ? 'the ticked sparks' : 'this list'} (${video ? 'videos with matching visuals' : audio ? 'the same clip added more than once' : images ? 'the same picture, also when resized or saved again' : 'same text, ignoring capitals and punctuation'})`}
                  disabled={!!job || busy || sortTargets.length < 2}
                  onClick={dedupe}
                >
                  <IconEraser size={12} /> Dedupe
                </button>}
                {similarity && !media && (
                  <button
                    className={`spark-kind-filter ${spelling ? 'active' : ''}`}
                    title={`Check the spelling of ${selectedIds.size > 0 ? 'the ticked sparks' : 'this list'}`}
                    disabled={!!job || sortTargets.length < 1}
                    onClick={() => (spelling ? setSpelling(null) : checkSpelling())}
                  >
                    <IconCheck size={12} /> Spelling
                  </button>
                )}
              </div>
            )}
            {page && triage && selectedIds.size > 0 && (
              <Suspense fallback={null}>
                <SparkSelectionBar sparks={sparks} selectedIds={selectedIds} onClear={() => setSelected(new Set())} saveSparks={saveSparks} busy={busy} triage={triage} />
              </Suspense>
            )}
            {page && similarity && !media && lookupOpen && (
              <Suspense fallback={null}>
                <SparkLookupPanel sparks={sparks} scopeIds={() => visible.map((s) => s.id)} similarity={similarity} showCategory={showCategory} />
              </Suspense>
            )}
            {page && !media && spelling && (
              <Suspense fallback={null}>
                <SparkSpellPanel sparks={sparks} results={spelling} busy={busy} saveSparks={saveSparks} onClose={() => setSpelling(null)} />
              </Suspense>
            )}
            {visible.length === 0 && <p className="muted small empty-hint">{video ? 'No video sparks here. Add one with New spark, then Video, Record camera or Record screen.' : audio ? 'No audio sparks here. Add one with New spark, then Record or Audio.' : images ? 'No image sparks here. Add one with New spark, then Images.' : 'No sparks here.'}</p>}
            {images && visible.length > 0 && (
              <div className="spark-image-grid">
                {visible.slice(0, shown).map((s, i) =>
                  editingId === s.id ? (
                    <div className="spark-image-edit" key={s.id}>
                      <SparkEditRow spark={s} sparks={sparks} token={token} filesMeta={filesMeta} getBody={getBody} busy={busy} canAddImages={!isProxy(token) && !!uploadSparkImages} onSave={(changes, files, added, field, split) => saveEdit(s.id, changes, files, added, field, split)} onCancel={() => setEditingId(null)} />
                    </div>
                  ) : (
                    <SparkImageCard
                      key={s.id}
                      spark={s}
                      index={i}
                      token={token}
                      selectable={!!(page && triage)}
                      selected={selectedIds.has(s.id)}
                      showCategory={showCategory || s.category !== activeCategory}
                      fileNames={fileNames}
                      busy={busy}
                      knownTags={knownTags}
                      onToggle={toggleSelected}
                      onOpenNote={onOpenNote}
                      onDelete={deleteSpark}
                      onDragStart={startSparkDrag}
                      onAddTags={addTags}
                      onRemoveTag={removeTag}
                      onPickTag={page && triage ? setTagFilter : undefined}
                      onEdit={saveSparks ? setEditingId : undefined}
                      onView={viewImage}
                      near={nearOf(s.id)}
                    />
                  )
                )}
              </div>
            )}
            {clips &&
              visible.slice(0, shown).map((s, i) =>
                editingId === s.id ? (
                  <SparkEditRow key={s.id} spark={s} sparks={sparks} token={token} filesMeta={filesMeta} getBody={getBody} busy={busy} canAddImages={!isProxy(token) && !!uploadSparkImages} onSave={(changes, files, added, field, split) => saveEdit(s.id, changes, files, added, field, split)} onCancel={() => setEditingId(null)} />
                ) : (
                  <SparkAudioCard
                    kind={video ? 'video' : 'audio'}
                    near={nearOf(s.id)}
                    key={s.id}
                    spark={s}
                    index={i}
                    token={token}
                    selectable={!!(page && triage)}
                    selected={selectedIds.has(s.id)}
                    showCategory={showCategory || s.category !== activeCategory}
                    fileNames={fileNames}
                    busy={busy}
                    knownTags={knownTags}
                    onToggle={toggleSelected}
                    onOpenNote={onOpenNote}
                    onDelete={deleteSpark}
                    onDragStart={startSparkDrag}
                    onAddTags={addTags}
                    onRemoveTag={removeTag}
                    onPickTag={page && triage ? setTagFilter : undefined}
                    onEdit={saveSparks ? setEditingId : undefined}
                  />
                )
              )}
            {!media && visible.slice(0, shown).map((s, i) => (
              <React.Fragment key={s.id}>
              {editingId === s.id ? (
                <SparkEditRow spark={s} sparks={sparks} filesMeta={filesMeta} getBody={getBody} busy={busy} onSave={(changes) => saveEdit(s.id, changes)} onCancel={() => setEditingId(null)} />
              ) : (
              <SparkRow
                spark={s}
                index={i}
                selectable={!!(page && triage)}
                selected={selectedIds.has(s.id)}
                showCategory={showCategory || s.category !== activeCategory}
                fileNames={fileNames}
                busy={busy}
                onToggle={toggleSelected}
                onOpenNote={onOpenNote}
                score={similar ? similar.get(s.id) : activeSearch ? positions?.get(s.id)?.score : undefined}
                near={activeSearch ? undefined : nearOf(s.id)}
                onDelete={deleteSpark}
                onDragStart={startSparkDrag}
                knownTags={knownTags}
                onAddTags={addTags}
                onRemoveTag={removeTag}
                onPickTag={page && triage ? setTagFilter : undefined}
                onEdit={saveSparks ? setEditingId : undefined}
              />
              )}
              </React.Fragment>
            ))}
            {hasMore && (
              <button ref={moreRef} className="spark-more" onClick={() => setShown((n) => n + PAGE_SIZE)}>
                Show more ({visible.length - shown} left)
              </button>
            )}
          </div>
        )}
        {page && !sortForm && !searchForm && !activeCategory && !focusFileId && categoryTree.length > 0 && (
          <p className="muted small empty-hint spark-list">Pick a category to see its sparks.</p>
        )}
      </div>
      {viewingSpark && <SparkLightbox token={token} ids={viewingSpark.imageFileIds} start={Math.min(viewing.at, viewingSpark.imageFileIds.length - 1)} caption={viewingSpark.text} onClose={() => setViewing(null)} />}
      <AndroidApkLink />
    </div>
  );
});

export { SparksPanel };
