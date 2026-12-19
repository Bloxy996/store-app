import React, { useEffect, useMemo, useRef, useState } from 'react';

import { IconChevronDown, IconChevronRight, IconInfo, IconLoader, IconSearch, IconSliders, IconX } from '../../components/icons.jsx';
import { useClickOutside } from '../../hooks/useClickOutside.js';
import { READABLE_KINDS, fileText } from '../../lib/fileText.js';
import { buildPassages } from '../../lib/passages.js';
import { buildFindRegex, findInNotes, findMatches, replaceMatches, runVaultSearch, searchSparks } from '../../lib/search.js';
import { runSimilarityJob } from '../../lib/similarity.js';


// ---------------------------------------------------------------------------
// Search panel — Obsidian-style operators (path:, file:, tag:, line:,
// section:, [property]), grouped-by-file results with highlighted context
// snippets, collapsible per file. It searches notes, the text of databases,
// boards and timelines (lib/fileText.js), and sparks. Words finds exact
// words; Meaning ranks the same things with the meaning model Chat uses;
// Replace finds exact text in notes and rewrites it (lib/search.js).
// ---------------------------------------------------------------------------
const SEARCH_HELP = [
  { op: 'path:', desc: 'match path of the file' },
  { op: 'file:', desc: 'match file name' },
  { op: 'tag:', desc: 'search for tags' },
  { op: 'line:', desc: 'keywords on same line' },
  { op: 'section:', desc: 'keywords under same heading' },
  { op: '[property]', desc: 'match property' }
];


const RESULT_PAGE = 50;
const MEANING_RESULTS = 40;
// Downloaded databases, boards and timelines by file id, kept while the tab is open.
const docCache = new Map();

