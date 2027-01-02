import React from 'react';

import { IconAudio, IconTimeline, IconMessage, IconBook, IconHome, IconCheckSquare, IconImage, IconLibrary, IconCommand, IconFilePlus, IconGraph, IconLoader, IconLogOut, IconRefresh, IconWrench, IconZap } from './icons.jsx';


// ---------------------------------------------------------------------------
// Activity bar — the thin left-most icon ribbon, mirroring Obsidian's icon
// strip. Opens the side dock (whose own tabs switch between files, search,
// tags and bookmarks), Import / Export, and the full-page views.
// ---------------------------------------------------------------------------
const ActivityBar = React.memo(function ActivityBar({ activeView, onSetView, onOpenGraph, onOpenAssetLibrary, onOpenHome, onOpenNoteTasks, onOpenCodex, onOpenTimeline, onOpenSparks, onOpenChat, onOpenSegments, onOpenImageUtility, onOpenCommandPalette, onSync, syncing, onSignOut }) {
  const item = (view, Icon, label, extra) => (
    <button
      className={`activity-btn ${activeView === view ? 'active' : ''}`}
      onClick={() => onSetView(view)}
      title={label}
      aria-label={label}
    >
      <Icon size={19} />
      {extra}
    </button>
  );
  return (
    <div className="activity-bar">
      <div className="activity-bar-top">
        <button className="activity-btn" onClick={onOpenHome} title="Home and projects" aria-label="Home and projects">
          <IconHome size={19} />
        </button>
        <button
          className={`activity-btn ${activeView !== 'tools' ? 'active' : ''}`}
          onClick={() => onSetView(activeView === 'tools' ? 'explorer' : activeView)}
          title="Files, search, tags, bookmarks"
          aria-label="Files"
        >
          <IconFilePlus size={19} />
        </button>
        {item('tools', IconWrench, 'Import / Export')}
        <button className="activity-btn" onClick={onOpenNoteTasks} title="Note tasks" aria-label="Note tasks">
          <IconCheckSquare size={19} />
        </button>
        <button className="activity-btn" onClick={onOpenSparks} title="Sparks" aria-label="Sparks">
          <IconZap size={19} />
        </button>
        <button className="activity-btn" onClick={onOpenImageUtility} title="Image utility" aria-label="Image utility">
          <IconImage size={19} />
        </button>
        <button className="activity-btn" onClick={onOpenChat} title="Chat: ask your store" aria-label="Chat">
          <IconMessage size={19} />
        </button>
        <button className="activity-btn" onClick={onOpenSegments} title="Music segments" aria-label="Music segments">
          <IconAudio size={19} />
        </button>
        <button className="activity-btn" onClick={onOpenCodex} title="Codex" aria-label="Codex">
          <IconBook size={19} />
        </button>
        <button className="activity-btn" onClick={onOpenTimeline} title="Timeline" aria-label="Timeline">
          <IconTimeline size={19} />
        </button>
        <button className="activity-btn" onClick={onOpenAssetLibrary} title="Asset library" aria-label="Asset library">
          <IconLibrary size={19} />
        </button>
        <button className="activity-btn" onClick={onOpenGraph} title="Graph view" aria-label="Graph view">
          <IconGraph size={19} />
        </button>
      </div>
      <div className="activity-bar-bottom">
        <button className="activity-btn" onClick={onOpenCommandPalette} title="Command palette (⌘K)">
          <IconCommand size={18} />
        </button>
        <button className="activity-btn" onClick={onSync} title="Sync store" disabled={syncing}>
          {syncing ? <IconLoader size={18} /> : <IconRefresh size={18} />}
        </button>
        {onSignOut && (
          <button className="activity-btn" onClick={onSignOut} title="Sign out">
            <IconLogOut size={18} />
          </button>
        )}
      </div>
    </div>
  );
});

export { ActivityBar };
