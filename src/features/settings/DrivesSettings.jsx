import { useCallback, useEffect, useState } from 'react';

import { addDriveUrl, assignDrive, loadDrives, removeDrive, transferFile } from '../../lib/drives.js';
import { filesInPart } from '../../lib/driveParts.js';

// Settings → Store → Drives: link extra Google accounts and pick which one
// new files in each part of the store are saved to.
function DrivesSettings({ rootId, folders, files, internalFolder, internalFolders, internalFiles }) {
  const [state, setState] = useState(null); // { drives, assigned }
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  const reload = useCallback(() => loadDrives().then(setState), []);
  useEffect(() => {
    reload().catch((err) => setStatus(err.message));
  }, [reload]);

  const run = async (action) => {
    setBusy(true);
    setStatus('');
    try {
      await action();
      await reload();
    } catch (err) {
      setStatus(err.message);
    } finally {
      setBusy(false);
    }
  };

  const parts = rootId
    ? [
        { id: rootId, name: 'Whole store (notes and everything else)' },
        ...(internalFolder ? [{ id: internalFolder.id, name: 'Sparks and their attachments' }] : []),
        ...folders
          .filter((f) => f.parents?.[0] === rootId || state?.assigned[f.id])
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((f) => ({ id: f.id, name: f.name }))
      ]
    : [];

  const moveExisting = (part) =>
    run(async () => {
      const allFolders = [...folders, ...(internalFolder ? [internalFolder, ...internalFolders] : [])];
      // The nearest assigned folder above decides where this part belongs.
      let id = part.id;
      while (id && !state.assigned[id]) id = allFolders.find((f) => f.id === id)?.parents?.[0];
      const to = state.assigned[id] || 'main';
      const list = filesInPart(part.id, allFolders, [...files, ...internalFiles], state.assigned);
      let moved = 0;
      const failed = [];
      for (const [i, file] of list.entries()) {
        setStatus(`Moving ${i + 1} of ${list.length}…`);
        try {
          if ((await transferFile(file.id, to)).moved) moved += 1;
        } catch (err) {
          failed.push(`${file.name}: ${err.message}`);
        }
      }
      setStatus(`Moved ${moved} file${moved === 1 ? '' : 's'}.${failed.length ? ` ${failed.length} failed (${failed[0]})` : ''}`);
    });

  return (
    <>
      <div className="ui-label">Additional drives</div>
      <p className="muted">
        Add other Google accounts as storage. When the store uses a Google Drive folder, choose where new files in
        each part are saved; those files count against the other account's storage while the store looks the same.
      </p>
      {state?.drives.map((d) => (
        <div className="settings-store-row" key={d.email}>
          <span>
            {d.email}
            {!d.ok && ' (access lost: add it again)'}
          </span>
          <button className="ui-btn" disabled={busy} onClick={() => run(() => removeDrive(d.email))}>
            Remove
          </button>
        </div>
      ))}
      <div>
        <button className="ui-btn" onClick={() => (window.location.href = addDriveUrl(window.location.href))}>
          Add a Google Drive
        </button>
      </div>
      {state &&
        rootId &&
        (state.drives.length > 0 || Object.keys(state.assigned).length > 0) &&
        parts.map((part) => {
          const value = state.assigned[part.id] || '';
          const unlinked = value && value !== 'main' && !state.drives.some((d) => d.email === value);
          return (
            <div className="settings-store-row" key={part.id}>
              <span>{part.name}</span>
              <span>
                <select className="ui-select" disabled={busy} value={value} aria-label={`Drive for ${part.name}`} onChange={(e) => run(() => assignDrive(part.id, e.target.value || null))}>
                  <option value="">{part.id === rootId ? 'This account' : 'Same as above'}</option>
                  {part.id !== rootId && <option value="main">This account</option>}
                  {state.drives.map((d) => (
                    <option key={d.email} value={d.email}>
                      {d.email}
                    </option>
                  ))}
                  {unlinked && <option value={value}>{value} (not added on this device)</option>}
                </select>{' '}
                <button className="ui-btn" disabled={busy || unlinked} onClick={() => moveExisting(part)} title="Move the files already here to the chosen drive">
                  Move existing
                </button>
              </span>
            </div>
          );
        })}
      {status && (
        <p className="muted" role="status">
          {status}
        </p>
      )}
    </>
  );
}

export { DrivesSettings };
