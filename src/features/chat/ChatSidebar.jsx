import { useEffect, useMemo, useRef, useState } from 'react';

import { IconChevronDown, IconChevronRight, IconEdit, IconFile, IconFolder, IconTrash, IconX, IconZap } from '../../components/icons.jsx';
import { resolveScope, setTick } from './chatScope.js';

// One row of the scope tree and, when open, the rows under it.
function ScopeNode({ node, depth, state, open, onToggleOpen, onTick }) {
  const r = state.get(node.key);
  const boxRef = useRef(null);
  useEffect(() => {
    if (boxRef.current) boxRef.current.indeterminate = r.mixed;
  }, [r.mixed]);
  const isOpen = open.has(node.key);
  const Icon = node.kind === 'note' ? IconFile : node.kind === 'folder' ? IconFolder : node.kind === 'category' ? IconZap : null;
  return (
    <>
      <div className={`chat-scope-row ${node.kind}`} style={{ paddingLeft: 4 + depth * 14 }}>
        {node.children.length ? (
          <button className="chat-scope-twist" onClick={() => onToggleOpen(node.key)} aria-label={isOpen ? 'Collapse' : 'Expand'}>
            {isOpen ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}
          </button>
        ) : (
          <span className="chat-scope-twist" />
        )}
        <label className="chat-scope-label">
          <input ref={boxRef} type="checkbox" checked={r.on && !r.mixed} onChange={() => onTick(node, !(r.on && !r.mixed))} />
          {Icon && <Icon size={12} />}
          <span className="chat-scope-name">{node.label}</span>
        </label>
        {node.kind !== 'note' && <span className="chat-scope-count">{r.picked === node.count ? node.count : `${r.picked}/${node.count}`}</span>}
      </div>
      {isOpen && node.children.map((c) => <ScopeNode key={c.key} node={c} depth={depth + 1} state={state} open={open} onToggleOpen={onToggleOpen} onTick={onTick} />)}
    </>
  );
}

function ScopeTab({ roots, ticks, onTicks }) {
  const [open, setOpen] = useState(() => new Set(roots.map((r) => r.key)));
  const state = useMemo(() => resolveScope(roots, ticks), [roots, ticks]);
  const toggleOpen = (key) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  return (
    <div className="chat-side-body">
      <p className="muted chat-hint">Chat searches ticked notes and sparks and can look up ticked media. Use @ to include an unticked file or spark category for this question.</p>
      <div className="chat-scope-actions">
        <button className="ui-btn ghost" onClick={() => onTicks({})}>All</button>
        <button className="ui-btn ghost" onClick={() => onTicks(Object.fromEntries(roots.map((r) => [r.key, false])))}>None</button>
      </div>
      <div className="chat-scope-tree">
        {roots.map((r) => (
          <ScopeNode key={r.key} node={r} depth={0} state={state} open={open} onToggleOpen={toggleOpen} onTick={(node, value) => onTicks(setTick(ticks, node, value))} />
        ))}
      </div>
    </div>
  );
}

// Saved conversations, newest first: open, rename, delete.
function ChatsTab({ chats, currentId, onOpen, onRename, onDelete }) {
  const [editing, setEditing] = useState(null); // { id, title } while a name is being changed
  const [error, setError] = useState('');
  const attempt = (work) => {
    setError('');
    Promise.resolve(work()).catch((err) => setError(err.message || 'That did not work.'));
  };
  const finish = () => {
    const { id, title } = editing;
    setEditing(null);
    const clean = title.trim();
    if (clean && clean !== chats.find((c) => c.id === id)?.title) attempt(() => onRename(id, clean));
  };
  return (
    <div className="chat-side-body">
      <p className="muted chat-hint">Every conversation is saved to your Drive after each reply. Type @ in a question to reference one.</p>
      {error && <div className="chat-result error">{error}</div>}
      {!chats.length && <p className="muted chat-hint">No saved chats yet.</p>}
      {chats.map((c) => (
        <div key={c.id} className={`chat-saved-row ${c.id === currentId ? 'active' : ''}`}>
          {editing?.id === c.id ? (
            <input
              className="ui-input chat-saved-input"
              autoFocus
              value={editing.title}
              aria-label="Chat name"
              onChange={(e) => setEditing({ id: c.id, title: e.target.value })}
              onBlur={finish}
              onKeyDown={(e) => {
                if (e.key === 'Enter') finish();
                if (e.key === 'Escape') setEditing(null);
              }}
            />
          ) : (
            <button className="chat-saved-open" onClick={() => attempt(() => onOpen(c))} title="Open this chat">
              <span className="chat-saved-title">{c.title}</span>
              <span className="chat-saved-date">{c.modifiedTime ? new Date(c.modifiedTime).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : ''}</span>
            </button>
          )}
          <button className="ui-btn ghost chat-saved-act" onClick={() => setEditing({ id: c.id, title: c.title })} aria-label="Rename chat" title="Rename"><IconEdit size={13} /></button>
          <button className="ui-btn ghost chat-saved-act" onClick={() => attempt(() => onDelete(c))} aria-label="Delete chat" title="Delete (goes to Drive's bin)"><IconTrash size={13} /></button>
        </div>
      ))}
    </div>
  );
}

// The panel beside the conversation: saved chats and what the chat may read.
function ChatSidebar({ tab, onTab, onClose, roots, ticks, onTicks, chats, currentChatId, onOpenChat, onRenameChat, onDeleteChat }) {
  return (
    <aside className="chat-side">
      <div className="chat-side-tabs">
        <button className={`chat-side-tab ${tab === 'chats' ? 'active' : ''}`} onClick={() => onTab('chats')}>Chats</button>
        <button className={`chat-side-tab ${tab === 'scope' ? 'active' : ''}`} onClick={() => onTab('scope')}>Scope</button>
        <button className="ui-btn ghost chat-side-close" onClick={onClose} aria-label="Close panel"><IconX size={14} /></button>
      </div>
      {tab === 'chats' ? <ChatsTab chats={chats} currentId={currentChatId} onOpen={onOpenChat} onRename={onRenameChat} onDelete={onDeleteChat} /> : <ScopeTab roots={roots} ticks={ticks} onTicks={onTicks} />}
    </aside>
  );
}

export { ChatSidebar };
