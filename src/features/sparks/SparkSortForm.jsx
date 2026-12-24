import React, { useState } from 'react';

import { makeSparkId } from '../../lib/sparkStore.js';
import { SORT_KINDS } from '../../lib/sparkSorts.js';

const KIND_NAMES = { text: 'Text', image: 'Images', audio: 'Audio', video: 'Video' };

// Makes or edits a sort: its name, categories and kinds of spark.
function SparkSortForm({ sort, categoryTree, onSave, onCancel }) {
  const [name, setName] = useState(sort?.name || '');
  const [categories, setCategories] = useState(() => new Set(sort?.categories));
  const [kinds, setKinds] = useState(() => new Set(sort?.kinds || ['text']));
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
      await onSave({ id: sort?.id || makeSparkId(), name: name.trim(), categories: [...categories], kinds: SORT_KINDS.filter((k) => kinds.has(k)) });
    } catch (err) {
      setError(err.message || 'The sort could not be saved.');
      setSaving(false);
    }
  };
  return (
    <div className="spark-sort-form">
      <input className="ui-input" autoFocus aria-label="Sort name" placeholder="Sort name" value={name} onChange={(e) => setName(e.target.value)} />
      <div className="ui-label">Kinds of spark</div>
      <div className="spark-sort-checks">
        {SORT_KINDS.map((k) => (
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
        <button className="ui-btn" disabled={saving || !name.trim() || !categories.size || !kinds.size} onClick={save}>Save sort</button>
      </div>
    </div>
  );
}

export { SparkSortForm };
