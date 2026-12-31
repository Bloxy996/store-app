import { useRef, useState } from 'react';

import { IconLoader, IconTrash, IconUpload, IconX } from '../../components/icons.jsx';
import { parseDocx } from '../../lib/docxImport.js';
import { SPARK_KINDS, addSparkTags, hasSparkTag, allSparkCategoryPaths, allSparkTags, makeSparkId, mergeSparks, removeSparkTag, sanitizeSparkField, sparkMediaKind, mediaIds, splitMediaSparks } from '../../lib/sparkStore.js';
import { CategoryField } from './SparkCaptureForm.jsx';
import { SparkTagEditor } from './SparkTags.jsx';

// ---------------------------------------------------------------------------
// Triage tools for the Sparks page: the bar that acts on the ticked sparks,
// and the Word-document importer. Both only build a next `sparks` array and
// hand it to `saveSparks`; note/Codex creation and image uploads come from
// App.jsx as `triage`.
// ---------------------------------------------------------------------------
function SparkSelectionBar({ sparks, selectedIds, onClear, saveSparks, busy, triage }) {
  const [moveTo, setMoveTo] = useState('');
  const [gameOpen, setGameOpen] = useState(false);
  const [projectId, setProjectId] = useState(triage.projects[0]?.id || '');
  const [kindId, setKindId] = useState('');
  const [working, setWorking] = useState('');
  const picked = sparks.filter((s) => selectedIds.has(s.id));
  const project = triage.projects.find((p) => p.id === projectId) || triage.projects[0];
  const codexKind = project?.kinds.find((k) => k.id === kindId) || project?.kinds[0];
  const locked = busy || !!working;
  // Every tag on any of the selected sparks; removing one takes it off all of them.
  const pickedTags = allSparkTags(picked).map((k) => k.tag);
  const splittableIds = picked.filter((s) => (mediaIds(sparkMediaKind(s), s) || []).length > 1).map((s) => s.id);
  // Promoting waits on Drive; save against the list as it is afterwards, not
  // as it was at the click, so sparks added or deleted meanwhile survive.
  const latest = useRef(sparks);
  latest.current = sparks;

  const patch = (change) => saveSparks(latest.current.map((s) => (selectedIds.has(s.id) ? { ...s, ...change(s) } : s)));
  const run = async (label, fn) => {
    setWorking(label);
    try {
      await fn();
    } catch (err) {
      window.alert(`${label} failed: ${err.message}`);
    } finally {
      setWorking('');
    }
  };
  // A spark that becomes a note gets a kind tag unless it already has one.
  const kindTagged = (s, tag) => (SPARK_KINDS.some(([, t]) => hasSparkTag(s, t)) ? s.tags || [] : addSparkTags(s, [tag]).tags);
  const linked = (s, noteId) => ({ noteId, untriaged: false, linkedFileIds: Array.from(new Set([...(s.linkedFileIds || []), noteId])) });

  return (
    <div className="spark-select-bar">
      <div className="spark-select-row">
        <strong>{picked.length} selected</strong>
        {working && (
          <span className="muted small">
            <IconLoader size={12} /> {working}…
          </span>
        )}
        <button className="icon-btn spark-select-clear" title="Clear selection" onClick={onClear}>
          <IconX size={13} />
        </button>
      </div>
      <div className="spark-select-row">
        <span className="muted small">Mark as</span>
        {SPARK_KINDS.map(([id, tag]) => (
          <button key={id} className="ws-btn" disabled={locked} title={`Add the tag "${tag}" and take out of the inbox`} onClick={() => patch((s) => ({ ...addSparkTags(s, [tag]), untriaged: false }))}>
            {tag[0].toUpperCase() + tag.slice(1)}
          </button>
        ))}
        <button className="ws-btn" disabled={locked} title="Take out of the inbox without adding a tag" onClick={() => patch(() => ({ untriaged: false }))}>
          Done
        </button>
      </div>
      <div className="spark-select-row">
        <span className="muted small">Tags</span>
        <SparkTagEditor
          tags={pickedTags}
          known={allSparkTags(sparks)}
          disabled={locked}
          addLabel="Add a tag to the selected sparks"
          onAdd={(tags) => patch((s) => ({ tags: addSparkTags(s, tags).tags }))}
          onRemove={(tag) => patch((s) => ({ tags: removeSparkTag(s, tag).tags }))}
        />
      </div>
      <div className="spark-select-row">
        <div className="spark-select-move">
          <CategoryField value={moveTo} onChange={setMoveTo} existingPaths={allSparkCategoryPaths(sparks)} />
        </div>
        <button className="ws-btn" disabled={locked || !sanitizeSparkField(moveTo)} onClick={() => patch(() => ({ category: sanitizeSparkField(moveTo).replace(/^\/+|\/+$/g, '') })).then(() => setMoveTo(''))}>
          Move
        </button>
      </div>
      <div className="spark-select-row">
        <button
          className="ws-btn"
          disabled={locked || picked.length < 2}
          title="Combine the selected sparks into the first one"
          onClick={() =>
            run('Merge', async () => {
              await saveSparks(mergeSparks(sparks, picked.map((s) => s.id)));
              onClear();
            })
          }
        >
          Merge
        </button>
        <button
          className="ws-btn"
          disabled={locked || splittableIds.length === 0}
          title="Split each selected grouped image, audio or video spark into one spark per file"
          onClick={() =>
            run('Split media', async () => {
              await saveSparks(splitMediaSparks(latest.current, splittableIds).sparks);
              onClear();
            })
          }
        >
          Split media
        </button>
        <button
          className="ws-btn"
          disabled={locked || !triage.makeIdeaNote}
          title={picked.length > 1 ? 'One idea note in General holding all selected sparks' : 'An idea note in General, from a template'}
          onClick={() =>
            run('Make note', async () => {
              const noteId = await triage.makeIdeaNote(picked);
              await patch((s) => ({ ...linked(s, noteId), tags: kindTagged(s, 'idea') }));
            })
          }
        >
          Make note
        </button>
        <button
          className="ws-btn"
          disabled={locked || !triage.makeDraft}
          title={picked.length > 1 ? 'One note in Drafts holding all selected sparks, to write out there' : 'A note in Drafts starting with this spark, to write out there'}
          onClick={() =>
            run('Make draft', async () => {
              const noteId = await triage.makeDraft(picked);
              await patch((s) => linked(s, noteId));
            })
          }
        >
          Make draft
        </button>
        <button className="ws-btn" disabled={locked || !triage.sendToGame || !triage.projects.length} title={triage.projects.length ? 'A Codex entry in a game project' : 'Create a game project on Home first'} onClick={() => setGameOpen((v) => !v)}>
          Send to game
        </button>
        <button
          className="ws-btn spark-select-delete"
          disabled={locked}
          onClick={() => {
            if (!window.confirm(`Delete ${picked.length} spark${picked.length === 1 ? '' : 's'}?`)) return;
            saveSparks(sparks.filter((s) => !selectedIds.has(s.id))).then(onClear);
          }}
        >
          <IconTrash size={13} /> Delete
        </button>
      </div>
      {gameOpen && project && (
        <div className="spark-select-row">
          <select className="spark-input" value={project.id} onChange={(e) => setProjectId(e.target.value)} aria-label="Game project">
            {triage.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <select className="spark-input" value={codexKind?.id || ''} onChange={(e) => setKindId(e.target.value)} aria-label="Codex kind">
            {project.kinds.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name}
              </option>
            ))}
          </select>
          <button
            className="ws-btn primary"
            disabled={locked || !codexKind}
            onClick={() =>
              run('Send to game', async () => {
                // One Codex entry per spark, saved together at the end.
                const noteIds = new Map();
                for (const s of picked) noteIds.set(s.id, await triage.sendToGame(project.id, codexKind, s));
                await saveSparks(latest.current.map((s) => (noteIds.has(s.id) ? { ...s, ...linked(s, noteIds.get(s.id)), tags: kindTagged(s, 'setting rule') } : s)));
                setGameOpen(false);
              })
            }
          >
            Create {picked.length > 1 ? `${picked.length} entries` : 'entry'}
          </button>
        </div>
      )}
    </div>
  );
}

