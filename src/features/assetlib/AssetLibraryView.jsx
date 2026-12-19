import { useEffect, useMemo, useRef, useState } from 'react';

import { IconAudio, IconFile, IconUpload, IconVideo, IconZap } from '../../components/icons.jsx';
import { useDriveImageUrl } from '../../hooks/useDriveImageUrl.js';
import { formatFileSize, isPdf } from '../assets/AssetPane.jsx';
import { isImageSpark } from '../../lib/sparkStore.js';
import { SparkLightbox } from '../sparks/SparkImages.jsx';
import '../sparks/sparks.css';
import './AssetLibraryView.css';

// ---------------------------------------------------------------------------
// Asset library: every image, video, audio, PDF and other non-page file in the
// store on one page, filterable by type, folder and name. It only reads
// the file list the sync already has; a thumbnail's bytes are fetched when
// its card scrolls into view. Pictures of image sparks (kept in `.store`,
// so not in the file list) are listed too, as kind `spark`: one card per
// picture, named by the spark's caption, opening a full-size viewer.
// ---------------------------------------------------------------------------
const KINDS = [
  ['all', 'All'],
  ['image', 'Images'],
  ['spark', 'Spark pictures'],
  ['video', 'Video'],
  ['audio', 'Audio'],
  ['pdf', 'PDFs'],
  ['file', 'Other']
];
const SORTS = [
  ['recent', 'Newest'],
  ['name', 'Name'],
  ['size', 'Largest']
];
// A PDF is a `file` to the rest of the app; here it gets its own tab.
const tabOf = (a) => (a.kind === 'file' && isPdf(a) ? 'pdf' : a.kind);
const PAGE = 120;
const KIND_ICONS = { video: IconVideo, audio: IconAudio, file: IconFile };

function Thumb({ token, fileId }) {
  const { url } = useDriveImageUrl(token, fileId);
  return url ? <img src={url} alt="" loading="lazy" draggable={false} /> : <span className="asset-card-skeleton" />;
}

function AssetCard({ asset, token, onOpen }) {
  const ref = useRef(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen || (asset.kind !== 'image' && asset.kind !== 'spark') || !ref.current) return undefined;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((en) => en.isIntersecting)) setSeen(true);
      },
      { rootMargin: '200px' }
    );
    io.observe(ref.current);
    return () => io.disconnect();
  }, [seen, asset.kind]);
  const Icon = KIND_ICONS[asset.kind] || IconFile;
  const size = formatFileSize(asset.size);
  const isSpark = asset.kind === 'spark';
  return (
    <button ref={ref} className="asset-card" onClick={() => onOpen(asset)} title={isSpark ? `Spark picture: ${asset.name}` : asset.dir ? `${asset.dir}/${asset.name}` : asset.name}>
      <span className="asset-card-thumb">{asset.kind === 'image' || isSpark ? seen && <Thumb token={token} fileId={asset.id} /> : <Icon size={28} />}</span>
      <span className="asset-card-name">{asset.name}</span>
      <span className="asset-card-meta">
        {isSpark ? (
          <>
            <IconZap size={10} /> {asset.category || 'No category'}
          </>
        ) : (
          [asset.dir || 'Top level', size].filter(Boolean).join(' · ')
        )}
      </span>
    </button>
  );
}

