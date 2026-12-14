import { useState } from 'react';

const PROJECT_ICONS = ['🎮', '🕹️', '👾', '🗺️', '⚔️', '🛡️', '🏰', '🐉', '🚀', '🪐', '🌌', '🤖', '🧩', '🎲', '🃏', '🏁', '🏎️', '⚽', '🌲', '🏝️', '🌋', '🏙️', '👻', '💀', '🔮', '🧪', '💎', '👑', '🔫', '🎵', '🐾', '🌱'];

// Create/edit form for a game project (name, icon, description).
function ProjectForm({ initial, existingNames, submitLabel, onSubmit, onCancel }) {
  const [name, setName] = useState(initial?.name || '');
  const [icon, setIcon] = useState(initial?.icon || PROJECT_ICONS[0]);
  const [description, setDescription] = useState(initial?.description || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const trimmed = name.trim();
  const taken = existingNames.some((n) => n.toLowerCase() === trimmed.toLowerCase() && n !== initial?.name);
  const invalid = /[\\/]/.test(trimmed);

  const submit = async (e) => {
    e.preventDefault();
    if (!trimmed || taken || invalid || busy) return;
    setBusy(true);
    setError('');
    try {
      await onSubmit({ name: trimmed, icon, description: description.trim() });
    } catch (err) {
      setError(err.message || 'Something went wrong.');
      setBusy(false);
    }
  };

  return (
    <form className="project-form" onSubmit={submit}>
      <label className="project-form-field">
        <span>Name</span>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="My game" maxLength={80} />
      </label>
      {taken && <p className="project-form-error">A project with that name already exists.</p>}
      {invalid && <p className="project-form-error">A name can't contain / or \.</p>}
      <div className="project-form-field">
        <span>Icon</span>
        <div className="project-icon-grid">
          {PROJECT_ICONS.map((i) => (
            <button type="button" key={i} className={`project-icon-option ${i === icon ? 'active' : ''}`} onClick={() => setIcon(i)} aria-label={`Icon ${i}`}>
              {i}
            </button>
          ))}
        </div>
      </div>
      <label className="project-form-field">
        <span>Description</span>
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder="One or two lines about the game" maxLength={300} />
      </label>
      {error && <p className="project-form-error">{error}</p>}
      <div className="project-form-actions">
        <button type="button" className="ws-btn" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="submit" className="ws-btn primary" disabled={!trimmed || taken || invalid || busy}>
          {busy ? 'Saving…' : submitLabel}
        </button>
      </div>
    </form>
  );
}

export { ProjectForm, PROJECT_ICONS };
