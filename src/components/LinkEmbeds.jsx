import { useEffect, useState } from 'react';

import { IconEdit, IconImageMissing } from './icons.jsx';
import { driveGetFileContent } from '../lib/driveApi.js';
import { idbGet } from '../lib/indexedDb.js';
import { STORE_OFFLINE_NOTES } from '../lib/vaultConfig.js';
import { useDriveImageUrl } from '../hooks/useDriveImageUrl.js';


// ---------------------------------------------------------------------------
// Inline popover for an ambiguous [[link]] — shown when a bare name matches
// more than one file, so the reader can pick which one was actually meant.
// ---------------------------------------------------------------------------
function AmbiguousLink({ label, candidates, onPick }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="wikilink-ambiguous-wrap">
      <span
        className="wikilink wikilink-ambiguous"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        title="Multiple files match this name — pick one"
      >
        {label}
      </span>
      {open && (
        <span className="ambiguous-menu" onMouseLeave={() => setOpen(false)}>
          {candidates.map((c) => (
            <button
              key={c.id}
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                onPick(c);
              }}
            >
              {c.relativePath}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}


// Inline embedded image inside a note's preview — [[image.png]] (with or
// without the Obsidian-style leading "!") renders the picture itself,
// clickable to open the full viewer.
function ImageEmbed({ token, fileId, name, caption, onOpen }) {
  const { url, error } = useDriveImageUrl(token, fileId);
  if (error) {
    return (
      <span className="wikilink wikilink-missing-image" title={error}>
        <IconImageMissing size={13} /> {name}
      </span>
    );
  }
  return (
    <span className="image-embed-wrap">
      <span className="image-embed" onClick={onOpen} title={`Open ${name}`}>
        {url ? <img src={url} alt={caption || name} loading="lazy" /> : <span className="image-embed-loading">Loading image…</span>}
      </span>
      {caption && <span className="image-embed-caption">{caption}</span>}
    </span>
  );
}

// A vector (.vec) file shown for viewing: ![[drawing.vec]] in a note, or a
// file card on a canvas. It is the drawing's compiled SVG (frame 1 of an
// animation), not a stored snapshot: it is read again whenever the file's
// modifiedTime changes, and while the file is open in a tab it follows that
// tab's unsaved content (`getOpenContent`). The Edit button opens the real
// file in the vector editor. vectorState.js is imported on demand so a note
// with no drawing in it never needs it.
const vectorSvgCache = new Map(); // `${fileId}:${modifiedTime}` -> svg markup

function VectorEmbed({ token, file, caption, getOpenContent, onEdit }) {
  const cacheKey = `${file.id}:${file.modifiedTime || ''}`;
  const openContent = getOpenContent?.(file.id);
  const [state, setState] = useState({ svg: vectorSvgCache.get(cacheKey) || null, error: null });

  useEffect(() => {
    let cancelled = false;
    const compile = async (text) => {
      const { parseVectorContent, compileVectorSvg } = await import('../features/vector/vectorState.js');
      return compileVectorSvg(parseVectorContent(text));
    };
    (async () => {
      try {
        let svg;
        if (typeof openContent === 'string') svg = await compile(openContent);
        else {
          svg = vectorSvgCache.get(cacheKey);
          if (!svg) {
            // Offline (or Drive unreachable): a drawing marked "Available
            // offline" still has its copy in IndexedDB (useOfflineSync.js).
            const text = await driveGetFileContent(token, file.id).catch(async (err) => {
              const row = await idbGet(STORE_OFFLINE_NOTES, file.id).catch(() => null);
              if (typeof row?.content !== 'string') throw err;
              return row.content;
            });
            svg = await compile(text);
            vectorSvgCache.set(cacheKey, svg);
          }
        }
        if (!cancelled) setState({ svg, error: null });
      } catch (err) {
        if (!cancelled) setState({ svg: null, error: err.message || 'Could not load drawing' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, file.id, cacheKey, openContent]);

  if (state.error) {
    return (
      <span className="wikilink wikilink-missing-image" title={state.error}>
        <IconImageMissing size={13} /> {file.name}
      </span>
    );
  }
  return (
    <span className="image-embed-wrap">
      <span className="image-embed vector-embed">
        {state.svg ? (
          <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(state.svg)}`} alt={caption || file.name} />
        ) : (
          <span className="image-embed-loading">Loading drawing…</span>
        )}
        <button
          className="vector-embed-edit"
          title={`Edit ${file.name}`}
          aria-label={`Edit ${file.name}`}
          // A canvas card starts a drag (with pointer capture) on pointer
          // down, which would swallow this click.
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onEdit();
          }}
        >
          <IconEdit size={13} /> Edit
        </button>
      </span>
      {caption && <span className="image-embed-caption">{caption}</span>}
    </span>
  );
}

export { AmbiguousLink, ImageEmbed, VectorEmbed };
