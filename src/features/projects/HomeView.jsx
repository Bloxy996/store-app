import { useEffect, useMemo, useState } from 'react';

import { IconEdit, IconOfflineAvailable, IconPlus, IconStar, IconTrash, IconZap } from '../../components/icons.jsx';
import { sparkMediaKind } from '../../lib/sparkStore.js';
import { DRAFTS_SCOPE, GENERAL_SCOPE } from '../../lib/workspace.js';
import { SparkCaptureForm } from '../sparks/SparkCaptureForm.jsx';
import { ProjectForm } from './ProjectForm.jsx';
import { ProjectIcon } from './projectIcons.jsx';
import { TaskList } from './TaskList.jsx';
import './workspace.css';

const HOME_WIDGETS_KEY = 'store-home-widgets';
const HOME_WIDGETS_EVENT = 'store-home-widgets-changed';
const HOME_WIDGETS = [
  ['capture', 'Capture spark'],
  ['recent', 'Recent sparks'],
  ['tasks', 'Shared tasks'],
  ['notes', 'Special notes'],
  ['spaces', 'Spaces']
];
const DEFAULT_ORDER = HOME_WIDGETS.map(([id]) => id);

function loadHomeWidgets() {
  try {
    const saved = JSON.parse(localStorage.getItem(HOME_WIDGETS_KEY) || '{}');
    const order = [
      ...(Array.isArray(saved.order) ? saved.order.filter((id) => DEFAULT_ORDER.includes(id)) : []),
      ...DEFAULT_ORDER.filter((id) => !(Array.isArray(saved.order) && saved.order.includes(id)))
    ];
    return { order, hidden: Array.isArray(saved.hidden) ? saved.hidden.filter((id) => DEFAULT_ORDER.includes(id)) : [] };
  } catch {
    return { order: DEFAULT_ORDER, hidden: [] };
  }
}

function HomeWidget({ title, editing, first, last, onMove, onHide, actions, children }) {
  return (
    <section className="home-widget">
      <div className="home-widget-head">
        <h2 className="ws-section">{title}</h2>
        <div className="home-widget-actions">
          {editing ? (
            <>
              <button className="ws-btn home-widget-control" disabled={first} onClick={() => onMove(-1)} aria-label={`Move ${title} up`}>↑</button>
              <button className="ws-btn home-widget-control" disabled={last} onClick={() => onMove(1)} aria-label={`Move ${title} down`}>↓</button>
              <button className="ws-btn home-widget-control" onClick={onHide}>Hide</button>
            </>
          ) : actions}
        </div>
      </div>
      {children}
    </section>
  );
}

