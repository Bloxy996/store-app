import { useRef, useState } from 'react';

import { IconCheck, IconChevronsUpDown, IconLayoutGrid, IconPlus } from '../../components/icons.jsx';
import { useClickOutside } from '../../hooks/useClickOutside.js';
import { DRAFTS_SCOPE, GENERAL_SCOPE } from '../../lib/workspace.js';
import { ProjectIcon } from './projectIcons.jsx';
import './workspace.css';

// Top of the side dock: picks General, Drafts or one game project.
function ScopeSwitcher({ ws, onOpenHome }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useClickOutside([ref], () => setOpen(false));
  const current = ws.projects.find((p) => p.id === ws.scopeId);
  const pick = (id) => {
    setOpen(false);
    ws.setScope(id);
  };
  const row = (id, icon, name) => (
    <button key={id} className="menu-item scope-item" onClick={() => pick(id)}>
      <span className="scope-icon"><ProjectIcon icon={icon} size={15} /></span>
      <span className="scope-name">{name}</span>
      {ws.scopeId === id && <IconCheck size={14} />}
    </button>
  );
  return (
    <div className="scope-switcher" ref={ref}>
      <button className="scope-button" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} title="Switch between General, Drafts and game projects">
        <span className="scope-icon"><ProjectIcon icon={current ? ws.meta(current.id).icon : ws.scopeId === DRAFTS_SCOPE ? 'drafts' : 'general'} size={16} /></span>
        <span className="scope-name">{current ? current.name : ws.scopeName}</span>
        <IconChevronsUpDown size={14} />
      </button>
      {open && (
        <div className="scope-menu" role="menu">
          {row(GENERAL_SCOPE, 'general', 'General')}
          {ws.canEdit && row(DRAFTS_SCOPE, 'drafts', 'Drafts')}
          {ws.projects.length > 0 && <div className="scope-sep" />}
          {ws.projects.map((p) => row(p.id, ws.meta(p.id).icon, p.name))}
          <div className="scope-sep" />
          <button
            className="menu-item scope-item"
            onClick={() => {
              setOpen(false);
              onOpenHome();
            }}
          >
            <span className="scope-icon"><IconLayoutGrid size={14} /></span>
            <span className="scope-name">Home and projects</span>
          </button>
          {ws.canEdit && (
            <button
              className="menu-item scope-item"
              onClick={() => {
                setOpen(false);
                onOpenHome();
              }}
            >
              <span className="scope-icon"><IconPlus size={14} /></span>
              <span className="scope-name">New project…</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export { ScopeSwitcher };
