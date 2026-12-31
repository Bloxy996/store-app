import React, { useEffect, useRef, useState } from 'react';

import { IconChevronDown, IconEdit, IconImage, IconLink2, IconLoader, IconTrash, IconX } from '../../components/icons.jsx';
import { SPARK_PREVIEW_LIMIT } from '../../lib/sparkStore.js';
import { NEAR_TITLE } from '../../lib/sparkSorts.js';
import { useDriveImageUrl } from '../../hooks/useDriveImageUrl.js';
import { canCaptureScreen, takeScreenshot } from '../../lib/screenCapture.js';
import { SparkTagEditor } from './SparkTags.jsx';

// Image sparks: a spark whose main content is one or more pictures
// (`imageFileIds`), with its text as their caption. They are filed, linked
// and tagged like any spark; only the display differs (a grid of cards).

function DriveImage({ token, fileId, className }) {
  // Cards mount a page at a time, but a page can still hold hundreds of
  // pictures. Only fetch once the card is near the viewport; the object URL
  // cache in useDriveImageUrl does the rest.
  const [node, setNode] = useState(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!node || near) return undefined;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: '500px' });
    io.observe(node);
    return () => io.disconnect();
  }, [node, near]);
  const { url } = useDriveImageUrl(token, near ? fileId : null);
  if (!url) return <div ref={setNode} className={`${className} spark-image-loading`} />;
  return <img ref={setNode} className={className} src={url} alt="" loading="lazy" />;
}

// Full-size viewer over the page: arrows, Escape, click outside to close.
function SparkLightbox({ token, ids, start, caption, onClose }) {
  const [at, setAt] = useState(start);
  const step = (d) => setAt((i) => (i + d + ids.length) % ids.length);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  return (
    <div className="spark-lightbox" role="dialog" aria-label="Image" onClick={onClose}>
      <button className="icon-btn spark-lightbox-close" title="Close" onClick={onClose}>
        <IconX size={16} />
      </button>
      <div className="spark-lightbox-stage" onClick={(e) => e.stopPropagation()}>
        {ids.length > 1 && (
          <button className="icon-btn spark-lightbox-prev" title="Previous" onClick={() => step(-1)}>
            <IconChevronDown size={18} />
          </button>
        )}
        <DriveImage key={ids[at]} token={token} fileId={ids[at]} className="spark-lightbox-img" />
        {ids.length > 1 && (
          <button className="icon-btn spark-lightbox-next" title="Next" onClick={() => step(1)}>
            <IconChevronDown size={18} />
          </button>
        )}
      </div>
      {(caption || ids.length > 1) && (
        <div className="spark-lightbox-caption" onClick={(e) => e.stopPropagation()}>
          {ids.length > 1 && <span className="muted">{at + 1} / {ids.length}</span>} {caption}
        </div>
      )}
    </div>
  );
}

// One card: the first picture large, the rest as a strip, caption below.
const SparkImageCard = React.memo(function SparkImageCard({ spark: s, index, token, selectable, selected, showCategory, fileNames, busy, knownTags, onToggle, onOpenNote, onDelete, onDragStart, onAddTags, onRemoveTag, onPickTag, onEdit, near, onView }) {
  const [cover, ...rest] = s.imageFileIds;
  return (
    <div className={`spark-image-card ${selected ? 'selected' : ''}`} draggable={selectable} onDragStart={selectable ? (e) => onDragStart(e, s.id) : undefined}>
      <button className="spark-image-cover" title="View" onClick={() => onView(s.id, 0)}>
        <DriveImage token={token} fileId={cover} className="spark-image-cover-img" />
        {rest.length > 0 && <span className="spark-image-count">{s.imageFileIds.length}</span>}
      </button>
      {selectable && <input type="checkbox" className="spark-image-check" aria-label="Select" checked={selected} onClick={(e) => onToggle(s.id, index, e.shiftKey)} onChange={() => {}} />}
      {rest.length > 0 && (
        <div className="spark-image-strip">
          {rest.slice(0, 5).map((id, i) => (
            <button key={id} title="View" onClick={() => onView(s.id, i + 1)}>
              <DriveImage token={token} fileId={id} className="spark-image-strip-img" />
            </button>
          ))}
          {rest.length > 5 && <span className="muted small">+{rest.length - 5}</span>}
        </div>
      )}
      <div className="spark-image-body">
        {s.text && <div className="spark-image-caption">{s.text}</div>}
        <div className="spark-row-meta">
          {near && <span className="spark-row-score" title={NEAR_TITLE}>{near}</span>}
          {showCategory && <span className="spark-row-category">{s.category}</span>}
          <SparkTagEditor tags={s.tags} known={knownTags} disabled={busy} onAdd={(tags) => onAddTags(s.id, tags)} onRemove={(tag) => onRemoveTag(s.id, tag)} onPick={onPickTag} />
          {(s.linkedFileIds || []).map((fid) => {
            const name = fileNames.get(fid);
            if (!name) return null;
            return (
              <button key={fid} className="spark-chip" onClick={() => onOpenNote(fid)}>
                <IconLink2 size={10} />
                {name}
              </button>
            );
          })}
          <span className="spark-image-actions">
            {onEdit && (
              <button className="icon-btn spark-delete-btn" title="Edit images, caption, category and links" disabled={busy} onClick={() => onEdit(s.id)}>
                <IconEdit size={12} />
              </button>
            )}
            <button className="icon-btn spark-delete-btn" title="Delete spark" disabled={busy} onClick={() => onDelete(s.id)}>
              {busy ? <IconLoader size={12} /> : <IconTrash size={12} />}
            </button>
          </span>
        </div>
      </div>
    </div>
  );
});

