import React, { useEffect, useMemo, useRef, useState } from 'react';

import { IconCheck, IconCopy, IconDownload, IconEraser, IconImage, IconLoader, IconPen, IconSearch, IconType, IconUpload, IconX } from '../../components/icons.jsx';
import { clampRect, cleanupPixels, editedImageName, eraseStrokePoints } from '../../lib/imageEdit.js';
import { driveGetFileBlob, isProxy } from '../../lib/driveApi.js';
import { canCaptureScreen, takeScreenshot } from '../../lib/screenCapture.js';
import { CategoryField } from '../sparks/SparkCaptureForm.jsx';

const TOOLS = [
  ['crop', IconImage, 'Select a region'],
  ['pen', IconPen, 'Draw'],
  ['eraser', IconEraser, 'Erase drawing'],
  ['text', IconType, 'Add text']
];
const inkDefaults = ['#d93636', '#2266cc', '#111111', '#ffffff'];

function readImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read that image.'));
    };
    img.src = url;
  });
}

function drawStrokes(ctx, strokes, dx = 0, dy = 0) {
  strokes.forEach((stroke) => {
    if (!stroke.points.length) return;
    if (stroke.dot && stroke.points.length === 1) {
      ctx.fillStyle = stroke.color;
      ctx.beginPath();
      ctx.arc(stroke.points[0].x - dx, stroke.points[0].y - dy, stroke.size / 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(stroke.points[0].x - dx, stroke.points[0].y - dy);
    stroke.points.slice(1).forEach((p) => ctx.lineTo(p.x - dx, p.y - dy));
    ctx.stroke();
  });
}

function drawTexts(ctx, texts, dx = 0, dy = 0) {
  texts.forEach((item) => {
    ctx.font = `${item.size}px sans-serif`;
    ctx.fillStyle = item.color;
    ctx.textBaseline = 'top';
    ctx.fillText(item.text, item.x - dx, item.y - dy);
  });
}

function paperCleanedCanvas(img) {
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const work = canvas.getContext('2d');
  work.drawImage(img, 0, 0);
  const pixels = work.getImageData(0, 0, canvas.width, canvas.height);
  cleanupPixels(pixels.data);
  work.putImageData(pixels, 0, 0);
  return canvas;
}

function drawImageCanvas(ctx, img, crop = null) {
  const dx = crop?.x || 0;
  const dy = crop?.y || 0;
  if (crop) ctx.drawImage(img, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height);
  else ctx.drawImage(img, 0, 0);
  return { dx, dy };
}

function canvasBlob(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not encode the image.'))), 'image/png'));
}

function CameraCapture({ onDone, onClose }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let stale = false;
    navigator.mediaDevices?.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then((stream) => {
        if (stale) return stream.getTracks().forEach((t) => t.stop());
        streamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
      })
      .catch(() => !stale && setError('The camera is blocked or missing.'));
    return () => {
      stale = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  const capture = () => {
    const video = videoRef.current;
    if (!video?.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    canvas.toBlob((blob) => blob && onDone(new File([blob], `camera-${Date.now()}.png`, { type: 'image/png' })), 'image/png');
  };
  return (
    <div className="imageutil-camera" role="dialog" aria-label="Camera">
      <video ref={videoRef} autoPlay playsInline muted />
      {error && <div className="small" role="alert">{error}</div>}
      <div className="imageutil-camera-actions">
        <button className="ui-btn ghost" onClick={onClose}><IconX size={13} /> Cancel</button>
        <button className="ui-btn" disabled={!!error} onClick={capture}><IconImage size={13} /> Capture</button>
      </div>
    </div>
  );
}

// The image utility: brings a picture in from the store, this device, a
// screenshot or the camera; draws, writes, crops and cleans it; copies its
// text with OCR; downloads it or saves it as an image spark.
function ImageUtilityView({ token, storeImages = [], sparks = [], addSparkCapture, busy, initialImage = null }) {
  const [source, setSource] = useState(null); // { img, url, name, blob }
  const [sourceError, setSourceError] = useState('');
  const [tool, setTool] = useState('crop');
  const [color, setColor] = useState('#d93636');
  const [customColor, setCustomColor] = useState('#2266cc');
  const [penSize, setPenSize] = useState(5);
  const [textSize, setTextSize] = useState(32);
  const [textDraft, setTextDraft] = useState('');
  const [cleanup, setCleanup] = useState(false);
  const [crop, setCrop] = useState(null);
  const [strokes, setStrokes] = useState([]);
  const [texts, setTexts] = useState([]);
  const [drag, setDrag] = useState(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [storeOpen, setStoreOpen] = useState(false);
  const [storeQuery, setStoreQuery] = useState('');
  const [category, setCategory] = useState('Scans');
  const [caption, setCaption] = useState('');
  const [ocrText, setOcrText] = useState('');
  const [ocrBusy, setOcrBusy] = useState(false);
  const [status, setStatus] = useState('');
  const canvasRef = useRef(null);
  const localRef = useRef(null);
  const phoneCameraRef = useRef(null);
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;

  const loadBlob = async (blob, name) => {
    setSourceError('');
    setStatus('');
    setOcrText('');
    try {
      const loaded = await readImage(blob);
      setSource((old) => {
        if (old?.url && old.url !== loaded.url) URL.revokeObjectURL(old.url);
        return { ...loaded, name, blob };
      });
      setCrop(null);
      setStrokes([]);
      setTexts([]);
    } catch (err) {
      setSourceError(err.message);
    }
  };

  // Demo and tests can hand a file in directly; normal use picks one above.
  const initialLoaded = useRef(false);
  useEffect(() => {
    if (!initialImage || initialLoaded.current) return;
    initialLoaded.current = true;
    loadBlob(initialImage, initialImage.name).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialImage]);

  const sourceRef = useRef(null);
  sourceRef.current = source;
  useEffect(() => () => {
    if (sourceRef.current?.url) URL.revokeObjectURL(sourceRef.current.url);
  }, []);

  const image = source?.img;
  // Cleanup is expensive on a full-size scan, so make its pixels once when
  // it is switched on rather than again for every crop or pen movement.
  const shownImage = useMemo(() => (image && cleanup ? paperCleanedCanvas(image) : image), [image, cleanup]);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !image) return;
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawImageCanvas(ctx, shownImage);
    drawStrokes(ctx, strokes);
    drawTexts(ctx, texts);
    if (crop) {
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,.38)';
      ctx.fillRect(0, 0, canvas.width, crop.y);
      ctx.fillRect(0, crop.y + crop.height, canvas.width, canvas.height - crop.y - crop.height);
      ctx.fillRect(0, crop.y, crop.x, crop.height);
      ctx.fillRect(crop.x + crop.width, crop.y, canvas.width - crop.x - crop.width, crop.height);
      ctx.strokeStyle = getComputedStyle(canvas).getPropertyValue('--accent').trim() || '#4f8ef7';
      ctx.lineWidth = Math.max(2, canvas.width / 500);
      ctx.setLineDash([8, 5]);
      ctx.strokeRect(crop.x, crop.y, crop.width, crop.height);
      ctx.restore();
    }
  }, [shownImage, crop, strokes, texts]);

  // Pen and text sizes are chosen as they look on screen; scale them into
  // pixels of a high-resolution scan (a phone photo is often 3000px+ wide).
  const inkScale = image ? Math.max(1, image.naturalWidth / 900) : 1;

  const pointAt = (e) => {
    const canvas = canvasRef.current;
    const box = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - box.left) * (canvas.width / box.width),
      y: (e.clientY - box.top) * (canvas.height / box.height)
    };
  };

  const pointerDown = (e) => {
    if (!image) return;
    const p = pointAt(e);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (tool === 'crop') {
      setDrag({ kind: 'crop', start: p });
      setCrop(null);
    } else if (tool === 'pen') {
      const stroke = { color, size: penSize * inkScale, points: [p] };
      setStrokes((list) => [...list, stroke]);
      setDrag({ kind: 'pen' });
    } else if (tool === 'eraser') {
      setStrokes((list) => eraseStrokePoints(list, p, penSize * 3 * inkScale));
      setDrag({ kind: 'eraser' });
    } else if (tool === 'text' && textDraft.trim()) {
      setTexts((list) => [...list, { x: p.x, y: p.y, text: textDraft.trim(), color, size: textSize * inkScale }]);
    }
  };
  const pointerMove = (e) => {
    if (!drag || !image) return;
    const p = pointAt(e);
    if (drag.kind === 'crop') setCrop(clampRect(drag.start, p, image.naturalWidth, image.naturalHeight));
    else if (drag.kind === 'pen') {
      setStrokes((list) => list.map((s, i) => (i === list.length - 1 ? { ...s, points: [...s.points, p] } : s)));
    } else if (drag.kind === 'eraser') setStrokes((list) => eraseStrokePoints(list, p, penSize * 3 * inkScale));
  };
  const pointerUp = () => {
    // A pen tap is one point; keep it as a dot once the stroke ends. While
    // it is still being dragged it may yet become a line, and a one-point
    // fragment of a line is not a mark.
    if (drag?.kind === 'pen') setStrokes((list) => list.map((s, i) => (i === list.length - 1 && s.points.length === 1 ? { ...s, dot: true } : s)));
    setDrag(null);
  };

  const exportFile = async () => {
    if (!image) return null;
    const rect = crop || { x: 0, y: 0, width: image.naturalWidth, height: image.naturalHeight };
    const canvas = document.createElement('canvas');
    canvas.width = rect.width;
    canvas.height = rect.height;
    const ctx = canvas.getContext('2d');
    drawImageCanvas(ctx, shownImage, rect);
    drawStrokes(ctx, strokes, rect.x, rect.y);
    drawTexts(ctx, texts, rect.x, rect.y);
    const blob = await canvasBlob(canvas);
    return new File([blob], editedImageName(source.name), { type: 'image/png' });
  };

  const download = async () => {
    const file = await exportFile();
    if (!file) return;
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    a.click();
    URL.revokeObjectURL(url);
  };

  const saveSpark = async () => {
    const file = await exportFile();
    if (!file || !addSparkCapture) return;
    setStatus('Saving image spark…');
    await addSparkCapture({ category: category.trim() || 'Scans', textLines: caption, linkedFileIds: [], imageFiles: [file], tags: [], groupMedia: true });
    setStatus('Saved as an image spark.');
  };

  const readText = async () => {
    const file = await exportFile();
    if (!file) return;
    setOcrBusy(true);
    setOcrText('');
    try {
      const { recognize } = await import('tesseract.js');
      const result = await recognize(file, 'eng');
      setOcrText(result.data.text.trim());
    } catch (err) {
      setOcrText(`OCR failed: ${err.message || err}`);
    } finally {
      setOcrBusy(false);
    }
  };

  const categoryPaths = useMemo(() => Array.from(new Set(sparks.map((s) => s.category).filter(Boolean))).sort(), [sparks]);
  const storeResults = useMemo(() => {
    const q = storeQuery.trim().toLowerCase();
    return storeImages.filter((img) => !q || `${img.dir || ''}/${img.name}`.toLowerCase().includes(q) || (img.caption || '').toLowerCase().includes(q)).slice(0, 30);
  }, [storeImages, storeQuery]);
  const openStoreImage = async (img) => {
    setStoreOpen(false);
    setStatus(`Opening ${img.name}…`);
    try {
      const blob = await driveGetFileBlob(token, img.id);
      await loadBlob(blob, img.name);
    } catch (err) {
      setSourceError(err.message || 'Could not open that store image.');
    } finally {
      setStatus('');
    }
  };
  const canUseStore = !!token && !isProxy(token);

  return (
    <div className="imageutil-page">
      <div className="imageutil-top">
        <div>
          <h1>Image utility</h1>
          <p className="muted">Open a picture, clean it up, mark it, copy its text, or save a selected part as an image spark.</p>
        </div>
        <div className="imageutil-sources">
          <button className="ui-btn" disabled={!canUseStore} title={canUseStore ? 'Pick an image already in the store or attached to an image spark' : 'Store images need direct Google sign-in'} onClick={() => setStoreOpen((v) => !v)}>
            <IconImage size={14} /> Store
          </button>
          <button className="ui-btn" onClick={() => localRef.current?.click()}><IconUpload size={14} /> This device</button>
          {canCaptureScreen() && (
            <button className="ui-btn" onClick={async () => { const shot = await takeScreenshot(); if (shot) loadBlob(shot, shot.name); }}><IconImage size={14} /> Screenshot</button>
          )}
          <button className="ui-btn" onClick={() => (window.matchMedia?.('(pointer: coarse)').matches ? phoneCameraRef.current?.click() : setCameraOpen(true))}><IconImage size={14} /> Camera</button>
          <input ref={localRef} type="file" accept="image/*" className="spark-file-input-hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) loadBlob(f, f.name); e.target.value = ''; }} />
          <input ref={phoneCameraRef} type="file" accept="image/*" capture="environment" className="spark-file-input-hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) loadBlob(f, f.name); e.target.value = ''; }} />
        </div>
      </div>
      {storeOpen && (
        <div className="imageutil-store-picker">
          <input className="ui-input" autoFocus placeholder="Find store images or image-spark captions…" value={storeQuery} onChange={(e) => setStoreQuery(e.target.value)} />
          {storeResults.map((img) => (
            <button key={`${img.source || 'store'}:${img.id}`} className="menu-item" onClick={() => openStoreImage(img)}>
              <span>{img.name}</span>
              <span className="muted small">{img.caption ? `${img.caption} · ` : ''}{img.dir || (img.source === 'spark' ? 'Image spark' : 'Store')}</span>
            </button>
          ))}
          {!storeResults.length && <p className="muted small empty-hint">No images match.</p>}
        </div>
      )}
      {sourceError && <div className="small" role="alert" style={{ color: 'var(--danger)' }}>{sourceError}</div>}
      {status && <div className="small muted" role="status">{status}</div>}
      {cameraOpen && <CameraCapture onClose={() => setCameraOpen(false)} onDone={(file) => { setCameraOpen(false); loadBlob(file, file.name); }} />}
      {!image && !sourceError && <div className="imageutil-empty muted">Choose Store, This device, Screenshot or Camera to begin.</div>}
      {image && (
        <div className="imageutil-workbench">
          <div className="imageutil-toolbar">
            {TOOLS.map(([id, Icon, label]) => (
              <button key={id} className={`ui-btn ghost ${tool === id ? 'active' : ''}`} title={label} onClick={() => setTool(id)}>
                <Icon size={14} /> {label}
              </button>
            ))}
            <span className="imageutil-colors">
              {inkDefaults.map((c) => <button key={c} className={`imageutil-color ${color === c ? 'active' : ''}`} style={{ background: c }} aria-label={`Use ${c}`} onClick={() => setColor(c)} />)}
              <input type="color" aria-label="Custom colour" value={customColor} onChange={(e) => { setCustomColor(e.target.value); setColor(e.target.value); }} />
            </span>
            <label className="imageutil-size">Pen <input type="range" min="2" max="24" value={penSize} onChange={(e) => setPenSize(Number(e.target.value))} /></label>
            {tool === 'text' && (
              <>
                <input className="ui-input imageutil-textdraft" placeholder="Text to place…" value={textDraft} onChange={(e) => setTextDraft(e.target.value)} />
                <label className="imageutil-size">Size <input type="range" min="14" max="96" value={textSize} onChange={(e) => setTextSize(Number(e.target.value))} /></label>
              </>
            )}
            <label className="imageutil-check"><input type="checkbox" checked={cleanup} onChange={(e) => setCleanup(e.target.checked)} /> Paper cleanup</label>
            {crop && <button className="ui-btn ghost" onClick={() => setCrop(null)}><IconX size={13} /> Clear selection</button>}
          </div>
          <div className="imageutil-canvas-wrap">
            <canvas
              ref={canvasRef}
              className={`imageutil-canvas tool-${tool}`}
              onPointerDown={pointerDown}
              onPointerMove={pointerMove}
              onPointerUp={pointerUp}
              onPointerCancel={pointerUp}
            />
          </div>
          <div className="imageutil-output">
            <div className="imageutil-savebox">
              <CategoryField value={category} onChange={setCategory} existingPaths={categoryPaths} />
              <input className="ui-input" placeholder="Caption for the image spark…" value={caption} onChange={(e) => setCaption(e.target.value)} />
              <button className="ui-btn" disabled={busy || !addSparkCapture} title={crop ? 'Save the selected region as an image spark' : 'Save the whole edited image as an image spark'} onClick={() => saveSpark().catch((err) => setStatus(err.message || 'Could not save the spark.'))}>
                {busy ? <IconLoader size={14} /> : <IconCheck size={14} />} Save{crop ? ' selection' : ''} as spark
              </button>
              <button className="ui-btn ghost" onClick={() => download().catch((err) => setStatus(err.message))}><IconDownload size={14} /> Download</button>
              <button className="ui-btn ghost" disabled={ocrBusy} onClick={readText}><IconSearch size={14} /> {ocrBusy ? 'Reading text…' : 'Copy text (OCR)'}</button>
            </div>
            {(ocrText || ocrBusy) && (
              <div className="imageutil-ocr">
                <div className="imageutil-ocr-head">
                  <span>Text on the image</span>
                  {ocrText && <button className="icon-btn" title="Copy" onClick={() => navigator.clipboard?.writeText(ocrText)}><IconCopy size={13} /></button>}
                </div>
                <textarea readOnly value={ocrBusy ? 'Reading…' : ocrText} rows={6} onFocus={(e) => e.target.select()} />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export { ImageUtilityView };
