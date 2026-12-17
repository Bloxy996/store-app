import { useEffect, useRef } from 'react';

import { IconX } from '../../components/icons.jsx';
import { AppearanceSettings } from '../accent/AppearanceSettings.jsx';
import { ChatModelSettings } from '../chat/ChatModelSettings.jsx';
import { FrontmatterSchemaSettings } from './FrontmatterSchemaSettings.jsx';

const TABS = [
  ['appearance', 'Appearance'],
  ['properties', 'Note properties'],
  ['chat', 'Chat model'],
  ['store', 'Store']
];

// The one place for app settings. `tab` is the open section; `store` is
// { folderName, onChangeFolder }.
function SettingsModal({ tab, onTab, onClose, appearance, schema, onSchema, store }) {
  // Take keyboard focus on open, so Tab starts inside Settings and not on
  // whatever page control opened it.
  const boxRef = useRef(null);
  useEffect(() => boxRef.current?.focus(), []);
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        ref={boxRef}
        tabIndex={-1}
        role="dialog"
        aria-label="Settings"
        className="modal help-modal settings-modal"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <div className="help-modal-header">
          <h3>Settings</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close settings">
            <IconX size={16} />
          </button>
        </div>
        <div className="help-modal-tabs">
          {TABS.map(([id, label]) => (
            <button key={id} className={`help-tab ${tab === id ? 'active' : ''}`} onClick={() => onTab(id)}>
              {label}
            </button>
          ))}
        </div>
        <div className="help-modal-body">
          {tab === 'appearance' && <AppearanceSettings {...appearance} />}
          {tab === 'properties' && <FrontmatterSchemaSettings schema={schema} onChange={onSchema} />}
          {tab === 'chat' && <ChatModelSettings />}
          {tab === 'store' && (
            <div className="settings-store">
              <div className="ui-label">Store folder</div>
              <div className="settings-store-row">
                <span>{store.folderName || 'None chosen'}</span>
                <button className="ui-btn" onClick={store.onChangeFolder}>
                  Change folder
                </button>
              </div>
              <div className="ui-label">Phone</div>
              <p className="muted">
                To send sparks from the Store Sparks Android app, open that app and tap Link phone. It opens this site
                to confirm.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export { SettingsModal };
