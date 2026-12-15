import { useMemo, useState } from 'react';

import { IconSearch } from '../../components/icons.jsx';

// Lookup on the Sparks list: several phrases at once (one per line), each
// answered with its N most similar sparks from the list being shown. The
// work runs in the background (hooks/useSparkSimilarity.js).
function SparkLookupPanel({ sparks, scopeIds, similarity, showCategory }) {
  const [text, setText] = useState('');
  const [count, setCount] = useState(5);
  const [results, setResults] = useState(null);
  const byId = useMemo(() => new Map(sparks.map((s) => [s.id, s])), [sparks]);

  const search = async () => {
    const queries = Array.from(new Set(text.split('\n').map((l) => l.trim()).filter(Boolean)));
    if (!queries.length) return;
    const found = await similarity.lookupSimilar(queries, scopeIds(), count);
    if (found) setResults(found);
  };

  return (
    <div className="spark-lookup">
      <textarea className="spark-textarea" rows={3} placeholder="Phrases to look up, one per line…" aria-label="Phrases to look up" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="spark-lookup-actions">
        <label className="spark-lookup-count">
          Results per phrase
          <input className="spark-input" type="number" min={1} max={50} value={count} onChange={(e) => setCount(Math.max(1, Math.min(50, Number(e.target.value) || 5)))} />
        </label>
        <button className="btn-secondary" onClick={search} disabled={!!similarity.job || !text.trim()}>
          <IconSearch size={13} /> Look up
        </button>
      </div>
      {results &&
        results.map((r) => (
          <div className="spark-lookup-group" key={r.query}>
            <div className="spark-lookup-query">{r.query}</div>
            {r.matches.filter((m) => byId.has(m.id)).map((m) => (
              <div className="spark-lookup-row" key={m.id}>
                <span className="spark-lookup-text">{byId.get(m.id).text}</span>
                <span className="spark-row-score">{m.score.toFixed(2)}</span>
                {showCategory && <span className="spark-row-category">{byId.get(m.id).category}</span>}
              </div>
            ))}
            {r.matches.length === 0 && <div className="spark-lookup-row muted">No sparks to compare with.</div>}
          </div>
        ))}
    </div>
  );
}

export { SparkLookupPanel };
