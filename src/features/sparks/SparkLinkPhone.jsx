import { useState } from 'react';

import { IconZap } from '../../components/icons.jsx';

// `?link=phone` — opened by the Android companion's "Link phone" button.
// Shows one button that hands the companion its key (useSparks.linkPhone).
const LINK_PHONE = new URLSearchParams(window.location.search).get('link') === 'phone';

// Asks for the key, then opens the storesparks:// address. The address is
// also left as a link: a browser may refuse to follow it without a tap.
function LinkPhoneButton({ linkPhone, disabled, className = 'ui-btn' }) {
  const [state, setState] = useState({ busy: false, url: '', error: '' });
  if (state.url) {
    return (
      <a className={className} href={state.url}>
        Open Store Sparks to finish
      </a>
    );
  }
  return (
    <>
      <button
        className={className}
        disabled={disabled || state.busy}
        title="Lets the Android app's floating panel save sparks to this store"
        onClick={async () => {
          setState({ busy: true, url: '', error: '' });
          try {
            const url = await linkPhone();
            setState({ busy: false, url, error: '' });
            window.location.href = url;
          } catch (err) {
            setState({ busy: false, url: '', error: err.message || 'Could not link the phone.' });
          }
        }}
      >
        {state.busy ? 'Linking…' : 'Link phone'}
      </button>
      {state.error && <span className="small" style={{ color: 'var(--danger)' }}>{state.error}</span>}
    </>
  );
}

function SparkLinkPhone({ linkPhone, loaded }) {
  return (
    <div className="spark-embed spark-link-phone">
      <div className="spark-embed-head">
        <IconZap size={14} />
        <strong>Link this phone</strong>
      </div>
      <p className="muted small">
        The Store Sparks floating panel saves straight to this store. Linking gives the app on this phone a key for that; signing out here
        cancels it.
      </p>
      <LinkPhoneButton linkPhone={linkPhone} disabled={!loaded} className="btn-primary" />
      {!loaded && <div className="muted small">Loading your sparks…</div>}
    </div>
  );
}

export { LINK_PHONE, SparkLinkPhone };