const SearchPanel = React.memo(function SearchPanel({ query, setQuery, filesMeta, linkIndex, getBody, tagsByFileId, onOpenNote, indexing, ensureIndexed, indexVersion, sparks = [], getFileContent, onOpenSpark, onRewriteNote }) {
  const [mode, setMode] = useState('words');
  // Meaning search runs when asked (Enter), not per keystroke: { query, results, progress, error }.
  const [meaning, setMeaning] = useState(null);
  const [docVersion, setDocVersion] = useState(0);
  const [docsLoading, setDocsLoading] = useState(false);
  // A Meaning search asked for while files were still being read; it starts when they are in.
  const [waiting, setWaiting] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [collapsed, setCollapsed] = useState(new Set());
  // Result groups vary in height, so they are paged rather than windowed:
  // the first RESULT_PAGE files render, and more as the list is scrolled.
  const [shown, setShown] = useState(RESULT_PAGE);
  const moreRef = useRef(null);
  const [showHelp, setShowHelp] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  const [sortDesc, setSortDesc] = useState(false);
  // Replace mode: the search box holds the text to find, taken literally unless `useRegex`.
  const [replacement, setReplacement] = useState('');
  const [wholeWord, setWholeWord] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [replacing, setReplacing] = useState('');
  const [replaceNote, setReplaceNote] = useState(null); // { text, undo: [{ id, before, after }] }
  const [confirmAll, setConfirmAll] = useState(false);
  const inputRef = useRef(null);
  const optionsWrapRef = useRef(null);
  useClickOutside([optionsWrapRef], () => setShowOptions(false));

  // The heavy work here is runVaultSearch scanning every note body in the
  // vault — expensive enough on a large vault that running it on every
  // single keystroke causes visible input lag on mobile. The input itself
  // stays fully responsive (it's bound to `query`, updated synchronously by
  // the parent on every keystroke); only the actual search execution lags
  // ~150ms behind typing, which is imperceptible as "lag" but cuts the
  // number of full-vault scans for a fast typist by an order of magnitude.
  const [debouncedQuery, setDebouncedQuery] = useState(query);
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query), 150);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    ensureIndexed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Databases, boards and timelines are not in the note index: fetch the
  // ones that changed once there is something to search for.
  const hasQuery = !!query.trim();
  useEffect(() => {
    if (!hasQuery || !getFileContent) return undefined;
    const stale = filesMeta.filter((f) => READABLE_KINDS[f.kind] && docCache.get(f.id)?.modifiedTime !== f.modifiedTime);
    if (!stale.length) return undefined;
    let live = true;
    setDocsLoading(true);
    Promise.all(
      Array.from({ length: Math.min(6, stale.length) }, async () => {
        for (let f = stale.shift(); f && live; f = stale.shift()) {
          try {
            docCache.set(f.id, { modifiedTime: f.modifiedTime, content: await getFileContent(f.id) });
          } catch {
            // Left out of the search; tried again next time.
          }
        }
      })
    ).then(() => {
      if (!live) return;
      setDocsLoading(false);
      setDocVersion((v) => v + 1);
    });
    return () => {
      live = false;
      setDocsLoading(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasQuery, filesMeta]);

  const docTexts = useMemo(() => {
    const names = new Map(filesMeta.map((f) => [f.id, f.name.replace(/\.md$/i, '')]));
    const out = new Map();
    filesMeta.forEach((f) => {
      const saved = READABLE_KINDS[f.kind] && docCache.get(f.id);
      if (!saved) return;
      try {
        out.set(f.id, fileText(f.kind, saved.content, (id) => names.get(id) || ''));
      } catch {
        // A file that cannot be read as text is left out.
      }
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filesMeta, docVersion]);

  const sparkHits = useMemo(
    () => (mode === 'words' && debouncedQuery.trim() ? searchSparks(debouncedQuery, sparks) : { sparks: [], terms: [], tags: [] }),
    [mode, debouncedQuery, sparks]
  );

  const filesLoading = indexing.building || docsLoading;
  useEffect(() => {
    if (!waiting || filesLoading) return;
    setWaiting('');
    runMeaning(waiting);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, filesLoading, docTexts]);

  const runMeaning = async (q = query.trim()) => {
    if (!q) return;
    if (filesLoading) {
      setMeaning({ query: q, results: null, progress: 'Reading files…' });
      setWaiting(q);
      return;
    }
    const notes = filesMeta.flatMap((f) => {
      const content = f.kind === 'note' ? getBody(f.id) : docTexts.get(f.id);
      return content ? [{ id: f.id, path: f.name, content }] : [];
    });
    const passages = buildPassages(notes, sparks);
    setMeaning({ query: q, results: null, progress: 'Starting…' });
    try {
      const scores = await runSimilarityJob('rank', { query: q, texts: passages.map((p) => p.embedText) }, (p) =>
        setMeaning((m) => (m?.query === q && !m.results ? { ...m, progress: p.total ? `${p.label} ${p.done.toLocaleString()}/${p.total.toLocaleString()}…` : `${p.label}…` } : m))
      );
      const results = passages
        .map((p, i) => ({ p, score: scores[i] }))
        .sort((a, b) => b.score - a.score)
        .slice(0, MEANING_RESULTS);
      setMeaning((m) => (m?.query === q ? { query: q, results } : m));
    } catch (e) {
      setMeaning((m) => (m?.query === q ? { query: q, results: [], error: e?.message || 'Search failed' } : m));
    }
  };

  const results = useMemo(() => {
    if (!debouncedQuery.trim()) return [];
    const effectiveGetBody = caseSensitive ? getBody : (id) => getBody(id);
    const r = runVaultSearch(debouncedQuery, filesMeta, linkIndex, effectiveGetBody, tagsByFileId, docTexts);
    return sortDesc ? r.slice().reverse() : r;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQuery, filesMeta, linkIndex, getBody, tagsByFileId, sortDesc, caseSensitive, indexVersion, docTexts]);

  const findRe = useMemo(
    () => (mode === 'replace' ? buildFindRegex(debouncedQuery, { caseSensitive, wholeWord, regex: useRegex }) : null),
    [mode, debouncedQuery, caseSensitive, wholeWord, useRegex]
  );
  const replaceHits = useMemo(
    () => (findRe && !findRe.error ? findInNotes(findRe, filesMeta, getBody) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [findRe, filesMeta, getBody, indexVersion]
  );
  const replaceTotal = replaceHits.reduce((n, r) => n + r.matches.length, 0);
  useEffect(() => setConfirmAll(false), [findRe, replacement, replaceTotal]);

  // Rewrites the given [{ file, match? }] (no match = every match in the note), one note at a time.
  const runReplace = async (jobs) => {
    if (!findRe || findRe.error || replacing) return;
    const undo = [];
    const failed = [];
    let count = 0;
    let changed = 0;
    for (let i = 0; i < jobs.length; i += 1) {
      const { file, match } = jobs[i];
      setReplacing(`Replacing… ${i + 1}/${jobs.length}`);
      try {
        let n = 0;
        const listed = getBody(file.id) || '';
        const r = await onRewriteNote(file.id, (current) => {
          // Only what was listed is replaced.
          if (current !== listed) throw new Error('the note changed since the search; look at its matches again');
          const now = findMatches(current, findRe);
          if (match) {
            const same = now[match.n];
            if (!same || same.text !== match.text || same.line !== match.line) throw new Error('the note changed since the search; search again');
          }
          n = match ? 1 : now.length;
          return replaceMatches(current, findRe, replacement, { regex: useRegex, only: match ? new Set([match.n]) : null });
        });
        if (r && r.before !== r.after) {
          // A save that merged in someone else's edit has no "before" to go back to.
          if (!r.merged) undo.push({ id: file.id, ...r });
          changed += 1;
          count += n;
        }
      } catch (err) {
        failed.push(`${file.name.replace(/\.md$/i, '')}: ${err.message}`);
      }
    }
    setReplacing('');
    setConfirmAll(false);
    setReplaceNote({
      text: `Replaced ${count.toLocaleString()} in ${changed} note${changed === 1 ? '' : 's'}.${failed.length ? ` Not changed: ${failed.join('; ')}` : ''}`,
      undo
    });
  };
  const undoReplace = async () => {
    if (!replaceNote?.undo.length || replacing) return;
    const failed = [];
    for (let i = 0; i < replaceNote.undo.length; i += 1) {
      const u = replaceNote.undo[i];
      setReplacing(`Undoing… ${i + 1}/${replaceNote.undo.length}`);
      try {
        await onRewriteNote(u.id, (current) => {
          if (current !== u.after) throw new Error('edited since the replace');
          return u.before;
        });
      } catch (err) {
        failed.push(`${filesMeta.find((f) => f.id === u.id)?.name.replace(/\.md$/i, '') || 'a note'}: ${err.message}`);
      }
    }
    setReplacing('');
    setReplaceNote({ text: failed.length ? `Not put back: ${failed.join('; ')}` : 'Replace undone.', undo: [] });
  };

  useEffect(() => setShown(RESULT_PAGE), [debouncedQuery, sortDesc, mode]);
  const shownResults = mode === 'replace' ? replaceHits : results;
  const hasMore = shownResults.length > shown;
  useEffect(() => {
    const el = moreRef.current;
    if (!hasMore || !el) return undefined;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setShown((n) => n + RESULT_PAGE), { rootMargin: '400px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, shown]);

  const toggleCollapsed = (id) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  const totalMatches = results.reduce((n, r) => n + (r.matchCount ?? (r.matches.length ? r.matches.length : 1)), 0);

  return (
    <div className="side-panel search-panel">
      <div className="search-bar-wrap" ref={optionsWrapRef}>
        <div className="search-bar">
          <IconSearch className="search-bar-icon" size={15} />
          <input
            ref={inputRef}
            className="search-bar-input"
            placeholder={mode === 'replace' ? 'Find in notes…' : 'Search…'}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && mode === 'meaning' && runMeaning()}
          />
          {query && (
            <button className="search-bar-clear" onClick={() => setQuery('')} aria-label="Clear search">
              <IconX size={13} />
            </button>
          )}
          <button
            className={`search-bar-case ${caseSensitive ? 'active' : ''}`}
            onClick={() => setCaseSensitive((v) => !v)}
            title="Match case"
          >
            Aa
          </button>
          {mode === 'replace' && (
            <>
              <button className={`search-bar-case ${wholeWord ? 'active' : ''}`} onClick={() => setWholeWord((v) => !v)} title="Whole words only">
                W
              </button>
              <button className={`search-bar-case ${useRegex ? 'active' : ''}`} onClick={() => setUseRegex((v) => !v)} title="Regular expression ($1, $& allowed in the replacement)">
                .*
              </button>
            </>
          )}
          <button
            className={`icon-btn ${showOptions ? 'active' : ''}`}
            onClick={() => setShowOptions((v) => !v)}
            title="Search options"
          >
            <IconSliders size={15} />
          </button>
        </div>
        <div className="search-mode" role="tablist">
          <button role="tab" aria-selected={mode === 'words'} className={mode === 'words' ? 'active' : ''} onClick={() => setMode('words')} title="Find the exact words, in notes, databases, boards, timelines and sparks">
            Words
          </button>
          <button role="tab" aria-selected={mode === 'meaning'} className={mode === 'meaning' ? 'active' : ''} onClick={() => setMode('meaning')} title="Find what is closest in meaning, even with different words (press Enter to search)">
            Meaning
          </button>
          {onRewriteNote && (
            <button role="tab" aria-selected={mode === 'replace'} className={mode === 'replace' ? 'active' : ''} onClick={() => setMode('replace')} title="Find exact text in the notes of this space and replace it">
              Replace
            </button>
          )}
        </div>
        {mode === 'replace' && (
          <div className="search-bar search-replace-bar">
            <input className="search-bar-input" placeholder="Replace with… (empty removes it)" value={replacement} onChange={(e) => setReplacement(e.target.value)} aria-label="Replace with" />
          </div>
        )}
        {showOptions && (
          <div className="search-options-menu-inline">
            <div className="search-options-title">
              Search options
              <IconInfo size={13} onClick={() => setShowHelp((v) => !v)} />
            </div>
            {SEARCH_HELP.map((h) => (
              <div className="search-options-row" key={h.op}>
                <code>{h.op}</code>
                <span>{h.desc}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {indexing.building && (
        <div className="indexing-banner">
          <IconLoader size={13} />
          Indexing store… {indexing.progress.loaded}/{indexing.progress.total}
        </div>
      )}

      {mode === 'replace' ? (
        <>
          {replaceNote && (
            <div className="search-replace-note">
              <span>{replaceNote.text}</span>
              {replaceNote.undo.length > 0 && <button className="link-btn small" onClick={undoReplace} disabled={!!replacing}>Undo</button>}
            </div>
          )}
          {replacing && (
            <div className="indexing-banner">
              <IconLoader size={13} />
              {replacing}
            </div>
          )}
          {findRe?.error ? (
            <p className="muted small empty-hint">{findRe.error}</p>
          ) : !debouncedQuery ? (
            <p className="muted small empty-hint">Type the exact text to find. Every match in the notes of this space is listed first; nothing changes until you press a Replace button.</p>
          ) : (
            <>
              <div className="search-results-meta">
                <span>{replaceTotal.toLocaleString()} match{replaceTotal === 1 ? '' : 'es'} in {replaceHits.length} note{replaceHits.length === 1 ? '' : 's'}</span>
                {replaceTotal > 0 &&
                  (confirmAll ? (
                    <button className="ui-btn primary search-replace-btn" disabled={!!replacing} onClick={() => runReplace(replaceHits.map((r) => ({ file: r.file })))}>
                      Replace {replaceTotal.toLocaleString()}?
                    </button>
                  ) : (
                    <button className="ui-btn search-replace-btn" disabled={!!replacing} onClick={() => setConfirmAll(true)}>Replace all</button>
                  ))}
              </div>
              <div className="side-panel-body search-results">
                {replaceHits.length === 0 && <p className="muted small empty-hint">{indexing.building ? 'Still reading notes…' : 'No matches found.'}</p>}
                {replaceHits.slice(0, shown).map(({ file, matches }) => {
                  const isCollapsed = collapsed.has(file.id);
                  return (
                    <div className="search-result-group" key={file.id}>
                      <div className="search-result-header search-replace-head">
                        <button className="search-replace-toggle" onClick={() => toggleCollapsed(file.id)}>
                          {isCollapsed ? <IconChevronRight size={13} /> : <IconChevronDown size={13} />}
                          <span className="search-result-name">{file.name.replace(/\.[^.]+$/, '')}</span>
                          <span className="search-result-count">{matches.length}</span>
                        </button>
                        <button className="link-btn small" disabled={!!replacing} onClick={() => runReplace([{ file }])} title="Replace every match in this note">Replace</button>
                      </div>
                      {!isCollapsed && (
                        <div className="search-result-snippets">
                          {matches.slice(0, RESULT_PAGE).map((m) => (
                            <div className="search-snippet search-replace-hit" key={m.n}>
                              <span className="search-replace-line" onClick={() => onOpenNote(file.id)} title={`Line ${m.lineNumber}`}>
                                <ReplacePreviewLine match={m} re={findRe} replacement={replacement} regex={useRegex} />
                              </span>
                              <button className="link-btn small" disabled={!!replacing} onClick={() => runReplace([{ file, match: m }])} title="Replace this match only">Replace</button>
                            </div>
                          ))}
                          {matches.length > RESULT_PAGE && <p className="muted small search-more">and {matches.length - RESULT_PAGE} more in this note</p>}
                        </div>
                      )}
                    </div>
                  );
                })}
                {hasMore && (
                  <button ref={moreRef} className="link-btn small search-more" onClick={() => setShown((n) => n + RESULT_PAGE)}>
                    Show more ({replaceHits.length - shown} left)
                  </button>
                )}
              </div>
            </>
          )}
        </>
      ) : mode === 'meaning' ? (
        <div className="side-panel-body search-results">
          {!meaning && <p className="muted small empty-hint">Type a phrase or question and press Enter. Notes, databases, boards, timelines and sparks are ranked by how close they are in meaning. The first search reads the whole store and can take a while.</p>}
          {meaning && !meaning.results && (
            <div className="indexing-banner">
              <IconLoader size={13} />
              {meaning.progress}
            </div>
          )}
          {meaning?.error && <p className="muted small empty-hint">{meaning.error}</p>}
          {meaning?.results && !meaning.error && meaning.results.length === 0 && <p className="muted small empty-hint">Nothing to search yet.</p>}
          {meaning?.results?.map(({ p, score }, i) => (
            <div className="search-snippet search-meaning-hit" key={i} onClick={() => (p.kind === 'spark' ? onOpenSpark?.({ query: p.text.slice(0, 80) }) : onOpenNote(p.id))}>
              <div className="search-meaning-head">
                <span className="search-result-name">{p.kind === 'spark' ? p.label.replace(/^spark/, 'Spark') : p.label.replace(/\.[^.]+$/, '')}</span>
                <span className="search-result-count" title="Closeness in meaning">{score.toFixed(2)}</span>
              </div>
              {p.text.length > 260 ? `${p.text.slice(0, 260)}…` : p.text}
            </div>
          ))}
        </div>
      ) : query.trim() ? (
        <>
          <div className="search-results-meta">
            <span>{results.length} file{results.length === 1 ? '' : 's'}{sparkHits.sparks.length ? `, ${sparkHits.sparks.length.toLocaleString()} spark${sparkHits.sparks.length === 1 ? '' : 's'}` : ''}</span>
            <button className="link-btn small" onClick={() => setSortDesc((v) => !v)}>
              File name ({sortDesc ? 'Z to A' : 'A to Z'})
            </button>
          </div>
          <div className="side-panel-body search-results">
            {results.length === 0 && sparkHits.sparks.length === 0 && <p className="muted small empty-hint">No matches found.</p>}
            {results.slice(0, shown).map(({ file, path, matches }) => {
              const isCollapsed = collapsed.has(file.id);
              return (
                <div className="search-result-group" key={file.id}>
                  <button className="search-result-header" onClick={() => toggleCollapsed(file.id)}>
                    {isCollapsed ? <IconChevronRight size={13} /> : <IconChevronDown size={13} />}
                    <span className="search-result-name">{file.name.replace(/\.[^.]+$/, '')}</span>
                    {READABLE_KINDS[file.kind] && <span className="search-result-kind">{READABLE_KINDS[file.kind]}</span>}
                    <span className="search-result-count">{matches.length || 1}</span>
                  </button>
                  {!isCollapsed && (
                    <div className="search-result-snippets">
                      {(matches.length ? matches : [{ line: path, lineNumber: null }]).map((m, i) => (
                        <div className="search-snippet" key={i} onClick={() => onOpenNote(file.id)}>
                          <SearchHighlightedLine line={m.line} terms={m.terms || []} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {!hasMore && sparkHits.sparks.length > 0 && (
              <div className="search-result-group">
                <button className="search-result-header" onClick={() => toggleCollapsed('__sparks__')}>
                  {collapsed.has('__sparks__') ? <IconChevronRight size={13} /> : <IconChevronDown size={13} />}
                  <span className="search-result-name">Sparks</span>
                  <span className="search-result-count">{sparkHits.sparks.length.toLocaleString()}</span>
                </button>
                {!collapsed.has('__sparks__') && (
                  <div className="search-result-snippets">
                    {sparkHits.sparks.slice(0, RESULT_PAGE).map((s) => (
                      <div className="search-snippet" key={s.id} onClick={() => onOpenSpark?.(s.text ? { query: s.text.slice(0, 80) } : { id: s.id })} title={s.category || ''}>
                        <SearchHighlightedLine line={s.text || s.category || ''} terms={sparkHits.terms} />
                      </div>
                    ))}
                    {sparkHits.sparks.length > RESULT_PAGE && (
                      <button className="link-btn small search-more" onClick={() => onOpenSpark?.(sparkHits.terms.length ? { query: sparkHits.terms[0] } : { tag: sparkHits.tags[0] })}>
                        Open Sparks to see all {sparkHits.sparks.length.toLocaleString()}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
            {results.length > shown && (
              <button ref={moreRef} className="link-btn small search-more" onClick={() => setShown((n) => n + RESULT_PAGE)}>
                Show more ({results.length - shown} left)
              </button>
            )}
          </div>
        </>
      ) : (
        <p className="muted small empty-hint">
          Type to search notes, databases, boards, timelines and sparks. Try <code>tag:</code>, <code>path:</code>, or plain text.
        </p>
      )}
    </div>
  );
});


// One match in Replace mode: the text around it, the found text struck
// through and what it becomes after it.
function ReplacePreviewLine({ match, re, replacement, regex }) {
  const from = Math.max(0, match.col - 40);
  const end = match.col + match.text.length;
  const next = regex ? replaceMatches(match.text, re, replacement, { regex: true }) : replacement;
  return (
    <>
      {from > 0 ? '…' : ''}
      {match.line.slice(from, match.col)}
      <del>{match.text}</del>
      {next && <mark>{next}</mark>}
      {match.line.slice(end, end + 60)}
      {match.line.length > end + 60 ? '…' : ''}
    </>
  );
}

// Highlights every occurrence of any search term within a line of text —
// used for search result snippets (as opposed to HighlightedSnippet, which
// highlights a single [[link]] occurrence for the inline mentions panel).
function SearchHighlightedLine({ line, terms }) {
  if (!terms.length) return <>{line}</>;
  const re = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  const parts = line.split(re);
  return (
    <>
      {parts.map((part, i) => (terms.some((t) => part.toLowerCase() === t.toLowerCase()) ? <mark key={i}>{part}</mark> : part))}
    </>
  );
}

export { SEARCH_HELP, SearchPanel, SearchHighlightedLine };
