import { useEffect, useMemo, useState } from 'react';

import { IconCheckSquare, IconFile, IconSearch } from '../../components/icons.jsx';
import './noteTasks.css';

// Cross-note checkbox tasks (`- [ ]` in notes), distinct from the shared
// quick-capture task list on Home. Grouped by space, then source note.
function NoteTasksView({ spaces, tasks, indexing, ensureIndexed, onOpenNote, onToggleTask }) {
  const [scopeId, setScopeId] = useState('all');
  const [status, setStatus] = useState('open');
  const [query, setQuery] = useState('');

  useEffect(() => {
    ensureIndexed?.();
  }, [ensureIndexed]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tasks.filter((task) => {
      if (scopeId !== 'all' && task.scopeId !== scopeId) return false;
      if (status === 'open' && task.checked) return false;
      if (status === 'done' && !task.checked) return false;
      if (q && !`${task.text} ${task.fileName}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [tasks, scopeId, status, query]);

  const groups = useMemo(() => {
    const byScope = new Map();
    filtered.forEach((task) => {
      if (!byScope.has(task.scopeId)) byScope.set(task.scopeId, new Map());
      const byNote = byScope.get(task.scopeId);
      if (!byNote.has(task.fileId)) byNote.set(task.fileId, []);
      byNote.get(task.fileId).push(task);
    });
    return spaces
      .map((space) => {
        const notes = Array.from(byScope.get(space.id)?.entries() || [])
          .map(([fileId, rows]) => ({
            fileId,
            fileName: rows[0].fileName,
            rows: rows.sort((a, b) => Number(a.checked) - Number(b.checked) || a.lineIndex - b.lineIndex)
          }))
          .sort((a, b) => a.fileName.localeCompare(b.fileName));
        return { ...space, notes, count: notes.reduce((n, note) => n + note.rows.length, 0) };
      })
      .filter((space) => space.count);
  }, [filtered, spaces]);

  const openCount = tasks.filter((t) => !t.checked).length;
  const doneCount = tasks.length - openCount;

  return (
    <div className="note-tasks-page">
      <div className="note-tasks-inner">
        <div className="note-tasks-head">
          <div>
            <h1><IconCheckSquare size={24} /> Note tasks</h1>
            <p className="muted">Checkbox tasks gathered from notes across every space. Ticking one updates its source note.</p>
          </div>
          <div className="note-tasks-counts">
            <span>{openCount} open</span>
            <span>{doneCount} done</span>
          </div>
        </div>

        <div className="note-tasks-controls">
          <label className="note-tasks-search">
            <IconSearch size={14} />
            <input className="ui-input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search tasks or notes" />
          </label>
          <select className="ui-select" value={scopeId} onChange={(e) => setScopeId(e.target.value)} aria-label="Filter by space">
            <option value="all">Every space</option>
            {spaces.map((space) => (
              <option key={space.id} value={space.id}>{space.name}</option>
            ))}
          </select>
          <select className="ui-select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
            <option value="open">Open</option>
            <option value="done">Completed</option>
            <option value="all">Open and completed</option>
          </select>
        </div>

        {indexing?.building && (
          <p className="muted note-tasks-progress">Reading notes… {indexing.progress.loaded} of {indexing.progress.total}</p>
        )}

        {!groups.length ? (
          <div className="note-tasks-empty">
            <IconCheckSquare size={28} />
            <p>{tasks.length ? 'No tasks match these filters.' : 'No checkbox tasks found yet. Write `- [ ]` in a note and it appears here.'}</p>
          </div>
        ) : (
          groups.map((space) => (
            <section className="note-task-scope" key={space.id}>
              <h2>{space.name} <span>{space.count}</span></h2>
              {space.notes.map((note) => (
                <div className="note-task-note" key={note.fileId}>
                  <button className="note-task-file" onClick={() => onOpenNote(note.fileId)} title={`Open ${note.fileName}`}>
                    <IconFile size={14} />
                    {note.fileName}
                  </button>
                  <div className="note-task-rows">
                    {note.rows.map((task) => (
                      <label className={`note-task-row ${task.checked ? 'done' : ''}`} key={`${task.fileId}:${task.lineIndex}`}>
                        <input type="checkbox" checked={task.checked} onChange={() => onToggleTask(task)} />
                        <span className="note-task-text">{task.text || '(empty task)'}</span>
                        <span className="note-task-line">line {task.lineIndex + 1}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </section>
          ))
        )}
      </div>
    </div>
  );
}

export { NoteTasksView };
