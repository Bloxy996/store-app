import { useEffect, useMemo, useRef, useState } from 'react';

import { IconLink2, IconLoader, IconX } from '../../components/icons.jsx';
import { allSparkCategoryPaths, allSparkTags, cleanSparkTags } from '../../lib/sparkStore.js';
import { searchNotesForLink } from '../../lib/search.js';
import { useClickOutside } from '../../hooks/useClickOutside.js';
import { SparkAudioPicker } from './SparkAudio.jsx';
import { SparkImagePicker, imagesFromPaste } from './SparkImages.jsx';
import { SparkTagEditor } from './SparkTags.jsx';

// ---------------------------------------------------------------------------
// Category input: a plain text field + an inline suggestion list filtered
// from every existing spark category path — same "inline panel, closed via
// useClickOutside" convention as every other floating list in this app
// (3.5), not a portal.
// ---------------------------------------------------------------------------
function CategoryField({ value, onChange, existingPaths }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  useClickOutside(wrapRef, () => setOpen(false));

  const suggestions = useMemo(() => {
    const q = value.trim().toLowerCase();
    if (!q) return existingPaths.slice(0, 8);
    return existingPaths.filter((p) => p.toLowerCase().includes(q)).slice(0, 8);
  }, [value, existingPaths]);

  return (
    <div className="spark-field-wrap" ref={wrapRef}>
      <input
        className="spark-input"
        placeholder="Category (e.g. vehicles/boat/small)"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setOpen(true)}
      />
      {open && suggestions.length > 0 && (
        <div className="spark-suggest-panel">
          {suggestions.map((p) => (
            <button
              key={p}
              className="menu-item"
              onMouseDown={(e) => {
                e.preventDefault();
                onChange(p);
                setOpen(false);
              }}
            >
              {p}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Note/file linker: a search box over title + frontmatter + content
// (searchNotesForLink), with picked notes shown as removable chips above.
// ---------------------------------------------------------------------------
function NoteLinker({ filesMeta, getBody, linkedIds, onChange }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  useClickOutside(wrapRef, () => setOpen(false));

  const results = useMemo(() => searchNotesForLink(query, filesMeta, getBody), [query, filesMeta, getBody]);
  const linkedFiles = linkedIds.map((id) => filesMeta.find((f) => f.id === id)).filter(Boolean);

  return (
    <div className="spark-field-wrap" ref={wrapRef}>
      {linkedFiles.length > 0 && (
        <div className="spark-linked-chips">
          {linkedFiles.map((f) => (
            <span className="spark-chip" key={f.id}>
              <IconLink2 size={11} />
              {f.name.replace(/\.md$/i, '')}
              <button onClick={() => onChange(linkedIds.filter((id) => id !== f.id))} aria-label={`Remove link to ${f.name}`}>
                <IconX size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
      <input
        className="spark-input"
        placeholder="Link a note or file (searches title, frontmatter, content)…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onFocus={() => setOpen(true)}
      />
      {open && query.trim() && (
        <div className="spark-suggest-panel">
          {results.length === 0 && <p className="muted small empty-hint">No matches.</p>}
          {results
            .filter((f) => !linkedIds.includes(f.id))
            .map((f) => (
              <button
                key={f.id}
                className="menu-item"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange([...linkedIds, f.id]);
                  setQuery('');
                }}
              >
                {f.name.replace(/\.md$/i, '')}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

// `sparks` (existing spark list, for category autocomplete), `filesMeta` +
// `getBody` (for the note linker), `onSubmit({ category, textLines,
// linkedFileIds, imageFiles, tags })`, `busy` (before the existing sparks
// have loaded). Submissions are queued in the background: the form clears
// at once and the next one can be written while files upload.
// What happened to each captured line that was not simply added.
function CaptureReport({ report }) {
  const dupes = (report || []).filter((r) => r.action !== 'added');
  if (!dupes.length) return null;
  const added = report.length - dupes.length;
  return (
    <div className="spark-report" role="status" tabIndex={0}>
      <div className="spark-report-head">
        {added} added, {dupes.length} already {dupes.length === 1 ? 'a spark' : 'sparks'}
      </div>
      {dupes.map((r, i) => (
        <div className="spark-report-row" key={i}>
          <span className="spark-report-text">{r.text}</span>
          <span className="spark-report-note">
            {r.action === 'replaced' ? `replaced "${r.matched}"` : 'skipped'}
            {r.category ? ` in ${r.category}` : ''}
          </span>
        </div>
      ))}
    </div>
  );
}

// `suggestSimilar(text)` (optional) -> [{ spark, score }] or null: the
// existing sparks most like the line being typed, shown live so a duplicate
// is noticed before it is added. `initial` ({ imageFiles, audioFiles,
// videoFiles, text }) fills in what was handed in from outside (the Android share
// sheet); pictures win over videos and videos over clips, as a spark holds one kind. With one or more
// pictures attached the capture is one image spark and the text its caption;
// with one or more audio clips (recorded or picked) it is one audio spark,
// with one or more videos one video spark.
const SIMILAR_MIN_CHARS = 4;
const SIMILAR_DELAY_MS = 450;

function SparkCaptureForm({ sparks, filesMeta, getBody, onSubmit, busy, autoFocus, canAttachImages = true, suggestSimilar, initial }) {
  const [report, setReport] = useState(null);
  const [category, setCategory] = useState('');
  const [tags, setTags] = useState([]);
  const knownTags = useMemo(() => allSparkTags(sparks), [sparks]);
  const [textLines, setTextLines] = useState('');
  const [linkedFileIds, setLinkedFileIds] = useState([]);
  const [imageFiles, setImageFiles] = useState([]);
  const [audioFiles, setAudioFiles] = useState([]);
  const [videoFiles, setVideoFiles] = useState([]);
  const [separateMedia, setSeparateMedia] = useState(false);
  useEffect(() => {
    if (!initial) return;
    if (initial.imageFiles?.length) setImageFiles(initial.imageFiles);
    else if (initial.videoFiles?.length) setVideoFiles(initial.videoFiles);
    else if (initial.audioFiles?.length) setAudioFiles(initial.audioFiles);
    if (initial.text) setTextLines((t) => (t.trim() ? `${t.trimEnd()}\n${initial.text}` : initial.text));
  }, [initial]);
  // { done, total, sent, size } while files upload, aggregated over the
  // captures running at once. Uploads run concurrently; useSparks serializes
  // only the short whole-file writes after them.
  const [progress, setProgress] = useState(null);
  const progressByCapture = useRef(new Map());
  const nextCaptureId = useRef(1);
  const [submitting, setSubmitting] = useState(0);
  const setCaptureProgress = (id, next) => {
    if (next) progressByCapture.current.set(id, next);
    else progressByCapture.current.delete(id);
    const all = Array.from(progressByCapture.current.values());
    setProgress(all.length
      ? all.reduce((sum, p) => ({ done: sum.done + p.done, total: sum.total + p.total, sent: sum.sent + p.sent, size: sum.size + p.size }), { done: 0, total: 0, sent: 0, size: 0 })
      : null);
  };
  const [failedCaptures, setFailedCaptures] = useState([]);
  const hasAudio = audioFiles.length > 0;
  const hasVideo = videoFiles.length > 0;
  // Which recorder is running: 'audio', 'video' or ''.
  const [recording, setRecording] = useState('');
  // Pictures, clips or videos: the capture is one spark and the text its caption,
  // unless the separate-media option is on.
  const hasImages = imageFiles.length > 0 || hasAudio || hasVideo;
  const mediaFileCount = imageFiles.length + audioFiles.length + videoFiles.length;

  // The line the caret is on is the spark being written.
  const [caretLine, setCaretLine] = useState('');
  const [similar, setSimilar] = useState(null);
  const [similarPending, setSimilarPending] = useState(false);
  useEffect(() => {
    if (!suggestSimilar) return undefined;
    const query = caretLine.trim();
    if (query.length < SIMILAR_MIN_CHARS) {
      setSimilar(null);
      setSimilarPending(false);
      return undefined;
    }
    let stale = false;
    setSimilarPending(true);
    const timer = setTimeout(async () => {
      const found = await suggestSimilar(query);
      if (stale) return;
      setSimilarPending(false);
      if (found) setSimilar(found);
    }, SIMILAR_DELAY_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [caretLine, suggestSimilar]);
  const trackCaret = (el) => {
    const upTo = el.value.slice(0, el.selectionStart);
    const start = upTo.lastIndexOf('\n') + 1;
    const end = el.value.indexOf('\n', el.selectionStart);
    setCaretLine(el.value.slice(start, end === -1 ? el.value.length : end));
  };

  const existingPaths = useMemo(() => allSparkCategoryPaths(sparks), [sparks]);
  const canSubmit = category.trim() && (textLines.trim() || hasImages) && !busy && !recording;

  const reset = () => {
    setCategory('');
    setTags([]);
    setTextLines('');
    setLinkedFileIds([]);
    setImageFiles([]);
    setAudioFiles([]);
    setVideoFiles([]);
    setSeparateMedia(false);
    setCaretLine('');
  };

  const handleSubmit = () => {
    if (!canSubmit) return;
    const captureId = nextCaptureId.current++;
    const payload = { category, textLines, linkedFileIds, imageFiles, audioFiles, videoFiles, tags, groupMedia: !separateMedia, onProgress: (next) => setCaptureProgress(captureId, next) };
    reset();
    setSubmitting((n) => n + 1);
    onSubmit(payload)
      .then((result) => setReport(result?.report || null))
      .catch(() => {
        // The writer may already be typing the next capture, so keep this
        // one's files/text for an explicit restore instead of overwriting it.
        setFailedCaptures((failed) => [...failed, payload]);
      })
      .finally(() => {
        setCaptureProgress(captureId, null);
        setSubmitting((n) => n - 1);
      });
  };

  const restoreFailedCapture = (failedCapture) => {
    setCategory(failedCapture.category);
    setTags(failedCapture.tags);
    setTextLines(failedCapture.textLines);
    setLinkedFileIds(failedCapture.linkedFileIds);
    setImageFiles(failedCapture.imageFiles || []);
    setAudioFiles(failedCapture.audioFiles || []);
    setVideoFiles(failedCapture.videoFiles || []);
    setSeparateMedia(!failedCapture.groupMedia);
    setFailedCaptures((failed) => failed.filter((item) => item !== failedCapture));
  };

  return (
    <div className="spark-capture-form">
      <CategoryField value={category} onChange={setCategory} existingPaths={existingPaths} />
      <div className="spark-capture-tags">
        <SparkTagEditor tags={tags} known={knownTags} onAdd={(more) => setTags((t) => cleanSparkTags([...t, ...more]))} onRemove={(tag) => setTags((t) => t.filter((x) => x !== tag))} />
      </div>
      <textarea
        className="spark-textarea"
        rows={hasImages ? 2 : 4}
        autoFocus={autoFocus}
        placeholder={
          hasImages
            ? 'Caption (optional)…'
            : 'Type a spark. One per line — each line becomes its own spark in this category.'
        }
        value={textLines}
        onChange={(e) => {
          setTextLines(e.target.value);
          trackCaret(e.target);
        }}
        onSelect={(e) => trackCaret(e.target)}
        onPaste={(e) => {
          const pasted = canAttachImages && !hasAudio && !hasVideo && !recording ? imagesFromPaste(e) : [];
          if (!pasted.length) return;
          e.preventDefault();
          setImageFiles((f) => [...f, ...pasted]);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) handleSubmit();
        }}
      />
      {suggestSimilar && (similar?.length > 0 || similarPending) && (
        <div className="spark-report spark-similar" role="status" aria-label="Similar sparks">
          <div className="spark-report-head">{similar?.length ? 'Similar sparks you already have' : 'Looking for similar sparks…'}</div>
          {(similar || []).map(({ spark, score }) => (
            <div className="spark-report-row" key={spark.id}>
              <span className="spark-report-text">{spark.text}</span>
              <span className="spark-report-note">
                {spark.category} · {Math.round(score * 100)}%
              </span>
            </div>
          ))}
        </div>
      )}
      <NoteLinker filesMeta={filesMeta} getBody={getBody} linkedIds={linkedFileIds} onChange={setLinkedFileIds} />
      {mediaFileCount > 1 && (
        <label className="spark-import-option">
          <input type="checkbox" checked={separateMedia} onChange={(e) => setSeparateMedia(e.target.checked)} />
          Save each file as its own spark
        </label>
      )}
      {progress && (
        <div className="spark-job" role="status">
          <span className="spark-job-label">{progress.done < progress.total ? `Uploaded ${progress.done} / ${progress.total} files` : 'Saving sparks…'}</span>
          <progress className="spark-job-bar" value={progress.sent} max={progress.size || 1} />
        </div>
      )}
      <div className="spark-capture-actions">
        {/* A spark holds pictures, clips or videos, one kind; a take that is running already counts as its kind. */}
        {!hasAudio && !hasVideo && !recording && <SparkImagePicker files={imageFiles} onFiles={setImageFiles} disabled={!canAttachImages} disabledWhy="Images require direct Google sign-in" />}
        {!imageFiles.length && !hasVideo && recording !== 'video' && <SparkAudioPicker files={audioFiles} onFiles={setAudioFiles} onRecording={(on) => setRecording((r) => (on ? 'audio' : r === 'audio' ? '' : r))} disabled={!canAttachImages} disabledWhy="Audio requires direct Google sign-in" />}
        {!imageFiles.length && !hasAudio && recording !== 'audio' && <SparkAudioPicker kind="video" files={videoFiles} onFiles={setVideoFiles} onRecording={(on) => setRecording((r) => (on ? 'video' : r === 'video' ? '' : r))} disabled={!canAttachImages} disabledWhy="Video requires direct Google sign-in" />}
        <button className="btn-primary spark-add-btn" onClick={handleSubmit} disabled={!canSubmit}>
          {submitting ? <IconLoader size={14} /> : null} Add
        </button>
      </div>
      {failedCaptures.map((failedCapture, i) => (
        <div className="spark-report spark-report-error" role="alert" key={i}>
          <div className="spark-report-head">That capture could not be saved.</div>
          <button className="ui-btn" onClick={() => restoreFailedCapture(failedCapture)}>Restore it in the form</button>
        </div>
      ))}
      <CaptureReport report={report} />
    </div>
  );
}

export { CategoryField, NoteLinker, SparkCaptureForm, CaptureReport };
