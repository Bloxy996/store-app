import { AppearanceSettings } from '../accent/AppearanceSettings.jsx';
import { ChatModelSettings } from '../chat/ChatModelSettings.jsx';
import { HelpPages } from '../help/HelpPages.jsx';
import { DrivesSettings } from './DrivesSettings.jsx';
import { FrontmatterSchemaSettings } from './FrontmatterSchemaSettings.jsx';
import { StorageSpacesSettings } from './StorageSpacesSettings.jsx';

const SECTIONS = [
  ['Settings', [['appearance', 'Appearance'], ['properties', 'Note properties'], ['chat', 'Chat model'], ['store', 'Store']]],
  ['Help', [['shortcuts', 'Shortcuts'], ['markdown', 'Markdown syntax'], ['features', 'Features']]]
];
const HELP_TABS = new Set(SECTIONS[1][1].map(([id]) => id));

// The Settings page (pseudo-file `__settings__`): app settings and Help in
// one place. `tab` is the open section; `store` is { folderName, onChangeFolder, spaces, drives }
// (`drives` is DrivesSettings' props, null without Google OAuth).
function SettingsView({ tab, onTab, appearance, schema, onSchema, store }) {
  return (
    <div className="settings-host">
      <div className="settings-page">
        <nav className="settings-nav" aria-label="Settings sections">
          {SECTIONS.map(([group, items]) => (
            <div className="settings-nav-group" key={group}>
              <div className="ui-label">{group}</div>
              {items.map(([id, label]) => (
                <button key={id} className={`settings-nav-item ${tab === id ? 'active' : ''}`} aria-current={tab === id ? 'page' : undefined} onClick={() => onTab(id)}>
                  {label}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="settings-body">
          {tab === 'appearance' && <AppearanceSettings {...appearance} />}
          {tab === 'properties' && <FrontmatterSchemaSettings schema={schema} onChange={onSchema} />}
          {tab === 'chat' && <ChatModelSettings />}
          {tab === 'store' && (
            <div className="settings-store">
              <div className="ui-label">Store folder</div>
              <div className="settings-store-row">
                <span>{store.folderName || 'None chosen'}</span>
                {store.onChangeFolder && (
                  <button className="ui-btn" onClick={store.onChangeFolder}>
                    Change folder
                  </button>
                )}
              </div>
              {store.spaces && <StorageSpacesSettings {...store.spaces} />}
              {store.drives && <DrivesSettings {...store.drives} />}
              <div className="ui-label">Phone</div>
              <p className="muted">
                To send sparks from the Store Sparks Android app, connect Google Drive or Apps Script storage, open
                that app and tap Link phone. It opens this site to confirm. After adding a drive, link the phone again.
                Phone sync is unavailable while the store uses only local storage.
              </p>
            </div>
          )}
          {HELP_TABS.has(tab) && <HelpPages tab={tab} />}
        </div>
      </div>
    </div>
  );
}

export { SettingsView };
