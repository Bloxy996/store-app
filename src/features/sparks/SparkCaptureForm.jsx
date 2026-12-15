import { useEffect, useMemo, useRef, useState } from 'react';

import { IconCheck, IconImage, IconLink2, IconLoader, IconX } from '../../components/icons.jsx';
import { allSparkCategoryPaths, allSparkTags, cleanSparkTags } from '../../lib/sparkStore.js';
import { searchNotesForLink } from '../../lib/search.js';
import { useClickOutside } from '../../hooks/useClickOutside.js';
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
// linkedFileIds, screenshotFile })`, `busy` (disables the Add button).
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

// `checkSpelling(lines)` (optional) -> [{ phrase, issues: [{ word, suggestion }] }]
// or null; it runs in the background (hooks/useSparkSimilarity.js).
// `suggestSimilar(text)` (optional) -> [{ spark, score }] or null: the
// existing sparks most like the line being typed, shown live so a duplicate
// is noticed before it is added. `initialScreenshot` attaches a picture
// handed in from outside (the Android share sheet).
const SIMILAR_MIN_CHARS = 4;
const SIMILAR_DELAY_MS = 450;

function SparkCaptureForm({ sparks, filesMeta, getBody, onSubmit, busy, autoFocus, canAttachScreenshot = true, checkSpelling, checking, suggestSimilar, initialScreenshot }) {
  const [report, setReport] = useState(null);
  const [spelling, setSpelling] = useState(null);
  const [category, setCategory] = useState('');
  const [tags, setTags] = useState([]);
  const knownTags = useMemo(() => allSparkTags(sparks), [sparks]);
  const [textLines, setTextLines] = useState('');
  const [linkedFileIds, setLinkedFileIds] = useState([]);
  const [screenshotFile, setScreenshotFile] = useState(null);
  useEffect(() => {
    if (initialScreenshot) setScreenshotFile(initialScreenshot);
  }, [initialScreenshot]);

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
  const fileInputRef = useRef(null);

  const existingPaths = useMemo(() => allSparkCategoryPaths(sparks), [sparks]);
  const canSubmit = category.trim() && (textLines.trim() || screenshotFile) && !busy;

  const reset = () => {
    setCategory('');
    setTags([]);
    setTextLines('');
    setLinkedFileIds([]);
    setScreenshotFile(null);
    setCaretLine('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSubmit = async () => {
    if (!canSubmit) return;
    const result = await onSubmit({ category, textLines, linkedFileIds, screenshotFile, tags });
    setReport(result?.report || null);
    setSpelling(null);
    reset();
  };

  const handleSpelling = async () => {
    const lines = textLines.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return;
    setSpelling(null);
    const found = await checkSpelling(lines);
    if (found) setSpelling(found.flatMap((r) => r.issues));
  };
  const applySuggestion = (issue) => {
    const escaped = issue.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    setTextLines((t) => t.replace(new RegExp(`(^|[^A-Za-z'])${escaped}(?![A-Za-z'])`), (m, lead) => lead + issue.suggestion));
    setSpelling((list) => list.filter((x) => x !== issue));
  };

  return (
    <div className="spark-capture-form">
      <CategoryField value={category} onChange={setCategory} existingPaths={existingPaths} />
      <div className="spark-capture-tags">
        <SparkTagEditor tags={tags} known={knownTags} onAdd={(more) => setTags((t) => cleanSparkTags([...t, ...more]))} onRemove={(tag) => setTags((t) => t.filter((x) => x !== tag))} />
      </div>
      {screenshotFile ? (
        <div className="spark-screenshot-preview">
          <IconImage size={13} />
          <span className="spark-screenshot-name">{screenshotFile.name}</span>
          <button onClick={() => setScreenshotFile(null)} aria-label="Remove screenshot">
            <IconX size={12} />
          </button>
        </div>
      ) : null}
      <textarea
        className="spark-textarea"
        rows={screenshotFile ? 2 : 4}
        autoFocus={autoFocus}
        placeholder={
          screenshotFile
            ? 'Caption for this screenshot (optional)…'
            : 'Type a spark. One per line — each line becomes its own spark in this category.'
        }
        value={textLines}
        onChange={(e) => {
          setTextLines(e.target.value);
          trackCaret(e.target);
        }}
        onSelect={(e) => trackCaret(e.target)}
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
      <div className="spark-capture-actions">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="spark-file-input-hidden"
          onChange={(e) => setScreenshotFile(e.target.files?.[0] || null)}
        />
        <button className="btn-secondary" onClick={() => fileInputRef.current?.click()} disabled={!canAttachScreenshot} title={canAttachScreenshot ? undefined : 'Screenshots require direct Google sign-in'}>
          <IconImage size={14} /> Screenshot
        </button>
        {checkSpelling && (
          <button className="btn-secondary" onClick={handleSpelling} disabled={checking || !textLines.trim()} title="Check the spelling of what you typed">
            <IconCheck size={14} /> Spelling
          </button>
        )}
        <button className="btn-primary spark-add-btn" onClick={handleSubmit} disabled={!canSubmit}>
          {busy ? <IconLoader size={14} /> : null} Add
        </button>
      </div>
      {spelling && (
        <div className="spark-report" role="status" tabIndex={0}>
          {spelling.length === 0 && <div className="spark-report-head">No spelling issues found.</div>}
          {spelling.length > 0 && (
            <div className="spark-spell-chips">
              {spelling.map((issue, i) => (
                <button key={i} className="spark-chip" disabled={!issue.suggestion} title={issue.suggestion ? 'Replace with the suggestion' : 'No suggestion'} onClick={() => applySuggestion(issue)}>
                  {issue.word} → {issue.suggestion || '?'}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <CaptureReport report={report} />
    </div>
  );
}

export { CategoryField, SparkCaptureForm, CaptureReport };
