import { useEffect, useState } from 'react';

import { IconDownload, IconFile } from '../../components/icons.jsx';
import { useDriveImageUrl } from '../../hooks/useDriveImageUrl.js';

function EmbeddedImagePane({ token, file }) {
  const { url, error } = useDriveImageUrl(token, file.id);
  return (
    <div className="editor-preview image-pane">
      <h1 className="preview-title">{file.name}</h1>
      {error && <p className="muted small">{error}</p>}
      {!error && !url && <p className="muted small">Loading…</p>}
      {url && <img src={url} alt={file.name} className="image-pane-img" />}
    </div>
  );
}


function formatFileSize(bytes) {
  const n = Number(bytes);
  if (!n || Number.isNaN(n)) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}


const isPdf = (file) => /\.pdf$/i.test(file.name || '') || file.mimeType === 'application/pdf';

// A PDF fills the tab with the browser's own PDF viewer (scrolling, zoom,
// page number, search, print). Browsers with no built-in viewer, phones
// mostly, get the download card with an Open button instead.
function PdfPane({ file, url }) {
  // The viewer only starts for a blob typed application/pdf; Drive can hand
  // back another type for a PDF uploaded without one.
  const [pdfUrl, setPdfUrl] = useState(null);
  useEffect(() => {
    let made = null;
    let cancelled = false;
    fetch(url)
      .then((res) => res.blob())
      .then((blob) => {
        if (cancelled) return;
        made = URL.createObjectURL(blob.slice(0, blob.size, 'application/pdf'));
        setPdfUrl(made);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [url]);

  // An iframe swallows mouse and drag events, so a pane divider or a tab
  // dragged across the PDF would stop following the pointer. While a mouse
  // button is held down outside the PDF, or a drag is under way, the frame
  // ignores the pointer.
  const [shielded, setShielded] = useState(false);
  useEffect(() => {
    const on = () => setShielded(true);
    const off = () => setShielded(false);
    const ons = ['mousedown', 'dragstart'];
    const offs = ['mouseup', 'dragend', 'drop'];
    ons.forEach((t) => window.addEventListener(t, on, true));
    offs.forEach((t) => window.addEventListener(t, off, true));
    return () => {
      ons.forEach((t) => window.removeEventListener(t, on, true));
      offs.forEach((t) => window.removeEventListener(t, off, true));
    };
  }, []);

  if (navigator.pdfViewerEnabled === false) {
    return (
      <div className="editor-preview image-pane">
        <h1 className="preview-title">{file.name}</h1>
        <div className="asset-pane-file">
          <IconFile size={40} />
          <p className="muted small">{formatFileSize(file.size)}</p>
          <p className="muted small">This browser has no built-in PDF viewer.</p>
          <span className="asset-pane-actions">
            {pdfUrl && (
              <a className="asset-download-btn" href={pdfUrl} target="_blank" rel="noreferrer">
                <IconFile size={14} /> Open
              </a>
            )}
            <a className="asset-download-btn" href={url} download={file.name}>
              <IconDownload size={14} /> Download
            </a>
          </span>
        </div>
      </div>
    );
  }
  return (
    <div className="pdf-pane">
      {pdfUrl ? <iframe className={`pdf-pane-frame${shielded ? ' is-shielded' : ''}`} src={pdfUrl} title={file.name} /> : <p className="muted small pdf-pane-note">Loading…</p>}
    </div>
  );
}


// Reading-view / tab-content pane for any non-note file, dispatching on
// kind. Video and audio get a real <video>/<audio> player; anything else
// (pdf, zip, docx, ...) gets a download prompt — Drive bytes are only ever
// pulled on demand here, same rule as images.
function AssetPane({ token, file }) {
  if (file.kind === 'image') return <EmbeddedImagePane token={token} file={file} />;
  const { url, error } = useDriveImageUrl(token, file.id);
  if (url && file.kind === 'file' && isPdf(file)) return <PdfPane file={file} url={url} />;
  return (
    <div className="editor-preview image-pane">
      <h1 className="preview-title">{file.name}</h1>
      {error && <p className="muted small">{error}</p>}
      {!error && !url && <p className="muted small">Loading…</p>}
      {url && file.kind === 'video' && (
        <video src={url} controls className="asset-pane-video" />
      )}
      {url && file.kind === 'audio' && (
        <audio src={url} controls className="asset-pane-audio" />
      )}
      {url && file.kind === 'file' && (
        <div className="asset-pane-file">
          <IconFile size={40} />
          <p className="muted small">{formatFileSize(file.size)}</p>
          <a className="asset-download-btn" href={url} download={file.name}>
            <IconDownload size={14} /> Download
          </a>
        </div>
      )}
    </div>
  );
}


// Inline `![[video.mp4]]` embed within note content — fetches the blob only
// once the note containing it is actually being read (same on-demand rule
// as ImageEmbed below).
function VideoEmbed({ token, fileId, name }) {
  const { url, error } = useDriveImageUrl(token, fileId);
  if (error) return <span className="wikilink wikilink-missing-image">{name}</span>;
  if (!url) return <span className="muted small embed-loading">Loading {name}…</span>;
  return <video src={url} controls className="video-embed" />;
}


// Inline `![[audio.mp3]]` embed.
function AudioEmbed({ token, fileId, name }) {
  const { url, error } = useDriveImageUrl(token, fileId);
  if (error) return <span className="wikilink wikilink-missing-image">{name}</span>;
  if (!url) return <span className="muted small embed-loading">Loading {name}…</span>;
  return (
    <span className="audio-embed-wrap">
      <audio src={url} controls className="audio-embed" />
      <span className="audio-embed-name">{name}</span>
    </span>
  );
}


// Inline chip for any other linked file (pdf, zip, docx, ...) — click opens
// it in a new tab / downloads it, same as the sidebar's file rows.
function FileChip({ name, label, onOpen }) {
  return (
    <span className="file-chip" onClick={onOpen} title={`Open ${name}`}>
      <IconFile size={13} />
      {label || name}
    </span>
  );
}

export { isPdf, EmbeddedImagePane, formatFileSize, AssetPane, VideoEmbed, AudioEmbed, FileChip };
