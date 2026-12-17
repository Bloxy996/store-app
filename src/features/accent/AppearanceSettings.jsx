import { ACCENT_PRESETS, DEFAULT_ACCENT } from './accentColor.js';
import { THEME_MODES } from '../theme/themeMode.js';

// Settings -> Appearance: theme mode and accent color.
function AppearanceSettings({ accent, onChange, themeMode, onThemeMode, showMentions, onShowMentions }) {
  return (
    <div className="appearance-settings">
      <div className="ui-label">Theme</div>
      <div className="segmented">
        {THEME_MODES.map((m) => (
          <button key={m} className={themeMode === m ? 'active' : ''} onClick={() => onThemeMode(m)}>
            {m === 'system' ? 'System' : m === 'light' ? 'Light' : 'Dark'}
          </button>
        ))}
      </div>
      <div className="ui-label">Accent color</div>
      <div className="accent-picker-swatches">
        {ACCENT_PRESETS.map((hex) => (
          <button
            key={hex}
            className={`accent-swatch ${accent.toLowerCase() === hex.toLowerCase() ? 'active' : ''}`}
            style={{ background: hex }}
            title={hex}
            aria-label={`Use accent color ${hex}`}
            onClick={() => onChange(hex)}
          />
        ))}
      </div>
      <label className="accent-picker-custom">
        Custom
        <input type="color" value={accent} onChange={(e) => onChange(e.target.value)} />
      </label>
      {accent !== DEFAULT_ACCENT && (
        <button className="ui-btn ghost" onClick={() => onChange(DEFAULT_ACCENT)}>
          Reset to default
        </button>
      )}
      <div className="ui-label">Notes</div>
      <label className="appearance-check">
        <input type="checkbox" checked={!!showMentions} onChange={(e) => onShowMentions(e.target.checked)} />
        List mentions under a note in reading view (linked and unlinked). The Details sidebar's Links tab always lists backlinks.
      </label>
    </div>
  );
}

export { AppearanceSettings };
