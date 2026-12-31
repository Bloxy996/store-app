import { useMemo, useState } from 'react';

import { IconX } from '../../components/icons.jsx';
import { URL_SPLIT_RE } from '../../lib/phraseText.js';

// `text` with the first whole-word `word` replaced by `suggestion`.
// Web addresses are left alone.
function replaceWord(text, word, suggestion) {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(^|[^A-Za-z'])${escaped}(?![A-Za-z'])`);
  let done = false;
  return text
    .split(URL_SPLIT_RE)
    .map((part, i) => {
      if (done || i % 2 || !re.test(part)) return part;
      done = true;
      return part.replace(re, (m, lead) => lead + suggestion);
    })
    .join('');
}

// Spelling for many sparks at once (the Spelling button next to Dedupe).
// `results`: [{ id, issues: [{ word, suggestion }] }] from the check;
// a spark whose text has changed since no longer shows a fixed word.
// Clicking a word applies its suggestion to that spark; the x drops that
// word from the whole list (a name, not a mistake). Nothing changes until
// a word or "Fix all" is clicked.
function SparkSpellPanel({ sparks, results, busy, saveSparks, onClose }) {
  const [ignored, setIgnored] = useState(() => new Set());
  const byId = useMemo(() => new Map(sparks.map((s) => [s.id, s])), [sparks]);
  const rows = useMemo(
    () =>
      results
        .map((r) => {
          const spark = byId.get(r.id);
          if (!spark) return null;
          const issues = r.issues.filter((i) => !ignored.has(i.word.toLowerCase()) && replaceWord(spark.text, i.word, '\u0000') !== spark.text);
          return issues.length ? { spark, issues } : null;
        })
        .filter(Boolean),
    [results, byId, ignored]
  );
  const fixable = rows.reduce((n, r) => n + r.issues.filter((i) => i.suggestion).length, 0);
  const wordCount = rows.reduce((n, r) => n + r.issues.length, 0);

  const fix = (id, issue) => saveSparks((current) => current.map((s) => (s.id === id ? { ...s, text: replaceWord(s.text, issue.word, issue.suggestion) } : s)));
  const fixAll = () => {
    if (!window.confirm(`Replace ${fixable} word${fixable === 1 ? '' : 's'} with the first suggestion?`)) return;
    const fixes = new Map(rows.map((r) => [r.spark.id, r.issues.filter((i) => i.suggestion)]));
    saveSparks((current) => current.map((s) => (fixes.has(s.id) ? { ...s, text: fixes.get(s.id).reduce((t, i) => replaceWord(t, i.word, i.suggestion), s.text) } : s)));
  };

  return (
    <div className="spark-lookup spark-spell">
      <div className="spark-lookup-actions">
        <span className="muted">
          {rows.length === 0 ? 'No spelling issues left.' : `${wordCount} word${wordCount === 1 ? '' : 's'} in ${rows.length} spark${rows.length === 1 ? '' : 's'}. Click a word to fix it, x to skip it everywhere.`}
        </span>
        {fixable > 0 && (
          <button className="btn-secondary" disabled={busy} onClick={fixAll}>
            Fix all {fixable}
          </button>
        )}
        <button className="icon-btn spark-spell-close" title="Close" onClick={onClose}>
          <IconX size={13} />
        </button>
      </div>
      <div className="spark-spell-list">
        {rows.slice(0, 300).map(({ spark, issues }) => (
          <div className="spark-lookup-row" key={spark.id}>
            <span className="spark-lookup-text">{spark.text}</span>
            <span className="spark-spell-words">
              {issues.map((issue, i) => (
                <span className="spark-chip spark-spell-word" key={i}>
                  <button disabled={busy || !issue.suggestion} title={issue.suggestion ? 'Replace with the suggestion' : 'No suggestion'} onClick={() => fix(spark.id, issue)}>
                    {issue.word} → {issue.suggestion || '?'}
                  </button>
                  <button aria-label={`Skip "${issue.word}" everywhere`} title="Not a mistake: skip this word everywhere" onClick={() => setIgnored((prev) => new Set(prev).add(issue.word.toLowerCase()))}>
                    <IconX size={10} />
                  </button>
                </span>
              ))}
            </span>
          </div>
        ))}
        {rows.length > 300 && <div className="spark-lookup-row muted">Showing the first 300; fix or skip some to see the rest.</div>}
      </div>
    </div>
  );
}

export { SparkSpellPanel };
