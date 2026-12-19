import { useMemo } from 'react';

import { IconZap } from '../../components/icons.jsx';

// `sparksByFileId` (Map fileId -> Spark[]) and `onOpenSparksForFile` both
// ride along on the shared `handlers` object already threaded into
// EditorContent (same as `handlers.allTags`) — no new prop plumbing needed
// through PaneNode/LeafPane.
function SparkFileMentions({ fileId, sparksByFileId, onOpenSparksForFile }) {
  const sparks = sparksByFileId?.get(fileId);
  if (!sparks || sparks.length === 0) return null;
  return (
    <button className="spark-file-mentions" onClick={() => onOpenSparksForFile(fileId)}>
      <IconZap size={13} />
      {sparks.length === 1 ? '1 spark links here' : `${sparks.length} sparks link here`}
    </button>
  );
}

// Under a note named YYYY-MM-DD (a daily note), in both edit and reading
// view: the sparks captured that day, in local time. Read from the sparks, nothing is written to the note.
const DAY_NAME = /^(\d{4})-(\d{2})-(\d{2})\.md$/i;
const DAY_SPARKS_SHOWN = 30;

// `docked`: a strip under the editor (edit mode) instead of in the page flow.
function DaySparks({ fileName, sparks, onOpenSpark, docked }) {
  const day = DAY_NAME.exec(fileName || '');
  const list = useMemo(() => {
    if (!day || !sparks?.length) return [];
    const from = new Date(+day[1], +day[2] - 1, +day[3]).getTime();
    const to = new Date(+day[1], +day[2] - 1, +day[3] + 1).getTime();
    return sparks.filter((s) => s.createdAt >= from && s.createdAt < to).sort((a, b) => a.createdAt - b.createdAt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileName, sparks]);
  if (!list.length) return null;
  return (
    <section className={`day-sparks ${docked ? 'docked' : ''}`}>
      <h4>
        <IconZap size={13} />
        {list.length === 1 ? '1 spark from this day' : `${list.length} sparks from this day`}
      </h4>
      {list.slice(0, DAY_SPARKS_SHOWN).map((s) => (
        <button key={s.id} className="day-spark" onClick={() => onOpenSpark?.(s.text ? { query: s.text.slice(0, 80) } : { id: s.id })} title="Show in Sparks">
          <time>{new Date(s.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
          <span>{s.text || (s.videoFileIds?.length ? 'Video' : s.audioFileIds?.length ? 'Audio' : s.imageFileIds?.length ? 'Picture' : '')}</span>
          {s.category && <small>{s.category}</small>}
        </button>
      ))}
      {list.length > DAY_SPARKS_SHOWN && <p className="muted small">and {list.length - DAY_SPARKS_SHOWN} more</p>}
    </section>
  );
}

export { SparkFileMentions, DaySparks };
