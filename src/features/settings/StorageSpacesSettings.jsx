import { useState } from 'react';

// Settings → Store → storage spaces. Local IndexedDB storage is the default;
// Google OAuth and Apps Script connections are attached only when the user
// asks for them here. Picking a folder switches the whole store to that space.
function StorageSpacesSettings({ activeType, authReady, googleConnected, proxyConnected, onUseLocal, onConnectGoogle, onPickGoogleFolder, onConnectProxy }) {
  const [showProxyForm, setShowProxyForm] = useState(false);
  const [proxyUrl, setProxyUrl] = useState(() => localStorage.getItem('vault_proxy_url_draft') || '');
  const [proxySecret, setProxySecret] = useState('');

  const submitProxy = (event) => {
    event.preventDefault();
    if (!proxyUrl.trim() || !proxySecret.trim()) return;
    localStorage.setItem('vault_proxy_url_draft', proxyUrl.trim());
    setProxySecret('');
    onConnectProxy(proxyUrl.trim(), proxySecret.trim());
  };

  return (
    <>
      <div className="ui-label">Drives</div>
      <p className="muted">
        Store keeps everything in this browser until you connect a Google Drive here. Connect with Google OAuth,
        or with an Apps Script proxy deployment, whenever you want cloud storage. Switching spaces does not copy
        files between them.
      </p>
      <div className="settings-store-row">
        <span>Local storage {activeType === 'local' && '(current)'}</span>
        <button className="ui-btn" disabled={activeType === 'local'} onClick={onUseLocal}>
          Use local
        </button>
      </div>
      <div className="settings-store-row">
        <span>Google Drive {activeType === 'google' && '(current)'}</span>
        <span>
          {googleConnected ? (
            <button className="ui-btn" onClick={onPickGoogleFolder}>
              Choose Drive folder
            </button>
          ) : (
            <button className="ui-btn" disabled={!authReady} onClick={onConnectGoogle}>
              {authReady ? 'Connect with Google' : 'Loading…'}
            </button>
          )}
        </span>
      </div>
      <div className="settings-store-row">
        <span>Apps Script Drive {activeType === 'proxy' && '(current)'}</span>
        <span>
          {proxyConnected ? (
            <button className="ui-btn" onClick={() => onConnectProxy()}>
              Choose Drive folder
            </button>
          ) : !showProxyForm ? (
            <button className="ui-btn" onClick={() => setShowProxyForm(true)}>
              Connect Apps Script
            </button>
          ) : null}
        </span>
      </div>
      {!proxyConnected && showProxyForm && (
        <form className="proxy-form" onSubmit={submitProxy}>
          <input className="ui-input" type="url" placeholder="Apps Script Web App URL" value={proxyUrl} onChange={(e) => setProxyUrl(e.target.value)} required />
          <input className="ui-input" type="password" placeholder="Shared secret" value={proxySecret} onChange={(e) => setProxySecret(e.target.value)} required />
          <button type="submit" className="ui-btn">
            Connect and choose folder
          </button>
        </form>
      )}
    </>
  );
}

export { StorageSpacesSettings };
