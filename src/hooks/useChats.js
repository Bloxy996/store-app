import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { driveCreateFile, driveGetFileContent, driveRenameItem, driveTrashItem, driveUpdateFileContent } from '../lib/driveApi.js';
import { CHAT_FILE_SUFFIX, chatTitleOfFile, isChatFile, parseChat, serializeChat } from '../lib/chatStore.js';

// Saved Chat conversations (lib/chatStore.js). The list is the `.chat.json`
// files the last sync found in `.store/`, plus what this tab has saved,
// renamed or deleted since.
function useChats(token, folder, sync, ensureStoreFolder) {
  const [local, setLocal] = useState({}); // file id -> { title, modifiedTime } or null once deleted
  const savedRef = useRef(new Map()); // file id -> the content last written or read
  const storeRef = useRef(folder?.id || '');
  storeRef.current = folder?.id || '';
  useEffect(() => {
    setLocal({});
    savedRef.current = new Map();
  }, [folder?.id]);

  const list = useMemo(() => {
    const byId = new Map();
    sync.internalFiles.forEach((f) => {
      if (isChatFile(f.name) && f.parents?.[0] === sync.internalFolder?.id) byId.set(f.id, { id: f.id, title: chatTitleOfFile(f.name), modifiedTime: f.modifiedTime || '' });
    });
    Object.entries(local).forEach(([id, entry]) => {
      if (!entry) byId.delete(id);
      else byId.set(id, { id, ...byId.get(id), ...entry });
    });
    return [...byId.values()].sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime));
  }, [sync.internalFiles, sync.internalFolder, local]);

  // Writes a conversation; without an id it becomes a new file. Returns the id.
  // `storeId` is the store the conversation belongs to: a save still queued
  // when the user switches stores must not land in the other one.
  const save = useCallback(
    async (id, title, messages, storeId) => {
      if (storeId !== storeRef.current) throw new Error('the store was switched before this chat was saved');
      const body = serializeChat(messages);
      const stamp = { title, modifiedTime: new Date().toISOString() };
      if (!id) {
        const folderId = await ensureStoreFolder();
        const created = await driveCreateFile(token, folderId, `${title}${CHAT_FILE_SUFFIX}`, body, 'json', 'application/json');
        savedRef.current.set(created.id, body);
        setLocal((prev) => ({ ...prev, [created.id]: stamp }));
        return created.id;
      }
      if (savedRef.current.get(id) === body) return id;
      await driveUpdateFileContent(token, id, body);
      savedRef.current.set(id, body);
      setLocal((prev) => (prev[id] === null ? prev : { ...prev, [id]: { ...prev[id], modifiedTime: stamp.modifiedTime } }));
      return id;
    },
    [token, ensureStoreFolder]
  );
  const load = useCallback(
    async (id) => {
      const raw = await driveGetFileContent(token, id);
      const messages = parseChat(raw);
      savedRef.current.set(id, serializeChat(messages));
      return messages;
    },
    [token]
  );
  const rename = useCallback(
    async (id, title) => {
      await driveRenameItem(token, id, `${title}${CHAT_FILE_SUFFIX}`);
      setLocal((prev) => ({ ...prev, [id]: { ...prev[id], title } }));
    },
    [token]
  );
  const remove = useCallback(
    async (id) => {
      await driveTrashItem(token, id);
      setLocal((prev) => ({ ...prev, [id]: null }));
    },
    [token]
  );

  return useMemo(() => ({ list, save, load, rename, remove }), [list, save, load, rename, remove]);
}

export { useChats };
