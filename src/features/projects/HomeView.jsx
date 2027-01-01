import { useState } from 'react';

import { IconEdit, IconOfflineAvailable, IconPlus, IconStar, IconTrash, IconZap } from '../../components/icons.jsx';
import { DRAFTS_SCOPE, GENERAL_SCOPE } from '../../lib/workspace.js';
import { ProjectForm } from './ProjectForm.jsx';
import { ProjectIcon } from './projectIcons.jsx';
import { TaskList } from './TaskList.jsx';
import './workspace.css';

// Home screen: the General space plus one card per game project.
function HomeView({ handlers }) {
  const ws = handlers.workspace;
  const [form, setForm] = useState(null); // null | 'new' | project id
  const sparkCount = handlers.sparksPage?.sparks.length || 0;
  const names = ws.projects.map((p) => p.name);
  const count = (id) => {
    const n = ws.countFiles(id);
    return `${n} file${n === 1 ? '' : 's'}`;
  };

  return (
    <div className="ws-page">
      <div className="ws-page-inner">
        <h1 className="ws-title">Home</h1>

        {handlers.taskList && <TaskList tasks={handlers.taskList} />}

        <h2 className="ws-section">General</h2>
        <div className="project-grid">
        <button className={`project-card general ${ws.scopeId === GENERAL_SCOPE ? 'current' : ''}`} onClick={() => ws.setScope(GENERAL_SCOPE)}>
          <span className="project-card-icon"><ProjectIcon icon="general" size={22} /></span>
          <span className="project-card-body">
            <span className="project-card-name">General</span>
            <span className="project-card-desc">Ideas, standards and process notes that apply to every game.</span>
            <span className="project-card-meta">{count(GENERAL_SCOPE)}</span>
          </span>
        </button>
        {ws.canEdit && (
          <button className={`project-card general ${ws.scopeId === DRAFTS_SCOPE ? 'current' : ''}`} onClick={() => ws.setScope(DRAFTS_SCOPE)}>
            <span className="project-card-icon"><ProjectIcon icon="drafts" size={22} /></span>
            <span className="project-card-body">
              <span className="project-card-name">Drafts</span>
              <span className="project-card-desc">Unfinished write-ups: too long for a spark, not settled enough for General or a game.</span>
              <span className="project-card-meta">{count(DRAFTS_SCOPE)}</span>
            </span>
          </button>
        )}
        <button className="project-card general" onClick={handlers.onOpenSparks}>
          <span className="project-card-icon"><IconZap size={22} /></span>
          <span className="project-card-body">
            <span className="project-card-name">Sparks</span>
            <span className="project-card-desc">Quick one-line captures and image sparks, filed by category.</span>
            <span className="project-card-meta">{sparkCount} spark{sparkCount === 1 ? '' : 's'}</span>
          </span>
        </button>
        </div>

        <div className="ws-section-row special-notes-head">
          <h2 className="ws-section">Special notes</h2>
          <button className="ws-btn" onClick={handlers.onCreateSpecialNote}>
            <IconPlus size={14} /> New note
          </button>
        </div>
        {handlers.specialHomeNotes?.length > 0 ? (
          <div className="special-note-list">
            {handlers.specialHomeNotes.map((f) => (
              <div key={f.id} className="special-note-row">
                <button className="special-note-open" onClick={() => handlers.onOpenById(f.id)} title={f.name}>
                  <span className="special-note-name">{f.name.replace(/\.md$/i, '')}</span>
                  <span className="special-note-flags">
                    {f.bookmarked && <span className="special-note-flag"><IconStar size={12} /> bookmarked</span>}
                    {f.offline && <span className="special-note-flag"><IconOfflineAvailable size={12} /> offline</span>}
                  </span>
                </button>
                <button className="icon-btn" title="Delete note" aria-label={`Delete ${f.name}`} onClick={() => handlers.onDeleteSpecialNote(f)}>
                  <IconTrash size={14} />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted ws-empty">Bookmark a note or make one available offline and it appears here and in the Sparks Android app.</p>
        )}

        <div className="ws-section-row">
          <h2 className="ws-section">Game projects</h2>
          {ws.canEdit && form !== 'new' && (
            <button className="ws-btn" onClick={() => setForm('new')}>
              <IconPlus size={14} /> New project
            </button>
          )}
        </div>
        {form === 'new' && (
          <ProjectForm
            existingNames={names}
            submitLabel="Create project"
            onCancel={() => setForm(null)}
            onSubmit={async (values) => {
              await ws.createProject(values);
              setForm(null);
            }}
          />
        )}
        {ws.projects.length === 0 && form !== 'new' && <p className="muted ws-empty">No game projects yet. A project keeps one game's notes, Codex, timelines and assets separate from General.</p>}
        <div className="project-grid">
          {ws.projects.map((p) =>
            form === p.id ? (
              <ProjectForm
                key={p.id}
                initial={{ name: p.name, icon: ws.meta(p.id).icon, description: ws.meta(p.id).description }}
                existingNames={names}
                submitLabel="Save"
                onCancel={() => setForm(null)}
                onSubmit={async (values) => {
                  await ws.updateProject(p.id, values);
                  setForm(null);
                }}
              />
            ) : (
              <div key={p.id} className={`project-card ${ws.scopeId === p.id ? 'current' : ''}`}>
                <button className="project-card-open" onClick={() => ws.setScope(p.id)}>
                  <span className="project-card-icon"><ProjectIcon icon={ws.meta(p.id).icon} size={22} /></span>
                  <span className="project-card-body">
                    <span className="project-card-name">{p.name}</span>
                    {ws.meta(p.id).description && <span className="project-card-desc">{ws.meta(p.id).description}</span>}
                    <span className="project-card-meta">{count(p.id)}</span>
                  </span>
                </button>
                {ws.canEdit && (
                  <span className="project-card-actions">
                    <button className="icon-btn" title="Edit project" aria-label={`Edit ${p.name}`} onClick={() => setForm(p.id)}>
                      <IconEdit size={14} />
                    </button>
                    <button className="icon-btn" title="Delete project" aria-label={`Delete ${p.name}`} onClick={() => ws.deleteProject(p.id)}>
                      <IconTrash size={14} />
                    </button>
                  </span>
                )}
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}

export { HomeView };