function AssetLibraryView({ linkIndex, handlers }) {
  const [kind, setKind] = useState('all');
  // `handlers.assetLibraryDir` ({ dir }) opens the page on one folder, e.g. a spark topic's images.
  const [dir, setDir] = useState(handlers.assetLibraryDir?.dir || '');
  useEffect(() => {
    if (handlers.assetLibraryDir) setDir(handlers.assetLibraryDir.dir);
  }, [handlers.assetLibraryDir]);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('recent');
  const [limit, setLimit] = useState(PAGE);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef(null);

  const [viewing, setViewing] = useState(null); // { ids, start, caption } in the full-size viewer
  const sparks = handlers.sparksPage?.sparks;
  const assets = useMemo(() => {
    const files = (linkIndex?.records || []).filter((r) => r.isAsset);
    // A picture that is also a store file (an adopted "Spark images" one) is listed once, as the file.
    const fileIds = new Set(files.map((f) => f.id));
    const pictures = [];
    (sparks || []).filter(isImageSpark).forEach((s) =>
      s.imageFileIds.forEach((id, i) => {
        if (fileIds.has(id)) return;
        pictures.push({ id, kind: 'spark', name: s.text || 'Untitled picture', dir: '', category: s.category, modifiedTime: s.createdAt ? new Date(s.createdAt).toISOString() : '', spark: s, at: i });
      })
    );
    return [...files, ...pictures];
  }, [linkIndex, sparks]);
  const openAsset = (a) => (a.kind === 'spark' ? setViewing({ ids: a.spark.imageFileIds, start: a.at, caption: a.spark.text }) : handlers.onOpenById(a.id));
  const counts = useMemo(() => {
    const c = { all: assets.length };
    assets.forEach((a) => {
      c[tabOf(a)] = (c[tabOf(a)] || 0) + 1;
    });
    return c;
  }, [assets]);
  const dirs = useMemo(() => Array.from(new Set(assets.map((a) => a.dir))).filter(Boolean).sort((a, b) => a.localeCompare(b)), [assets]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = assets.filter((a) => (kind === 'all' || tabOf(a) === kind) && (!dir || (a.kind !== 'spark' && (a.dir === dir || a.dir.startsWith(`${dir}/`)))) && (!q || a.name.toLowerCase().includes(q)));
    if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
    else if (sort === 'size') list.sort((a, b) => (Number(b.size) || 0) - (Number(a.size) || 0));
    else list.sort((a, b) => String(b.modifiedTime || '').localeCompare(String(a.modifiedTime || '')));
    return list;
  }, [assets, kind, dir, query, sort]);
  useEffect(() => setLimit(PAGE), [kind, dir, query, sort]);

  const canUpload = !!handlers.uploadFiles;
  const upload = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    setUploading(true);
    try {
      // Into the folder being browsed, or the top level when unfiltered.
      await handlers.uploadFiles(dir ? assets.find((a) => a.dir === dir)?.parents?.[0] : null, files);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="asset-library">
      <div className="asset-library-head">
        <h1 className="asset-library-title">Asset library</h1>
        <button className="asset-library-upload" disabled={!canUpload || uploading} onClick={() => fileInput.current?.click()} title={canUpload ? `Upload to ${dir || 'the top level'}` : 'Uploading needs Google sign-in'}>
          <IconUpload size={14} /> {uploading ? 'Uploading…' : 'Upload'}
        </button>
        <input ref={fileInput} type="file" multiple hidden onChange={upload} />
      </div>
      <div className="asset-library-filters">
        <div className="asset-library-kinds" role="tablist">
          {KINDS.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={kind === id} className={kind === id ? 'active' : ''} onClick={() => setKind(id)}>
              {label} <span className="asset-library-count">{counts[id] || 0}</span>
            </button>
          ))}
        </div>
        <div className="asset-library-controls">
          <input type="search" placeholder="Filter by name…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <select value={dir} onChange={(e) => setDir(e.target.value)} aria-label="Folder">
            <option value="">All folders</option>
            {dirs.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort">
            {SORTS.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="muted asset-library-empty">{assets.length ? 'Nothing matches these filters.' : 'No images, video, audio, PDFs, spark pictures or other files in the store yet. Upload some here or from the file tree.'}</p>
      ) : (
        <div className="asset-grid">
          {shown.slice(0, limit).map((a) => (
            <AssetCard key={a.id} asset={a} token={handlers.token} onOpen={openAsset} />
          ))}
        </div>
      )}
      {shown.length > limit && (
        <button className="asset-library-more" onClick={() => setLimit(limit + PAGE)}>
          Show more ({shown.length - limit} left)
        </button>
      )}
      {viewing && <SparkLightbox token={handlers.token} ids={viewing.ids} start={viewing.start} caption={viewing.caption} onClose={() => setViewing(null)} />}
    </div>
  );
}

export { AssetLibraryView };
