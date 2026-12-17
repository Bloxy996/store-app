import { useMemo, useState } from 'react';

import { allSparkCategoryPaths, cleanCategoryPath, sanitizeSparkField } from '../../lib/sparkStore.js';
import { CategoryField, NoteLinker } from './SparkCaptureForm.jsx';

// A spark opened for editing in the list: its text, category and linked
// notes/files. `onSave(changes)` gets the changed ones of those three.
function SparkEditRow({ spark, sparks, filesMeta, getBody, busy, onSave, onCancel }) {
  // The spark as it was when editing began.
  const [spark0] = useState(spark);
  const [links0] = useState(spark.linkedFileIds || []);
  const [text, setText] = useState(spark.text);
  const [category, setCategory] = useState(spark.category);
  const [linkedFileIds, setLinkedFileIds] = useState(links0);
  const existingPaths = useMemo(() => allSparkCategoryPaths(sparks), [sparks]);
  const cleanText = sanitizeSparkField(text);
  const cleanCategory = cleanCategoryPath(category);
  const canSave = !busy && cleanCategory && (cleanText || spark.screenshotFileId);
  // Only what was changed here, so a save made elsewhere meanwhile (a
  // spelling fix, a move) is not undone by this one.
  const save = () => {
    if (!canSave) return;
    const changes = {};
    if (text !== spark0.text) changes.text = cleanText;
    if (category !== spark0.category) changes.category = cleanCategory;
    if (linkedFileIds !== links0) changes.linkedFileIds = linkedFileIds;
    onSave(changes);
  };

  return (
    <div className="spark-edit-row">
      <textarea
        className="spark-textarea"
        rows={2}
        autoFocus
        aria-label="Spark text"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            save();
          } else if (e.key === 'Escape') onCancel();
        }}
      />
      <CategoryField value={category} onChange={setCategory} existingPaths={existingPaths} />
      <NoteLinker filesMeta={filesMeta} getBody={getBody} linkedIds={linkedFileIds} onChange={setLinkedFileIds} />
      <div className="spark-capture-actions">
        <button className="btn-secondary spark-add-btn" onClick={onCancel}>Cancel</button>
        <button className="btn-primary" onClick={save} disabled={!canSave}>Save</button>
      </div>
    </div>
  );
}

export { SparkEditRow };
