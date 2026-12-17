import React, { useEffect, useMemo, useRef } from 'react';

import { IconLoader, IconTag, IconZap } from '../../components/icons.jsx';
import { WindowedList } from '../../components/WindowedList.jsx';
import { allSparkTags } from '../../lib/sparkStore.js';
import { buildTagIndex, buildTagTree } from '../../hooks/useVaultIndex.js';


// ---------------------------------------------------------------------------
// Tags panel — every tag on notes and on sparks. A row's name and note
// count open it as a note search; its spark count opens Sparks filtered to
// that tag. Spark tags match note tags ignoring capitals.
// ---------------------------------------------------------------------------
const TagsPanel = React.memo(function TagsPanel({ filesMeta, getBody, sparks, onOpenTag, onOpenSparkTag, indexing, ensureIndexed, indexVersion }) {
  useEffect(() => {
    ensureIndexed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tags = useMemo(() => buildTagIndex(filesMeta, getBody), [filesMeta, getBody, indexVersion]);
  const tagTree = useMemo(() => {
    const rows = buildTagTree(tags).map((r) => ({ ...r, sparkCount: 0 }));
    const byPath = new Map(rows.map((r) => [r.path.toLowerCase(), r]));
    let added = false;
    allSparkTags(sparks).forEach(({ tag, count }) => {
      const row = byPath.get(tag.toLowerCase());
      if (row) row.sparkCount = count;
      else {
        rows.push({ path: tag, name: tag, depth: 0, count: 0, sparkCount: count, sparkTag: tag });
        added = true;
      }
      if (row) row.sparkTag = tag;
    });
    // A tag only sparks use sits at the top level, in the same A-Z order;
    // re-sorting by full path keeps each note tag's children under it.
    return added ? rows.sort((a, b) => a.path.localeCompare(b.path)) : rows;
  }, [tags, sparks]);
  const bodyRef = useRef(null);

  return (
    <div className="side-panel">
      <div className="side-panel-header">
        <span className="side-panel-title">Tags</span>
        <span className="side-panel-count">{tagTree.length}</span>
      </div>
      {indexing.building && (
        <div className="indexing-banner">
          <IconLoader size={13} />
          Indexing store… {indexing.progress.loaded}/{indexing.progress.total}
        </div>
      )}
      <div ref={bodyRef} className="side-panel-body tag-list">
        {tagTree.length === 0 && (
          <p className="muted small empty-hint">No tags yet. Use #tag (or #parent/child for nested tags) anywhere in a note, or add tags to sparks.</p>
        )}
        <WindowedList count={tagTree.length} scrollRef={bodyRef} renderRow={(i) => {
          const { path, name, depth, count, sparkCount, sparkTag } = tagTree[i];
          return (
            <div key={path} className="tag-row" style={{ paddingLeft: 10 + depth * 16 }}>
              <button
                className="tag-row-main"
                title={count ? `${path}: search notes` : `${path}: show sparks`}
                onClick={() => (count ? onOpenTag(path) : onOpenSparkTag(sparkTag))}
              >
                <IconTag size={13} className="tag-row-icon" />
                <span className="tag-row-name">{name}</span>
                {count > 0 && <span className="tag-row-count">{count}</span>}
              </button>
              {sparkCount > 0 && (
                <button
                  className="tag-row-sparks"
                  title={`${sparkCount} spark${sparkCount === 1 ? '' : 's'} tagged ${sparkTag}: show in Sparks`}
                  onClick={() => onOpenSparkTag(sparkTag)}
                >
                  <IconZap size={11} />
                  {sparkCount}
                </button>
              )}
            </div>
          );
        }} />
      </div>
    </div>
  );
});

export { TagsPanel };
