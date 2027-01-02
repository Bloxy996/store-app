import { useMemo, useState } from 'react';

import { IconPlus, IconTrash } from '../../components/icons.jsx';

// The shared checkbox task list on Home. Storage and sync live in
// hooks/useTasks.js; this view only adds, checks and deletes rows.
function TaskList({ tasks, compact = false }) {
  const [text, setText] = useState('');
  const [tag, setTag] = useState('');
  const [adding, setAdding] = useState(false);
  const rows = useMemo(
    () => [...tasks.visibleTasks].sort((a, b) => Number(a.done) - Number(b.done) || a.createdAt - b.createdAt),
    [tasks.visibleTasks]
  );
  const openCount = rows.filter((task) => !task.done).length;

  const submit = async (event) => {
    event.preventDefault();
    if (!text.trim() || adding) return;
    setAdding(true);
    try {
      await tasks.addTask(text, tag);
      setText('');
      setTag('');
    } catch {
      // useTasks surfaces the error; keep the draft so nothing typed is lost.
    } finally {
      setAdding(false);
    }
  };

  return (
    <section className={`task-list ${compact ? 'compact' : ''}`} aria-label="Shared tasks">
      {!compact && (
        <div className="task-list-head">
          <h2 className="ws-section">Shared tasks</h2>
          <span className="task-list-count">{openCount} open</span>
        </div>
      )}
      <form className="task-add" onSubmit={submit}>
        <input className="ui-input task-add-text" value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a task…" aria-label="Task" />
        <input className="ui-input task-add-tag" value={tag} onChange={(e) => setTag(e.target.value.replace(/,/g, ''))} placeholder="Tag (optional)" aria-label="Tag (optional)" />
        <button className="ui-btn task-add-btn" type="submit" disabled={!text.trim() || adding} title="Add task">
          <IconPlus size={14} /> Add
        </button>
      </form>
      {tasks.error && <p className="task-list-error">{tasks.error}</p>}
      {!tasks.loaded ? (
        <p className="muted task-list-empty">Loading tasks…</p>
      ) : rows.length === 0 ? (
        <p className="muted task-list-empty">No tasks yet. Tasks added here sync with the Sparks Android app.</p>
      ) : (
        <div className="task-rows">
          {rows.map((task) => (
            <div key={task.id} className={`task-row ${task.done ? 'done' : ''}`}>
              <label className="task-check">
                <input type="checkbox" checked={task.done} onChange={(e) => tasks.setTaskDone(task.id, e.target.checked)} />
                <span className="task-text">{task.text}</span>
                {task.tag && <span className="task-tag">{task.tag}</span>}
              </label>
              <button className="icon-btn task-delete" title="Delete task" aria-label={`Delete ${task.text}`} onClick={() => tasks.deleteTask(task.id)}>
                <IconTrash size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export { TaskList };
