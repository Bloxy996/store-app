import React, { useState } from 'react';

import { makeSparkId } from '../../lib/sparkStore.js';
import { SEARCH_KINDS } from '../../lib/sparkSearches.js';

const KIND_NAMES = { text: 'Text', image: 'Images', audio: 'Audio', video: 'Video' };

// Makes or edits a saved search: its name, the words to search for,
// categories and kinds of spark. Results are kept by useSparkSearches.
function SparkSearchForm({ search, categoryTree, onSave, onCancel }) {
  const [name, setName] = useState(search?.name || '');
  const [query, setQuery] = useState(search?.query || '');
  const [categories, setCategories] = useState(() => new Set(search?.categories));
  const [kinds, setKinds] = useState(() => new Set(search?.kinds || ['text']));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const flip = (set, value) => {
    const next = new Set(set);
    if (!next.delete(value)) next.add(value);
    return next;
  };
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await onSave({ id: search?.id || makeSparkId(), name: name.trim(), query: query.trim(), categories: [...categories].sort(), kinds: SEARCH_KINDS.filter((k) => kinds.has(k)) });
    } catch (err) {
      setError(err.message || 'The search could not be saved.');
      setSaving(false);
    }
  };
  return (
    <div className="spark-sort-form">
      <input className="ui-input" autoFocus aria-label="Search name" placeholder="Search name" value={name} onChange={(e) => setName(e.target.value)} />
      <input className="ui-input" aria-label="Search words" placeholder="Find sparks about…" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="ui-label">Kinds of spark</div>
      <div className="spark-sort-checks">
        {SEARCH_KINDS.map((k) => (
          <label key={k}>
            <input type="checkbox" checked={kinds.has(k)} onChange={() => setKinds((s) => flip(s, k))} /> {KIND_NAMES[k]}
          </label>
        ))}
      </div>
      <div className="ui-label">Categories (subcategories included)</div>
      <div className="spark-sort-categories">
        {categoryTree.map(({ path, name: leaf, depth }) => (
          <label key={path} style={{ paddingLeft: depth * 14 }} title={path}>
            <input type="checkbox" checked={categories.has(path)} onChange={() => setCategories((s) => flip(s, path))} /> {leaf}
          </label>
        ))}
      </div>
      {error && <div className="small" role="alert" style={{ color: 'var(--danger)' }}>{error}</div>}
      <div className="spark-capture-actions">
        <button className="ui-btn ghost" onClick={onCancel}>Cancel</button>
        <button className="ui-btn" disabled={saving || !name.trim() || !query.trim() || !categories.size || !kinds.size} onClick={save}>Save search</button>
      </div>
    </div>
  );
}

export { SparkSearchForm };
