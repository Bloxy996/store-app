import { useMemo, useState } from 'react';

import { getFieldValue } from '../../lib/queryEngine.js';
import { DbTableView } from '../database/DbViews.jsx';
import '../database/database.css';

function cellText(v) {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map(cellText).filter(Boolean).join(', ');
  if (typeof v === 'object') return v.raw || v.display || v.target || '';
  return String(v);
}

// A TABLE query drawn with the database table: columns sort, the note's
// name opens it, and a column that is a plain property can be edited in
// place (the edit is written to the note). `file.*` columns are read-only.
function QueryTable({ cols, rows, handlers }) {
  const [sort, setSort] = useState({ sortColumnId: null, sortDir: 'asc' });
  const [error, setError] = useState('');
  const state = useMemo(
    () => ({
      columns: cols.map((c, i) => ({
        id: `c${i}`,
        name: c.label,
        type: 'text',
        field: c.field,
        ...(/^file\.(name|link)$/i.test(c.field) ? { readOnly: true } : /^[\w -]+$/.test(c.field) && handlers?.setNoteProperty ? {} : { plain: true })
      })),
      rows: rows.map((page) => ({
        id: page.file.id,
        values: Object.fromEntries(cols.map((c, i) => [`c${i}`, /^file\.link$/i.test(c.field) ? page.file.name : cellText(getFieldValue(page, c.field)) || null]))
      }))
    }),
    [cols, rows, handlers?.setNoteProperty]
  );
  const write = (fileId, colId, value) => {
    const col = state.columns.find((c) => c.id === colId);
    setError('');
    // A property that is a list stays a list: the cell's commas separate its
    // entries, whether or not the brackets were typed too (a leading [[link]]
    // is not such a bracket).
    const wasList = Array.isArray(getFieldValue(rows.find((page) => page.file.id === fileId), col.field));
    const entries = (value || '').trim().replace(/^\[(?!\[[^[\]]*\]\])(.*)\]$/, '$1').split(',').map((v) => v.trim()).filter(Boolean);
    const text = wasList && entries.length ? `[${entries.join(', ')}]` : value || '';
    Promise.resolve(handlers.setNoteProperty(fileId, col.field, text)).catch((err) => setError(`Couldn't save "${col.field}": ${err.message}`));
  };
  return (
    <div className="query-db-table">
      {error && <p className="db-note-error">{error}</p>}
      <DbTableView
        state={state}
        view={sort}
        onSort={(sortColumnId, sortDir) => setSort({ sortColumnId, sortDir })}
        updateRowValue={write}
        onOpenRow={(id) => handlers?.onOpenById?.(id)}
        onCreateOption={() => {}}
        handlers={handlers}
      />
    </div>
  );
}

export default QueryTable;
