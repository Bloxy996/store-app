import { useEffect, useMemo, useState } from 'react';

import { IconZap } from '../../components/icons.jsx';
import { isProxy } from '../../lib/driveApi.js';
import { SHARED_SCREENSHOT, takeShared } from '../../lib/sharedScreenshot.js';
import { CaptureReport, SparkCaptureForm } from './SparkCaptureForm.jsx';
import { SparkFinder } from './SparkFinder.jsx';

// `?embed=spark` — the compact capture sheet the Android companion opens
// over whatever app you're in (a partial Chrome Custom Tab, see
// android/README.md). Same form, session and vault as the full app; just
// no workspace around it. `storesparks://` links are handled by the
// companion's SparkCaptureActivity, which closes the sheet / opens the app.
const EMBED_SPARK = new URLSearchParams(window.location.search).get('embed') === 'spark';

// Opened by sharing a picture, audio, a video or text to the installed app (lib/sharedScreenshot.js)
// rather than by the companion: there is no sheet to close, so both ways
// out lead to the full app.
function leave(host) {
  if (SHARED_SCREENSHOT) {
    window.location.href = import.meta.env.BASE_URL;
    return;
  }
  window.location.href = `storesparks://${host}`;
  // No companion app (desktop, not installed): fall back to the full app.
  if (host === 'open') setTimeout(() => { window.location.href = import.meta.env.BASE_URL; }, 1500);
}

function SparkQuickCapture({ token, sparks, loaded, busy, error, filesMeta, getBody, onSubmit, suggestSimilar, saveSparks, deleteSpark }) {
  const [mode, setMode] = useState(new URLSearchParams(window.location.search).get('mode') === 'find' ? 'find' : 'add'); // 'add' | 'find'
  const [shared, setShared] = useState(null);
  useEffect(() => {
    if (SHARED_SCREENSHOT) takeShared().then(setShared, () => {});
  }, []);
  // Without direct sign-in only the text can be taken. Kept the same object
  // between renders: the form fills itself in once per object.
  const proxied = isProxy(token);
  const initial = useMemo(() => (shared && proxied ? { text: shared.text } : shared), [shared, proxied]);
  const [saved, setSaved] = useState(false);
  const [report, setReport] = useState(null);
  return (
    <div className="spark-embed">
      <div className="spark-embed-head">
        <IconZap size={14} />
        <div className="spark-embed-tabs" role="tablist">
          <button role="tab" aria-selected={mode === 'add'} className={mode === 'add' ? 'active' : ''} onClick={() => setMode('add')}>Add</button>
          <button role="tab" aria-selected={mode === 'find'} className={mode === 'find' ? 'active' : ''} onClick={() => setMode('find')}>Find</button>
        </div>
        <button className="btn-secondary spark-embed-open" onClick={() => leave('open')}>Open app</button>
      </div>
      {mode === 'find' ? (
        loaded ? <SparkFinder sparks={sparks} busy={busy} saveSparks={saveSparks} deleteSpark={deleteSpark} /> : <div className="muted small">Loading your sparks…</div>
      ) : saved ? (
        <div className="spark-embed-saved">
          <div>Saved</div>
          <CaptureReport report={report} />
          <button className="btn-primary" onClick={() => leave('done')}>Done</button>
          <button className="btn-secondary" onClick={() => setSaved(false)}>Add another</button>
        </div>
      ) : (
        <>
          <SparkCaptureForm
            sparks={sparks}
            filesMeta={filesMeta}
            getBody={getBody}
            busy={!loaded}
            autoFocus
            canAttachImages={!isProxy(token)}
            suggestSimilar={suggestSimilar}
            initial={initial}
            onSubmit={async (payload) => {
              const result = await onSubmit(payload);
              setReport(result?.report || null);
              setShared(null); // what was shared belongs to this capture only
              setSaved(true);
              return result;
            }}
          />
          {!loaded && <div className="muted small">Loading your sparks…</div>}
          {shared && isProxy(token) && shared.imageFiles.length + shared.audioFiles.length + shared.videoFiles.length > 0 && <div className="muted small">What was shared was not attached: pictures, audio and video require direct Google sign-in.</div>}
        </>
      )}
      {error && <div className="small" style={{ color: 'var(--danger)' }}>{error}</div>}
    </div>
  );
}

export { EMBED_SPARK, SparkQuickCapture };
