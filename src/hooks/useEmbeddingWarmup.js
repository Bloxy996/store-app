import { useEffect, useRef, useState } from 'react';

import { driveGetFileBlob, driveGetFileContent, driveDeleteItem, driveUploadBinary, isProxy } from '../lib/driveApi.js';
import { isPhone } from '../lib/device.js';
import { READABLE_KINDS, fileText } from '../lib/fileText.js';
import { buildPassages } from '../lib/passages.js';
import { setSharedStore } from '../lib/sharedVectors.js';
import { runSimilarityJob } from '../lib/similarity.js';
import { cachedDoc, loadDocs } from './useVaultIndex.js';

// Reads every note passage, database, board, timeline and spark with the
// meaning model in the
// background once the store is loaded, and again as text is added or
// changed, so Chat and the Sparks tools find them already scored. Quiet:
// no progress bar, gives way to any job the user starts, and a failure
// only means the text is read when it is first needed. Not started when
// the browser asks to save data (the model is a 33 MB download). A phone
// only downloads what other devices read; it runs no model here.
//
// Devices share the result through Drive, so only the first one runs the
// model over the whole store. Files named SHARED_PREFIX... in `.store`
// each hold a batch of vectors (format: statementsEmbeddings.js). They are
// written once and never changed, like the spark inbox files, so two
// devices cannot overwrite each other:
//   - A device missing SHARE_MIN or more vectors first downloads the files
//     it has not taken yet and uses what matches its texts.
//   - What its model still had to read it uploads as new files, if that is
//     SHARE_MIN or more (a few edited passages are quicker to read again
//     than to fetch).
//   - A device that finds no files at all uploads everything it has, so
//     one that read the store before sharing existed still shares it.
//   - Past TIDY_ABOVE files more than a fresh copy needs, a device that holds everything writes the
//     current store's vectors afresh and permanently deletes the old files
//     (they are regenerable internal data), which also drops vectors of
//     text that no longer exists without leaving them in Drive trash.
// The model's name is in the prefix; files for another model are ignored.
// Nothing is shared through the Apps Script proxy (no binary upload) or
// before `.store` exists.
const SHARED_PREFIX = 'embeddings-arctic-s-';
const SHARE_MIN = 25;
const TIDY_ABOVE = 24;
// Vectors per file (SHARED_PER_FILE in lib/statementsEmbeddings.js).
const PER_FILE = 1500;

const takenKey = (folderId) => `store-embeddings-taken:${folderId}`;
function loadTaken(folderId) {
  try {
    return new Set(JSON.parse(localStorage.getItem(takenKey(folderId)) || '[]'));
  } catch {
    return new Set();
  }
}
function saveTaken(folderId, ids) {
  try {
    localStorage.setItem(takenKey(folderId), JSON.stringify([...ids]));
  } catch {
    // Storage full or blocked: the files are fetched again next time.
  }
}

// The file listing can be older than this session's own uploads and
// deletions, so both are remembered here.
const uploadedHere = new Set();
const binnedHere = new Set();

async function upload(token, folderId, buffers) {
  const ids = [];
  for (const buffer of buffers) {
    const name = `${SHARED_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}.bin`;
    const made = await driveUploadBinary(token, folderId, new File([buffer], name, { type: 'application/octet-stream' }));
    ids.push(made.id);
    uploadedHere.add(made.id);
  }
  return ids;
}