function LocalThumb({ file }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const made = URL.createObjectURL(file);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [file]);
  if (!url) return <div className="spark-image-pick-img" />;
  return <img className="spark-image-pick-img" src={url} alt={file.name} />;
}

// The pictures of a spark being written or edited: `ids` already saved,
// `files` still to upload. Add with the button, by dropping, or by pasting
// into the text box next to it (`imagesFromPaste`).
// A phone or tablet: `capture` on a file input opens its camera.
const HAS_TOUCH_CAMERA = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;

function SparkImagePicker({ token, ids = [], files, onIds, onFiles, disabled, disabledWhy }) {
  const inputRef = useRef(null);
  const cameraRef = useRef(null);
  // A screenshot arrives after a wait, when `files` may have changed.
  const filesRef = useRef(files);
  filesRef.current = files;
  const add = (list) => {
    const more = Array.from(list || []).filter((f) => f.type.startsWith('image/'));
    if (more.length) onFiles([...files, ...more]);
  };
  const total = ids.length + files.length;
  const shownIds = ids.slice(0, SPARK_PREVIEW_LIMIT);
  const shownFiles = files.slice(0, SPARK_PREVIEW_LIMIT - shownIds.length);
  const hidden = total - shownIds.length - shownFiles.length;
  return (
    <div
      className="spark-image-pick"
      onDragOver={disabled ? undefined : (e) => e.preventDefault()}
      onDrop={
        disabled
          ? undefined
          : (e) => {
              e.preventDefault();
              add(e.dataTransfer.files);
            }
      }
    >
      {shownIds.map((id) => (
        <span className="spark-image-pick-item" key={id}>
          <DriveImage token={token} fileId={id} className="spark-image-pick-img" />
          <button aria-label="Remove image" onClick={() => onIds(ids.filter((x) => x !== id))}>
            <IconX size={11} />
          </button>
        </span>
      ))}
      {shownFiles.map((f, i) => (
        <span className="spark-image-pick-item" key={`${f.name}-${i}`}>
          <LocalThumb file={f} />
          <button aria-label={`Remove ${f.name}`} onClick={() => onFiles(files.filter((x) => x !== f))}>
            <IconX size={11} />
          </button>
        </span>
      ))}
      {total > 0 && (
        <span className="muted small">
          {total} image{total === 1 ? '' : 's'}
          {hidden > 0 && ` · ${hidden} more not shown`}
        </span>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="spark-file-input-hidden"
        onChange={(e) => {
          add(e.target.files);
          e.target.value = '';
        }}
      />
      <button className="btn-secondary" onClick={() => inputRef.current?.click()} disabled={disabled} title={disabled ? disabledWhy : 'One or more pictures make this an image spark; the text becomes their caption'}>
        <IconImage size={14} /> {ids.length + files.length ? 'Add images' : 'Images'}
      </button>
      {/* Opens the camera on a phone; a computer would only show the file picker again. */}
      {HAS_TOUCH_CAMERA && (
        <>
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="spark-file-input-hidden"
            onChange={(e) => {
              add(e.target.files);
              e.target.value = '';
            }}
          />
          <button className="btn-secondary" onClick={() => cameraRef.current?.click()} disabled={disabled} title={disabled ? disabledWhy : 'Take a photo with the camera'}>
            <IconImage size={14} /> Photo
          </button>
        </>
      )}
      {canCaptureScreen() && (
        <button
          className="btn-secondary"
          disabled={disabled}
          title={disabled ? disabledWhy : 'Drag to keep part of a screen, window or tab you pick'}
          onClick={async () => {
            const shot = await takeScreenshot();
            if (shot) onFiles([...filesRef.current, shot]);
          }}
        >
          <IconImage size={14} /> Screenshot
        </button>
      )}
    </div>
  );
}

// Pictures on the clipboard of a paste event, as Files.
function imagesFromPaste(e) {
  return Array.from(e.clipboardData?.files || []).filter((f) => f.type.startsWith('image/'));
}

export { SparkImageCard, SparkImagePicker, SparkLightbox, imagesFromPaste };
