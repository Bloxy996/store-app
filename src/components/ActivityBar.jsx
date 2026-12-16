import React from 'react';

import { IconMessage, IconBook, IconHome, IconLibrary, IconBraces, IconCommand, IconFilePlus, IconFolder, IconGraph, IconListTree, IconLoader, IconLogOut, IconRefresh, IconSearch, IconStar, IconTag, IconWrench, IconZap } from './icons.jsx';


// ---------------------------------------------------------------------------
// Activity bar — the thin left-most icon ribbon, mirroring Obsidian's icon
// strip. Switches which panel the side dock shows.
// ---------------------------------------------------------------------------
const ActivityBar = React.memo(function ActivityBar({ activeView, onSetView, onOpenGraph, onOpenAssetLibrary, onOpenHome, onOpenCodex, onOpenSparks, onOpenChat, onOpenCommandPalette, onSync, syncing, onChangeFolder, onSignOut, folderName }) {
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
        {item('explorer', IconFilePlus, 'Files')}
        {item('search', IconSearch, 'Search')}
        {item('toc', IconListTree, 'Outline')}
        {item('tags', IconTag, 'Tags')}
        {item('bookmarks', IconStar, 'Bookmarks')}
        {item('compile', IconBraces, 'Compile to XML')}
        {item('tools', IconWrench, 'Tools')}
        <button className="activity-btn" onClick={onOpenSparks} title="Sparks" aria-label="Sparks">
          <IconZap size={19} />
        </button>
        <button className="activity-btn" onClick={onOpenChat} title="Chat: ask your store" aria-label="Chat">
          <IconMessage size={19} />
        </button>
        <button className="activity-btn" onClick={onOpenCodex} title="Codex" aria-label="Codex">
          <IconBook size={19} />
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
        <button className="activity-btn" onClick={onChangeFolder} title={`store: ${folderName || ''} — change folder`}>
          <IconFolder size={18} />
        </button>
        <button className="activity-btn" onClick={onSignOut} title="Sign out">
          <IconLogOut size={18} />
        </button>
      </div>
    </div>
  );
});

export { ActivityBar };
