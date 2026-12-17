import { useCallback, useEffect, useRef, useState } from 'react';

import { driveCreateFile, driveCreateFolder, driveGetFileContent, driveUpdateFileContent } from '../lib/driveApi.js';
import { SPARK_FOLDER_NAME } from '../lib/sparkStore.js';
import { WORKSPACE_FILE_NAME, mergeWorkspaces, parseWorkspace } from '../lib/workspace.js';

// ---------------------------------------------------------------------------
// Loads and saves `.store/workspace.json` (project metadata + Codex kinds,
// see lib/workspace.js). Same shape as useSparks: outside the main sync
// loop, file created lazily on the first change. Every save first re-reads
// the file and, if another tab or device changed it, merges part by part.
// ---------------------------------------------------------------------------
function useWorkspace(token, folder, sync) {
  const [workspace, setWorkspace] = useState(() => parseWorkspace(''));
  const [loaded, setLoaded] = useState(false);
  // The file exists but could not be read: `workspace` is the defaults, not what is saved.
  const [readFailed, setReadFailed] = useState(false);
  const ids = useRef({ folderId: null, fileId: null });
  const latest = useRef(workspace);
  // The file as this tab last read or wrote it: its text and what that parses to.
  const known = useRef({ text: null, workspace });
  const saveChain = useRef(Promise.resolve());
  const vaultId = useRef(folder?.id);
  vaultId.current = folder?.id;

  useEffect(() => {
    ids.current = { folderId: null, fileId: null };
    latest.current = parseWorkspace('');
    known.current = { text: null, workspace: latest.current };
    setWorkspace(latest.current);
    setLoaded(false);
    setReadFailed(false);
  }, [folder?.id]);

  useEffect(() => {
    if (!token || !folder?.id || loaded) return undefined;
    if (!sync.internalFolder) {
      if (sync.lastSyncedAt) setLoaded(true);
      return undefined;
    }
    ids.current.folderId = sync.internalFolder.id;
    const file = sync.internalFiles.filter((f) => f.name === WORKSPACE_FILE_NAME).sort((a, b) => (b.modifiedTime || '').localeCompare(a.modifiedTime || ''))[0];
    if (!file) {
      // Cached listing may predate the file; only a finished sync settles it.
      if (sync.lastSyncedAt) setLoaded(true);
      return undefined;
    }
    ids.current = { folderId: file.parents?.[0] || sync.internalFolder.id, fileId: file.id };
    let cancelled = false;
    driveGetFileContent(token, file.id)
      .then((text) => {
        if (cancelled) return;
        latest.current = parseWorkspace(text);
        known.current = { text, workspace: latest.current };
        setWorkspace(latest.current);
        setLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        setReadFailed(true);
        setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [token, folder?.id, loaded, sync.internalFolder, sync.internalFiles, sync.lastSyncedAt]);

  // update(fn): fn(current) -> next. Saves are chained so two quick
  // changes can't create the file twice or land out of order.
  const update = useCallback(
    (fn) => {
      const next = fn(latest.current);
      latest.current = next;
      setWorkspace(next);
      if (!token || !folder?.id) return Promise.resolve();
      saveChain.current = saveChain.current
        .catch(() => {})
        .then(async () => {
          const vault = vaultId.current; // a save that outlives a store switch must not touch the new store's `known`
          if (ids.current.fileId) {
            // A failed read stops the save: writing blind could drop another tab's change.
            const saved = await driveGetFileContent(token, ids.current.fileId);
            if (saved !== known.current.text) {
              const theirs = parseWorkspace(saved);
              latest.current = mergeWorkspaces(known.current.workspace, latest.current, theirs);
              // Their changes are in now; only this tab's count as changes from here on.
              known.current = { text: saved, workspace: theirs };
              setWorkspace(latest.current);
            }
            // `latest` may move on while this is uploading; `known` is what was sent.
            const sent = latest.current;
            const text = JSON.stringify(sent, null, 1);
            await driveUpdateFileContent(token, ids.current.fileId, text);
            if (vaultId.current === vault) known.current = { text, workspace: sent };
            return;
          }
          const sent = latest.current;
          const text = JSON.stringify(sent, null, 1);
          let createdFolder = false;
          if (!ids.current.folderId) {
            ids.current.folderId = (await driveCreateFolder(token, folder.id, SPARK_FOLDER_NAME)).id;
            createdFolder = true;
          }
          ids.current.fileId = (await driveCreateFile(token, ids.current.folderId, WORKSPACE_FILE_NAME, text, 'json', 'application/json')).id;
          if (vaultId.current === vault) known.current = { text, workspace: sent };
          // Let the sync (and useSparks) learn about the new `.store` folder.
          if (createdFolder) sync.syncNow();
        });
      return saveChain.current;
    },
    [token, folder?.id, sync]
  );

  return { workspace, loaded, readFailed, update };
}

export { useWorkspace };
