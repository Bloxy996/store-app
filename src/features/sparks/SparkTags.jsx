import React, { useId, useState } from 'react';

import { IconPlus, IconX } from '../../components/icons.jsx';
import { cleanSparkTags } from '../../lib/sparkStore.js';

// A spark's tags as chips, with a + that opens a small box to add more
// (Enter adds; commas add several at once). Tags are data on the spark,
// never part of its text. `known` (every tag in use) feeds the suggestions.
// `onPick`, when given, makes a chip's name clickable (filter by it).
function SparkTagEditor({ tags = [], known = [], onAdd, onRemove, onPick, disabled, addLabel = 'Add tag' }) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const listId = useId();
  const commit = () => {
    const next = cleanSparkTags(draft);
    if (next.length) onAdd(next);
    setDraft('');
  };
  return (
    <span className="spark-tags">
      {tags.map((tag) => (
        <span key={tag} className="spark-tag">
          {onPick ? (
            <button className="spark-tag-name" title={`Show sparks tagged ${tag}`} onClick={() => onPick(tag)}>{tag}</button>
          ) : (
            <span className="spark-tag-name">{tag}</span>
          )}
          {onRemove && (
            <button className="spark-tag-x" title={`Remove tag ${tag}`} aria-label={`Remove tag ${tag}`} disabled={disabled} onClick={() => onRemove(tag)}>
              <IconX size={9} />
            </button>
          )}
        </span>
      ))}
      {onAdd &&
        (adding ? (
          <>
            <input
              className="spark-tag-input"
              autoFocus
              list={listId}
              placeholder="tag, tag…"
              aria-label={addLabel}
              value={draft}
              disabled={disabled}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commit();
                } else if (e.key === 'Escape') {
                  setDraft('');
                  setAdding(false);
                }
              }}
              onBlur={() => {
                commit();
                setAdding(false);
              }}
            />
            <datalist id={listId}>
              {known.filter((k) => !tags.some((t) => t.toLowerCase() === k.tag.toLowerCase())).slice(0, 200).map((k) => (
                <option key={k.tag} value={k.tag} />
              ))}
            </datalist>
          </>
        ) : (
          <button className="spark-tag-add" title={addLabel} aria-label={addLabel} disabled={disabled} onClick={() => setAdding(true)}>
            <IconPlus size={9} />
            {tags.length === 0 && ' tag'}
          </button>
        ))}
    </span>
  );
}

export { SparkTagEditor };