function recentTime(time) {
  const minutes = Math.max(0, Math.floor((Date.now() - time) / 60000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

function RecentSparksWidget({ handlers }) {
  const [mode, setMode] = useState('recent');
  const sparksPage = handlers.sparksPage;
  const rows = useMemo(() => {
    const sorted = [...(sparksPage?.sparks || [])].sort((a, b) => b.createdAt - a.createdAt);
    return (mode === 'inbox' ? sorted.filter((spark) => spark.untriaged) : sorted).slice(0, 7);
  }, [sparksPage?.sparks, mode]);

  return (
    <>
      <div className="home-spark-tabs" role="tablist" aria-label="Spark rows">
        <button className={`home-spark-tab ${mode === 'recent' ? 'active' : ''}`} onClick={() => setMode('recent')}>Recent</button>
        <button className={`home-spark-tab ${mode === 'inbox' ? 'active' : ''}`} onClick={() => setMode('inbox')}>Untriaged</button>
      </div>
      {!sparksPage?.loaded ? (
        <p className="muted ws-empty">Loading sparks…</p>
      ) : rows.length === 0 ? (
        <p className="muted ws-empty">{mode === 'inbox' ? 'The spark inbox is empty.' : 'No sparks yet. Capture one above.'}</p>
      ) : (
        <div className="home-spark-list">
          {rows.map((spark) => {
            const mediaCount = (spark.imageFileIds?.length || 0) + (spark.audioFileIds?.length || 0) + (spark.videoFileIds?.length || 0);
            const kind = sparkMediaKind(spark);
            return (
              <button key={spark.id} className="home-spark-row" onClick={() => handlers.onShowSpark ? handlers.onShowSpark({ id: spark.id }) : handlers.onOpenSparks()}>
                <span className="home-spark-text">{spark.text || `${kind || 'Media'} spark`}</span>
                <span className="home-spark-meta">
                  {recentTime(spark.createdAt)} · {spark.category || 'Inbox'}
                  {mediaCount > 0 && ` · ${mediaCount} ${kind}${mediaCount === 1 ? '' : 's'}`}
                  {spark.untriaged && ' · untriaged'}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

// Home screen: a small configurable widget area. The first widgets are
// spark capture/review plus the already-shared tasks and special notes;
// Spaces keeps General, Drafts, Sparks and game projects one tap away.
function HomeView({ handlers }) {
  const ws = handlers.workspace;
  const [form, setForm] = useState(null); // null | 'new' | project id
  const [editingWidgets, setEditingWidgets] = useState(false);
  const [widgetConfig, setWidgetConfig] = useState(loadHomeWidgets);
  useEffect(() => {
    const widgetsChanged = (event) => setWidgetConfig(event.detail || loadHomeWidgets());
    const storageChanged = (event) => {
      if (event.key === HOME_WIDGETS_KEY) setWidgetConfig(loadHomeWidgets());
    };
    window.addEventListener(HOME_WIDGETS_EVENT, widgetsChanged);
    window.addEventListener('storage', storageChanged);
    return () => {
      window.removeEventListener(HOME_WIDGETS_EVENT, widgetsChanged);
      window.removeEventListener('storage', storageChanged);
    };
  }, []);
  const sparkCount = handlers.sparksPage?.sparks.length || 0;
  const names = ws.projects.map((p) => p.name);
  const count = (id) => {
    const n = ws.countFiles(id);
    return `${n} file${n === 1 ? '' : 's'}`;
  };
  const saveWidgets = (next) => {
    localStorage.setItem(HOME_WIDGETS_KEY, JSON.stringify(next));
    setWidgetConfig(next);
    window.dispatchEvent(new CustomEvent(HOME_WIDGETS_EVENT, { detail: next }));
  };
  const moveWidget = (id, direction) => {
    const current = loadHomeWidgets();
    const order = [...current.order];
    const visible = order.filter((item) => !current.hidden.includes(item));
    const at = visible.indexOf(id);
    const other = visible[at + direction];
    if (at < 0 || !other) return;
    const firstAt = order.indexOf(id);
    const otherAt = order.indexOf(other);
    [order[firstAt], order[otherAt]] = [order[otherAt], order[firstAt]];
    saveWidgets({ ...current, order });
  };
  const setWidgetHidden = (id, hidden) => {
    const current = loadHomeWidgets();
    saveWidgets({
      ...current,
      hidden: hidden ? [...new Set([...current.hidden, id])] : current.hidden.filter((item) => item !== id)
    });
  };

  const visibleWidgets = widgetConfig.order.filter((id) => !widgetConfig.hidden.includes(id));
  const hiddenWidgets = widgetConfig.order.filter((id) => widgetConfig.hidden.includes(id));
  const widgetTitle = (id) => HOME_WIDGETS.find(([key]) => key === id)?.[1] || id;

  const specialNotes = (
    <>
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
    </>
  );

  const spaces = (
    <>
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

      {ws.projects.length === 0 && form !== 'new' && <p className="muted ws-empty">No game projects yet. A project keeps one game's notes, Codex, timelines and assets separate from General.</p>}
      <div className="project-grid home-project-grid">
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
    </>
  );

  const capture = handlers.sparksPage ? (
    <SparkCaptureForm
      sparks={handlers.sparksPage.sparks}
      filesMeta={handlers.sparksPage.filesMeta}
      getBody={handlers.sparksPage.getBody}
      busy={!handlers.sparksPage.loaded}
      canAttachImages={!!handlers.sparksPage.uploadSparkImages}
      suggestSimilar={handlers.sparksPage.similarity?.suggestSimilar}
      onSubmit={handlers.sparksPage.addSparkCapture}
    />
  ) : null;

  const bodies = {
    capture,
    recent: <RecentSparksWidget handlers={handlers} />,
    tasks: handlers.taskList && <TaskList tasks={handlers.taskList} compact />,
    notes: specialNotes,
    spaces
  };
  const actions = {
    recent: <button className="ws-btn" onClick={handlers.onOpenSparks}>Open Sparks</button>,
    notes: <button className="ws-btn" onClick={handlers.onCreateSpecialNote}><IconPlus size={14} /> New note</button>,
    spaces: ws.canEdit && form !== 'new' ? <button className="ws-btn" onClick={() => setForm('new')}><IconPlus size={14} /> New project</button> : null
  };

  return (
    <div className="ws-page">
      <div className="ws-page-inner home-widgets-page">
        <div className="home-title-row">
          <h1 className="ws-title">Home</h1>
          <button className="ws-btn" onClick={() => setEditingWidgets((editing) => !editing)}>{editingWidgets ? 'Done' : 'Customize'}</button>
        </div>

        {visibleWidgets.map((id, index) => (
          <HomeWidget
            key={id}
            title={widgetTitle(id)}
            editing={editingWidgets}
            first={index === 0}
            last={index === visibleWidgets.length - 1}
            onMove={(direction) => moveWidget(id, direction)}
            onHide={() => setWidgetHidden(id, true)}
            actions={actions[id]}
          >
            {bodies[id]}
          </HomeWidget>
        ))}

        {editingWidgets && hiddenWidgets.length > 0 && (
          <div className="home-hidden-widgets">
            <span className="muted">Hidden:</span>
            {hiddenWidgets.map((id) => (
              <button key={id} className="ws-btn" onClick={() => setWidgetHidden(id, false)}>Show {widgetTitle(id)}</button>
            ))}
          </div>
        )}
        {visibleWidgets.length === 0 && <p className="muted ws-empty">Every Home widget is hidden. Use Customize to bring one back.</p>}
      </div>
    </div>
  );
}

export { HomeView };
