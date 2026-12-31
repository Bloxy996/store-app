import { useMemo, useState } from 'react';

import { IconSearch, IconTrash } from '../../components/icons.jsx';
import { allSparkCategoryPaths, isTextSpark, sanitizeSparkField } from '../../lib/sparkStore.js';
import { CategoryField } from './SparkCaptureForm.jsx';

const MAX_RESULTS = 40;

// Find an existing spark by its words (every typed word must appear in the
// text or category) and change its text or category, or delete it. Used by
// the compact capture sheet (SparkQuickCapture.jsx), so sparks can be
// looked up and fixed from the Android entry points without opening the
// full app.
function SparkFinder({ sparks, busy, saveSparks, deleteSpark }) {
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(null); // { id, text, category }
  const existingPaths = useMemo(() => allSparkCategoryPaths(sparks), [sparks]);

  const results = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return sparks.slice(-MAX_RESULTS).reverse();
    const hits = [];
    for (let i = sparks.length - 1; i >= 0 && hits.length < MAX_RESULTS; i--) {
      const hay = `${sparks[i].text} ${sparks[i].category}`.toLowerCase();
      if (words.every((w) => hay.includes(w))) hits.push(sparks[i]);
    }
    return hits;
  }, [sparks, query]);

  const save = async () => {
    const text = sanitizeSparkField(editing.text);
    const category = sanitizeSparkField(editing.category);
    if (!category || busy) return;
    await saveSparks((current) => current.map((s) => (s.id === editing.id ? { ...s, text, category } : s)));
    setEditing(null);
  };
  const remove = async () => {
    if (busy || !window.confirm('Delete this spark?')) return;
    await deleteSpark(editing.id);
    setEditing(null);
  };

  return (
    <div className="spark-finder">
      <div className="spark-finder-search">
        <IconSearch size={13} />
        <input className="spark-input" autoFocus placeholder="Find a spark by its words or category…" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <div className="spark-finder-list">
        {results.length === 0 && <div className="muted small spark-finder-empty">No sparks match.</div>}
        {results.map((s) =>
          editing?.id === s.id ? (
            <div className="spark-finder-edit" key={s.id}>
              <textarea className="spark-textarea" rows={3} autoFocus value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} />
              <CategoryField value={editing.category} onChange={(category) => setEditing({ ...editing, category })} existingPaths={existingPaths} />
              <div className="spark-capture-actions">
                <button className="btn-secondary" onClick={remove} disabled={busy} title="Delete this spark">
                  <IconTrash size={14} /> Delete
                </button>
                <button className="btn-secondary spark-add-btn" onClick={() => setEditing(null)}>Cancel</button>
                <button className="btn-primary" onClick={save} disabled={busy || !editing.category.trim() || (!editing.text.trim() && isTextSpark(s))}>Save</button>
              </div>
            </div>
          ) : (
            <button className="spark-finder-row" key={s.id} onClick={() => setEditing({ id: s.id, text: s.text, category: s.category })}>
              <span className="spark-finder-text">{s.text || (s.videoFileIds?.length ? '(video)' : s.audioFileIds?.length ? '(audio)' : `(${s.imageFileIds.length} image${s.imageFileIds.length === 1 ? '' : 's'})`)}</span>
              <span className="spark-finder-cat">{s.category}</span>
            </button>
          )
        )}
      </div>
    </div>
  );
}

export { SparkFinder };