// `texts`: what to read now. `allTexts`: every text of the store.
async function warmStore({ token, storeFolderId, sharedFiles, texts, allTexts = texts }) {
  const share = !!storeFolderId && !isProxy(token);
  if (!share) return runSimilarityJob('warm', { texts });

  sharedFiles = sharedFiles.filter((f) => !binnedHere.has(f.id));
  const taken = loadTaken(storeFolderId);
  const waiting = sharedFiles.filter((f) => !taken.has(f.id));
  let shared = [];
  if (waiting.length && (await runSimilarityJob('unread', { texts })) >= (isPhone ? 1 : SHARE_MIN)) {
    const got = await Promise.all(
      waiting.map((f) =>
        driveGetFileBlob(token, f.id)
          .then((blob) => blob.arrayBuffer())
          .catch(() => null)
      )
    );
    shared = got.filter(Boolean);
    waiting.forEach((f, i) => got[i] && taken.add(f.id));
  }
  // With no shared file yet, everything is packed at the end instead. With
  // some, what the model reads is uploaded as it goes.
  const first = !sharedFiles.length && !taken.size;
  let held = [];
  let heldCount = 0;
  let uploads = Promise.resolve();
  const flush = () => {
    const buffers = held;
    held = [];
    heldCount = 0;
    uploads = uploads.then(async () => (await upload(token, storeFolderId, buffers)).forEach((id) => taken.add(id))).then(() => saveTaken(storeFolderId, taken));
    uploads.catch(() => {});
  };
  await runSimilarityJob('warm', { texts, shared }, ({ part, count }) => {
    if (!part || first) return;
    held.push(...part);
    heldCount += count;
    if (heldCount >= SHARE_MIN) flush();
  }, shared);
  // Keep only ids that still exist, plus the ones just taken.
  const live = new Set(sharedFiles.map((f) => f.id));
  [...taken].forEach((id) => live.has(id) || uploadedHere.has(id) || taken.delete(id));
  await uploads;
  if (first) (await upload(token, storeFolderId, await runSimilarityJob('pack', { texts: allTexts }))).forEach((id) => taken.add(id));
  saveTaken(storeFolderId, taken);

  // Counted beyond the files a fresh copy itself needs, so a large store
  // is not tidied again on every run.
  if (!isPhone && sharedFiles.length > TIDY_ABOVE + Math.ceil(allTexts.length / PER_FILE) && sharedFiles.every((f) => taken.has(f.id))) {
    const all = await runSimilarityJob('pack', { texts: allTexts });
    (await upload(token, storeFolderId, all)).forEach((id) => taken.add(id));
    saveTaken(storeFolderId, taken);
    await Promise.all(
      sharedFiles.map((f) =>
        driveDeleteItem(token, f.id)
          .then(() => binnedHere.add(f.id))
          .catch(() => {})
      )
    );
  }
  return null;
}

// The text of each database, board and the like, as Search makes it.
async function docNotes(token, files) {
  const docs = files.filter((f) => READABLE_KINDS[f.kind]);
  await loadDocs(docs, (id) => driveGetFileContent(token, id));
  const names = new Map(files.map((f) => [f.id, f.name.replace(/\.md$/i, '')]));
  return docs.flatMap((f) => {
    try {
      const saved = cachedDoc(f.id);
      return saved ? [{ id: f.id, path: f.name, content: fileText(f.kind, saved.content, (id) => names.get(id) || '') }] : [];
    } catch {
      return [];
    }
  });
}

function useEmbeddingWarmup({ ready, token, storeFolderId, internalFiles, files, getBody, bodiesVersion, sparks }) {
  // Picture, sound and video vectors are shared the same way (lib/sharedVectors.js).
  useEffect(() => setSharedStore(token, storeFolderId, internalFiles), [token, storeFolderId, internalFiles]);
  const sent = useRef(new Set());
  const running = useRef(false);
  // Set when text changed during a run, so another follows it.
  const stale = useRef(false);
  const [again, setAgain] = useState(0);
  // Read when a run starts; a new listing alone does not start one.
  const filesRef = useRef(internalFiles);
  filesRef.current = internalFiles;
  useEffect(() => {
    if (!ready || navigator.connection?.saveData) return undefined;
    const timer = setTimeout(async () => {
      if (running.current) {
        stale.current = true;
        return;
      }
      running.current = true;
      const notes = files.filter((f) => f.kind === 'note').map((n) => ({ id: n.id, path: n.name, content: getBody(n.id) }));
      const passages = buildPassages([...notes, ...(await docNotes(token, files).catch(() => []))], sparks);
      const allTexts = passages.map((p) => p.embedText);
      const texts = allTexts.filter((t) => !sent.current.has(t));
      if (!texts.length) {
        running.current = false;
        return;
      }
      const sharedFiles = (filesRef.current || []).filter((f) => f.name.startsWith(SHARED_PREFIX) && f.parents?.[0] === storeFolderId);
      warmStore({ token, storeFolderId, sharedFiles, texts, allTexts })
        .then(() => texts.forEach((t) => sent.current.add(t)))
        .catch(() => {})
        .finally(() => {
          running.current = false;
          if (stale.current) setAgain((n) => n + 1);
          stale.current = false;
        });
    }, 4000);
    return () => clearTimeout(timer);
  }, [ready, token, storeFolderId, files, getBody, bodiesVersion, sparks, again]);
}

export { useEmbeddingWarmup, warmStore };
