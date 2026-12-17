import { useMemo, useRef, useState } from 'react';

import { IconBraces, IconCheck, IconDownload, IconFolder, IconImage, IconRefresh } from '../../components/icons.jsx';
import { CompileSections } from '../compile/CompilePanel.jsx';
import { APPLY_FORMAT_PROMPT, applyFileChanges, buildCompiledXml, parseApplyXml } from '../compile/compileVault.js';
import { extractEmbeddedImages } from '../../lib/embeddedImages.js';
import { buildPdfFromImages } from '../../lib/imagesToPdf.js';
import { mapWithConcurrency } from '../../lib/concurrency.js';
import { driveGetFileBlob } from '../../lib/driveApi.js';
import { buildZip, uniquePath } from '../../lib/zipExport.js';
import { applyLocalChanges, DEFAULT_TEXT_EXTS, isLocalFsSupported, pickLocalDirectory, readLocalFiles } from '../../lib/localFs.js';

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// --- 1. Local folder compile/apply (reader.py) ------------------------------
function LocalFolderSection() {
  const [dirHandle, setDirHandle] = useState(null);
  const [dirName, setDirName] = useState('');
  const [extsText, setExtsText] = useState(DEFAULT_TEXT_EXTS.join(' '));
  const [compiled, setCompiled] = useState(null);
  const [compiling, setCompiling] = useState(false);
  const [copyStatus, setCopyStatus] = useState('idle');
  const [applyXmlText, setApplyXmlText] = useState('');
  const [applying, setApplying] = useState(false);
  const [applyResults, setApplyResults] = useState(null);
  const fileInputRef = useRef(null);

  if (!isLocalFsSupported()) {
    return (
      <div className="compile-panel-section">
        <div className="compile-panel-title">
          <IconFolder size={14} /> Local folder
        </div>
        <p className="muted compile-panel-hint">
          Not supported in this browser — local folder access needs a Chromium-based browser (Chrome, Edge, Brave...).
        </p>
      </div>
    );
  }

  const handlePick = async () => {
    try {
      const handle = await pickLocalDirectory();
      setDirHandle(handle);
      setDirName(handle.name);
      setCompiled(null);
      setApplyResults(null);
    } catch {
      // User cancelled the picker — nothing to do.
    }
  };

  const handleCompile = async () => {
    if (!dirHandle) return;
    setCompiling(true);
    setCopyStatus('idle');
    const exts = extsText.split(/\s+/).filter(Boolean);
    const files = await readLocalFiles(dirHandle, { exts });
    setCompiled({ xml: buildCompiledXml(files), count: files.length });
    setCompiling(false);
  };

  const fullOutput = compiled ? `${compiled.xml}\n\n${APPLY_FORMAT_PROMPT}` : '';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(fullOutput);
      setCopyStatus('copied');
      setTimeout(() => setCopyStatus('idle'), 1500);
    } catch {
      // Clipboard permission denied — download still works.
    }
  };

  const handleFilePick = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    file.text().then(setApplyXmlText);
    e.target.value = '';
  };

  const handleApply = async () => {
    if (!dirHandle) return;
    setApplying(true);
    const parsed = parseApplyXml(applyXmlText);
    if (parsed.parseError) {
      setApplyResults({ parseError: parsed.parseError });
    } else {
      const results = await applyLocalChanges(dirHandle, parsed, applyFileChanges);
      setApplyResults(results);
    }
    setApplying(false);
  };

  return (
    <div className="compile-panel-section">
      <div className="compile-panel-title">
        <IconFolder size={14} /> Local folder
      </div>
      <p className="muted compile-panel-hint">
        Bundle a folder on this device into the same XML mass-edit format as Compile to XML — for paths outside the vault.
      </p>
      <button className="btn-secondary compile-run-btn" onClick={handlePick}>
        <IconFolder size={13} /> {dirName || 'Pick a folder…'}
      </button>
      {dirHandle && (
        <>
          <label className="spark-field-wrap">
            <span className="compile-chip-label">File extensions to include</span>
            <input className="spark-input" value={extsText} onChange={(e) => setExtsText(e.target.value)} />
          </label>
          <button className="btn-secondary compile-run-btn" onClick={handleCompile} disabled={compiling}>
            {compiling ? <IconRefresh size={13} className="spin" /> : <IconBraces size={13} />}
            {compiling ? 'Compiling…' : 'Compile'}
          </button>
        </>
      )}
      {compiled && (
        <div className="compile-result">
          <div className="compile-result-count">{compiled.count} file{compiled.count === 1 ? '' : 's'} compiled</div>
          <textarea className="compile-output" readOnly value={fullOutput} onFocus={(e) => e.target.select()} />
          <div className="compile-result-actions">
            <button className="btn-secondary" onClick={handleCopy}>
              {copyStatus === 'copied' ? <IconCheck size={13} /> : null} {copyStatus === 'copied' ? 'Copied' : 'Copy to clipboard'}
            </button>
            <button className="btn-secondary" onClick={() => downloadBlob(new Blob([fullOutput]), 'local-compile.xml')}>
              <IconDownload size={13} /> Download .xml
            </button>
          </div>
        </div>
      )}
      {dirHandle && (
        <>
          <div className="compile-panel-title" style={{ marginTop: 8 }}>
            Apply changes
          </div>
          <textarea
            className="compile-apply-input"
            placeholder="Paste XML here…"
            value={applyXmlText}
            onChange={(e) => setApplyXmlText(e.target.value)}
          />
          <div className="compile-result-actions">
            <button className="btn-secondary" onClick={() => fileInputRef.current?.click()}>
              Upload .xml
            </button>
            <input ref={fileInputRef} type="file" accept=".xml,text/xml" style={{ display: 'none' }} onChange={handleFilePick} />
            <button className="btn-secondary" onClick={handleApply} disabled={!applyXmlText.trim() || applying}>
              {applying ? 'Applying…' : 'Apply to folder'}
            </button>
          </div>
          {applyResults && (
            <div className="compile-apply-results">
              {applyResults.parseError && <div className="compile-apply-row error">{applyResults.parseError}</div>}
              {applyResults.files?.map((f) => (
                <div key={f.path} className={`compile-apply-row ${f.ok ? '' : 'error'}`}>
                  <span className="compile-apply-path">{f.path}</span>
                  <span className="compile-apply-status">{f.message}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// --- 2. Images -> PDF (imgs2pdf.py) -----------------------------------------
function ImagesToPdfSection() {
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);

  const handleFiles = async (e) => {
    const files = e.target.files;
    e.target.value = '';
    if (!files?.length) return;
    setBusy(true);
    setStatus('');
    try {
      const blob = await buildPdfFromImages(files);
      downloadBlob(blob, 'images.pdf');
      setStatus(`Downloaded PDF from ${files.length} file(s).`);
    } catch (err) {
      setStatus(err.message || 'Could not build PDF.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="compile-panel-section">
      <div className="compile-panel-title">
        <IconImage size={14} /> Images → PDF
      </div>
      <p className="muted compile-panel-hint">Pick a set of .jpg/.jpeg/.png files and download them as one PDF, one image per page.</p>
      <button className="btn-secondary compile-run-btn" onClick={() => inputRef.current?.click()} disabled={busy}>
        {busy ? <IconRefresh size={13} className="spin" /> : <IconImage size={13} />}
        {busy ? 'Building…' : 'Pick images…'}
      </button>
      <input ref={inputRef} type="file" accept="image/png,image/jpeg" multiple style={{ display: 'none' }} onChange={handleFiles} />
      {status && <p className="muted small">{status}</p>}
    </div>
  );
}

// --- 3. Extract embedded images (md2imgs.py) --------------------------------
function EmbeddedImagesSection({ token, folder, activeNoteName, activeNoteContent, uploadBinary }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  const handleExtract = async () => {
    setBusy(true);
    setStatus('');
    try {
      const images = extractEmbeddedImages(activeNoteContent || '');
      if (!images.length) {
        setStatus('No embedded base64 images found in this note.');
        return;
      }
      let uploaded = 0;
      for (const img of images) {
        const file = new File([img.bytes], `${img.id}.${img.ext}`, { type: img.mimeType });
        await uploadBinary(token, folder.id, file);
        uploaded += 1;
      }
      setStatus(`Uploaded ${uploaded} image(s) to "${folder.name}".`);
    } catch (err) {
      setStatus(err.message || 'Extraction failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="compile-panel-section">
      <div className="compile-panel-title">
        <IconImage size={14} /> Extract embedded images
      </div>
      <p className="muted compile-panel-hint">
        Pulls `[image1]: &lt;data:image/png;base64,...&gt;`-style embedded images out of the open note and uploads them as real
        images to the vault root.
      </p>
      {activeNoteName ? (
        <>
          <button className="btn-secondary compile-run-btn" onClick={handleExtract} disabled={busy}>
            {busy ? <IconRefresh size={13} className="spin" /> : <IconImage size={13} />}
            {busy ? 'Working…' : `Extract from "${activeNoteName}"`}
          </button>
          {status && <p className="muted small">{status}</p>}
        </>
      ) : (
        <p className="muted small">Open a note first.</p>
      )}
    </div>
  );
}

// --- 4. Whole-store ZIP export ----------------------------------------------
// Downloads every file as it is saved in Drive (so wait for "Saved" first)
// and zips it in the browser, keeping the folder structure.
function ZipExportSection({ token, folder, records }) {
  const [progress, setProgress] = useState(null); // { done, total }
  const [result, setResult] = useState(null);

  const handleExport = async () => {
    setResult(null);
    setProgress({ done: 0, total: records.length });
    let done = 0;
    const fetched = await mapWithConcurrency(records, 4, async (rec) => {
      const blob = await driveGetFileBlob(token, rec.id);
      done += 1;
      setProgress({ done, total: records.length });
      return new Uint8Array(await blob.arrayBuffer());
    });
    const used = new Set();
    const entries = [];
    const failed = [];
    fetched.forEach((r, i) => {
      const rec = records[i];
      const path = rec.dir ? `${rec.dir}/${rec.name}` : rec.name;
      if (r.ok) entries.push({ path: uniquePath(path, used), bytes: r.value, modified: new Date(rec.modifiedTime) });
      else failed.push(path);
    });
    downloadBlob(buildZip(entries), `${folder.name || 'store'}.zip`);
    setProgress(null);
    setResult({ count: entries.length, failed });
  };

  return (
    <div className="compile-panel-section">
      <div className="compile-panel-title">
        <IconDownload size={14} /> Export as ZIP
      </div>
      <p className="muted compile-panel-hint">Download the whole store ({records.length} files) as one ZIP, folders included.</p>
      <button className="btn-secondary compile-run-btn" onClick={handleExport} disabled={!!progress || !token || records.length === 0}>
        {progress ? `Downloading ${progress.done} / ${progress.total}…` : 'Export ZIP'}
      </button>
      {!token && <p className="muted compile-panel-hint">Needs a connection to Drive.</p>}
      {result && (
        <p className="muted compile-panel-hint">
          Exported {result.count} files.
          {result.failed.length > 0 && ` ${result.failed.length} could not be downloaded: ${result.failed.slice(0, 5).join(', ')}${result.failed.length > 5 ? '…' : ''}`}
        </p>
      )}
    </div>
  );
}

// The Import / Export sidebar panel: everything that moves content in or
// out of the store, grouped by where it goes.
function ToolsPanel({ folder, token, activeNoteName, activeNoteContent, uploadBinary, records, compile }) {
  return (
    <div className="compile-panel">
      <div className="ui-label">With an AI chat</div>
      <CompileSections {...compile} />
      <div className="ui-label">Whole store</div>
      <ZipExportSection token={token} folder={folder} records={records} />
      <div className="ui-label">Folder on this device</div>
      <LocalFolderSection />
      <div className="ui-label">Images</div>
      <ImagesToPdfSection />
      <EmbeddedImagesSection
        token={token}
        folder={folder}
        activeNoteName={activeNoteName}
        activeNoteContent={activeNoteContent}
        uploadBinary={uploadBinary}
      />
    </div>
  );
}

export { ToolsPanel };
