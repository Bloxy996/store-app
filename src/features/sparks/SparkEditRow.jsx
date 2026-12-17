import { useMemo, useState } from 'react';

import { allSparkCategoryPaths, cleanCategoryPath, sanitizeSparkField } from '../../lib/sparkStore.js';
import { CategoryField, NoteLinker } from './SparkCaptureForm.jsx';

// A spark opened for editing in the list: its text, category and linked
// notes/files. `onSave(changes)` gets only those three fields.
function SparkEditRow({ spark, sparks, filesMeta, getBody, busy, onSave, onCancel }) {
  const [text, setText] = useState(spark.text);
  const [category, setCategory] = useState(spark.category);
  const [linkedFileIds, setLinkedFileIds] = useState(spark.linkedFileIds || []);
  const existingPaths = useMemo(() => allSparkCategoryPaths(sparks), [sparks]);
  const cleanText = sanitizeSparkField(text);
  const cleanCategory = cleanCategoryPath(category);
  const canSave = !busy && cleanCategory && (cleanText || spark.screenshotFileId);
  const save = () => canSave && onSave({ text: cleanText, category: cleanCategory, linkedFileIds });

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