function SparkImportPanel({ sparks, saveSparks, uploadImages, onDone }) {
  const [parsed, setParsed] = useState(null); // [{ category, lines, images, on }]
  const [prefix, setPrefix] = useState('');
  const [withImages, setWithImages] = useState(true);
  const [combineImages, setCombineImages] = useState(false);
  const [skipKnown, setSkipKnown] = useState(true);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const fileInput = useRef(null);
  const canUpload = !!uploadImages;

  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setStatus('Reading the document…');
    try {
      const { sections } = await parseDocx(file);
      if (!sections.length) throw new Error('No text or images found in this document.');
      setParsed(sections.map((s) => ({ ...s, category: s.category || 'imported', on: true })));
    } catch (err) {
      setError(err.message || 'Could not read this file.');
    }
    setStatus('');
  };

  const fullCategory = (s) => [prefix, s.category].map((p) => sanitizeSparkField(p).replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');
  const chosen = (parsed || []).filter((s) => s.on && fullCategory(s));
  const known = new Set(sparks.map((s) => s.text.toLowerCase()));
  const linesOf = (s) => (skipKnown ? s.lines.filter((l) => !known.has(sanitizeSparkField(l).toLowerCase())) : s.lines);
  const lineCount = chosen.reduce((n, s) => n + linesOf(s).length, 0);
  const imageCount = withImages && canUpload ? chosen.reduce((n, s) => n + s.images.length, 0) : 0;

  const sparksRef = useRef(sparks);
  sparksRef.current = sparks;

  const runImport = async () => {
    setError('');
    try {
      const now = Date.now();
      const seen = new Set();
      const added = [];
      chosen.forEach((s) => {
        linesOf(s).forEach((line) => {
          const text = sanitizeSparkField(line);
          const key = text.toLowerCase();
          // The same line twice in one document is one spark.
          if (!text || (skipKnown && seen.has(key))) return;
          seen.add(key);
          added.push({ id: makeSparkId(), createdAt: now, category: fullCategory(s), linkedFileIds: [], imageFileIds: [], untriaged: true, text });
        });
      });
      // Every picture is its own image spark by default; uncaptioned pictures
      // can still share one when the import asks for that.
      const addImages = (s, ids, text) => ids.length && added.push({ id: makeSparkId(), createdAt: now, category: fullCategory(s), linkedFileIds: [], imageFileIds: ids, untriaged: true, text });
      let failed = 0;
      if (imageCount) {
        let done = 0;
        for (const s of chosen) {
          const bare = [];
          for (const img of s.images) {
            setStatus(`Uploading images ${done}/${imageCount}…`);
            try {
              const ids = await uploadImages([await img.read()]);
              const caption = sanitizeSparkField(img.caption);
              if (caption || !combineImages) addImages(s, ids, caption);
              else bare.push(...ids);
            } catch {
              failed += 1;
            }
            done += 1;
          }
          if (combineImages) addImages(s, bare, '');
        }
      }
      if (added.length) {
        setStatus(`Saving ${added.length} sparks…`);
        // The list as it is now: sparks saved while pictures uploaded are kept.
        await saveSparks([...sparksRef.current, ...added]);
      }
      setStatus('');
      if (failed) setError(`Imported ${added.length} sparks. ${failed} of ${imageCount} images could not be uploaded.`);
      else onDone();
      setParsed(null);
    } catch (err) {
      setStatus('');
      setError(err.message || 'Import failed.');
    }
  };

  return (
    <div className="spark-capture-panel spark-import">
      <div className="spark-select-row">
        <strong>Import a Word document</strong>
        <button className="icon-btn spark-select-clear" title="Close" onClick={onDone}>
          <IconX size={13} />
        </button>
      </div>
      {!parsed && (
        <>
          <p className="muted small">Each line becomes one spark in the inbox. Each heading becomes a category, and a sub-heading becomes a category nested inside the heading above it. Text right after a picture is its caption, and each picture becomes its own image spark unless you choose to combine uncaptioned ones.</p>
          <button className="ws-btn" disabled={!!status} onClick={() => fileInput.current?.click()}>
            <IconUpload size={13} /> Choose a .docx file
          </button>
          <input ref={fileInput} type="file" accept=".docx" hidden onChange={pick} />
        </>
      )}
      {parsed && (
        <>
          <input className="spark-input" placeholder="Put everything under this category (optional)" value={prefix} onChange={(e) => setPrefix(e.target.value)} />
          <div className="spark-import-sections">
            {parsed.map((s, i) => (
              <label key={i} className="spark-import-section" style={{ paddingLeft: (s.category.split('/').length - 1) * 14 }}>
                <input type="checkbox" checked={s.on} onChange={(e) => setParsed(parsed.map((p, j) => (j === i ? { ...p, on: e.target.checked } : p)))} />
                <input className="spark-input" value={s.category} aria-label="Category" onChange={(e) => setParsed(parsed.map((p, j) => (j === i ? { ...p, category: e.target.value } : p)))} />
                <span className="muted small">
                  {linesOf(s).length} line{linesOf(s).length === 1 ? '' : 's'}
                  {s.images.length > 0 && `, ${s.images.length} image${s.images.length === 1 ? '' : 's'}`}
                </span>
              </label>
            ))}
          </div>
          <label className="spark-import-option">
            <input type="checkbox" checked={skipKnown} onChange={(e) => setSkipKnown(e.target.checked)} /> Skip lines that are already sparks
          </label>
          <label className="spark-import-option" title={canUpload ? '' : 'Uploading images needs Google sign-in'}>
            <input type="checkbox" checked={withImages && canUpload} disabled={!canUpload} onChange={(e) => setWithImages(e.target.checked)} /> Import images{!canUpload && ' (needs Google sign-in)'}
          </label>
          <label className="spark-import-option">
            <input type="checkbox" checked={combineImages} onChange={(e) => setCombineImages(e.target.checked)} /> Combine uncaptioned images into one spark per heading
          </label>
          <div className="spark-select-row">
            <button className="ws-btn primary" disabled={!!status || (!lineCount && !imageCount)} onClick={runImport}>
              Import {lineCount} spark{lineCount === 1 ? '' : 's'}
              {imageCount > 0 && ` and ${imageCount} image${imageCount === 1 ? '' : 's'}`}
            </button>
            <button className="ws-btn" disabled={!!status} onClick={() => setParsed(null)}>
              Back
            </button>
          </div>
        </>
      )}
      {status && (
        <p className="muted small">
          <IconLoader size={12} /> {status}
        </p>
      )}
      {error && <p className="spark-import-error small">{error}</p>}
    </div>
  );
}

export { SparkSelectionBar, SparkImportPanel };
