import { useEffect, useMemo, useRef, useState } from 'react';

import { IconX } from '../../components/icons.jsx';
import { READABLE_KINDS, fileText } from '../../lib/fileText.js';
import { runSimilarityJob } from '../../lib/similarity.js';
import { replaceWord } from '../../lib/spellText.js';

// ---------------------------------------------------------------------------
// The Details sidebar's Spelling tab. Checks the open file, or with none
// open every note, database, board and flowchart of the current space
// (lib/spellcheck.js in the worker; lib/spellText.js picks the words).
// Words are listed once with the files they are in. A fix rewrites notes
// only; the other kinds are opened and fixed by hand.
// ---------------------------------------------------------------------------
const PAGE = 60;
const stripExt = (name) => name.replace(/\.[^.]+$/i, '');
const checkable = (f) => f.kind === 'note' || !!READABLE_KINDS[f.kind];

function SpellReport({ file, files, getBody, ensureIndexed, getFileContent, onRewriteNote, onOpenFile, dictionary, onAddWord }) {
  const [results, setResults] = useState(null); // [{ id, issues }]
  const [progress, setProgress] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [skipped, setSkipped] = useState(() => new Set());
  const [openWord, setOpenWord] = useState(null);
  const [shown, setShown] = useState(PAGE);
  const run = useRef(0);

  const scopeKey = file ? file.id : 'space';
  useEffect(() => {
    run.current += 1;
    setResults(null);
    setProgress('');
    setStatus('');
    setShown(PAGE);
  }, [scopeKey]);

  const targets = useMemo(() => (file ? [file] : files).filter(checkable), [file, files]);
  const byId = useMemo(() => new Map(files.map((f) => [f.id, f])), [files]);

  const check = async () => {
    const mine = (run.current += 1);
    setStatus('');
    setProgress('Reading the files…');
    try {
      await ensureIndexed?.();
      const names = new Map(files.map((f) => [f.id, stripExt(f.name)]));
      const docs = [];
      for (const f of targets) {
        if (f.kind === 'note') docs.push({ id: f.id, text: getBody(f.id) || '', markdown: true });
        else if (getFileContent) {
          try {
            docs.push({ id: f.id, text: fileText(f.kind, await getFileContent(f.id), (id) => names.get(id) || ''), markdown: false });
          } catch {
            // A file that cannot be read as text is left out.
          }
        }
        if (run.current !== mine) return;
      }
      // Names of notes are words the store already uses on purpose.
      const known = new Set(dictionary);
      names.forEach((n) => (n.toLowerCase().match(/[a-z']+/g) || []).forEach((w) => known.add(w)));
      const found = await runSimilarityJob('spellDocs', { docs, known: Array.from(known) }, (p) => {
        if (run.current === mine) setProgress(p.total ? `${p.label} ${p.done} / ${p.total}` : `${p.label}…`);
      });
      if (run.current !== mine) return;
      setResults(found);
      setProgress('');
    } catch (err) {
      if (run.current !== mine) return;
      setProgress('');
      setStatus(`Couldn't check the spelling: ${err.message}`);
    }
  };

  // One row per word as written, most frequent first.
  const words = useMemo(() => {
    if (!results) return [];
    const added = new Set(dictionary);
    const map = new Map();
    results.forEach((r) => {
      const f = byId.get(r.id);
      if (!f) return;
      r.issues.forEach((i) => {
        const lower = i.word.toLowerCase();
        if (skipped.has(lower) || added.has(lower) || added.has(lower.replace(/'s$/, ''))) return;
        const row = map.get(i.word) || { word: i.word, total: 0, candidates: i.candidates, sources: [] };
        row.total += i.count;
        row.sources.push({ file: f, count: i.count });
        map.set(i.word, row);
      });
    });
    return Array.from(map.values()).sort((a, b) => b.total - a.total || a.word.localeCompare(b.word));
  }, [results, byId, skipped, dictionary]);

  const drop = (word, ids) =>
    setResults((prev) => prev && prev.map((r) => (ids.has(r.id) ? { ...r, issues: r.issues.filter((i) => i.word !== word) } : r)));

  const fix = async (row, replacement) => {
    if (busy || !onRewriteNote) return;
    const notes = row.sources.filter((s) => s.file.kind === 'note');
    const others = row.sources.length - notes.length;
    if (!notes.length) return setStatus(`"${row.word}" is only in files that are fixed by opening them.`);
    if (notes.length > 1 && !window.confirm(`Replace "${row.word}" with "${replacement}" in ${notes.length} notes?`)) return;
    setBusy(true);
    const done = new Set();
    const failed = [];
    for (let i = 0; i < notes.length; i += 1) {
      setStatus(`Fixing ${i + 1} / ${notes.length}…`);
      try {
        await onRewriteNote(notes[i].file.id, (text) => replaceWord(text, row.word, replacement));
        done.add(notes[i].file.id);
      } catch (err) {
        failed.push(`${stripExt(notes[i].file.name)} (${err.message})`);
      }
    }
    drop(row.word, done);
    setBusy(false);
    setStatus(
      [
        `"${row.word}" → "${replacement}" in ${done.size} note${done.size === 1 ? '' : 's'}.`,
        failed.length ? `Not changed: ${failed.join('; ')}.` : '',
        others ? `${others} other file${others === 1 ? ' is' : 's are'} left: open ${others === 1 ? 'it' : 'them'} to fix the word there.` : ''
      ]
        .filter(Boolean)
        .join(' ')
    );
  };

  const add = async (row) => {
    try {
      await onAddWord(row.word);
      setStatus(`"${row.word.toLowerCase()}" is in the dictionary now.`);
    } catch (err) {
      setStatus(`Couldn't save the dictionary: ${err.message}`);
    }
  };

  if (file && !checkable(file)) return <p className="muted small empty-hint">Spelling is checked in notes, databases, boards and flowcharts.</p>;

  return (
    <div className="rs-spell">
      <p className="muted small rs-report-scope">
        {file ? `Spelling in ${stripExt(file.name)}.` : `No file is open, so this checks all ${targets.length} notes, databases, boards and flowcharts of this space.`}
      </p>
      <div className="rs-report-row rs-report-all">
        <button className="ui-btn rs-report-btn" disabled={!!progress || busy} onClick={check}>
          {results ? 'Check again' : 'Check spelling'}
        </button>
        {dictionary.length > 0 && <span className="muted small">{dictionary.length} word{dictionary.length === 1 ? '' : 's'} in your dictionary</span>}
      </div>
      {progress && <p className="muted small rs-report-status">{progress}</p>}
      {status && <p className="muted small rs-report-status">{status}</p>}
      {results && !progress && words.length === 0 && <p className="muted small empty-hint">No spelling issues found.</p>}
      {results && words.length > 0 && (
        <p className="muted small rs-report-scope">
          {words.length} word{words.length === 1 ? '' : 's'}. Pick a suggestion to fix it everywhere listed, + to add it to your dictionary, x to skip it for now.
        </p>
      )}
      {words.slice(0, shown).map((row) => (
        <div className="rs-report-group" key={row.word}>
          <div className="rs-report-row">
            <button className="rs-report-name" onClick={() => setOpenWord(openWord === row.word ? null : row.word)} title="Show the files it is in">
              {row.word} <span className="rs-count">{row.total}</span>
            </button>
            {onAddWord && (
              <button className="ui-btn rs-report-btn" onClick={() => add(row)} title={`Add "${row.word.toLowerCase()}" to your dictionary: it is no longer reported, in files or sparks`} aria-label={`Add "${row.word}" to the dictionary`}>
                +
              </button>
            )}
            <button className="icon-btn" onClick={() => setSkipped((prev) => new Set(prev).add(row.word.toLowerCase()))} title="Skip this word until the page is reloaded" aria-label={`Skip "${row.word}"`}>
              <IconX size={12} />
            </button>
          </div>
          <div className="rs-spell-fixes">
            {row.candidates.length === 0 && <span className="muted small">No suggestion</span>}
            {onRewriteNote &&
              row.candidates.map((c) => (
                <button key={c} className="ui-btn rs-report-btn" disabled={busy} onClick={() => fix(row, c)} title={`Replace "${row.word}" with "${c}"`}>
                  {c}
                </button>
              ))}
          </div>
          {openWord === row.word &&
            row.sources.map((s) => (
              <button key={s.file.id} className="toc-row rs-report-source" onClick={() => onOpenFile(s.file.id)} title={s.file.name}>
                {stripExt(s.file.name)} {s.count > 1 && <span className="rs-count">{s.count}</span>}
              </button>
            ))}
        </div>
      ))}
      {words.length > shown && (
        <button className="ui-btn rs-report-more" onClick={() => setShown(shown + PAGE)}>
          Show more ({words.length - shown} left)
        </button>
      )}
    </div>
  );
}

export { SpellReport };
