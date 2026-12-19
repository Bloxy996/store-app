import { useEffect, useMemo, useState } from 'react';

import { IconChevronDown, IconChevronRight } from '../../components/icons.jsx';
import { bestLinkTextFor } from '../../lib/linkGraph.js';
import { buildMentionMatcher, findMentions, linkMentions, repointLinks, unmadeLinkGroups } from '../../lib/linkReports.js';

// ---------------------------------------------------------------------------
// The Links tab's two reports (lib/linkReports.js does the finding):
// unmade links, with near-duplicate names grouped so they can be pointed
// at one note, and unlinked mentions. With a note open they are about
// that note; with none they cover every note of the current space.
// ---------------------------------------------------------------------------
const PAGE = 40;
const stripExt = (name) => name.replace(/\.[^.]+$/i, '');

function Section({ title, count, open, onToggle, children }) {
  return (
    <>
      <button className="rs-section-title rs-section-toggle" onClick={onToggle} aria-expanded={open}>
        {open ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}
        {title} {count !== null && <span className="rs-count">{count}</span>}
      </button>
      {open && children}
    </>
  );
}

function UnmadeGroup({ group, linkIndex, busy, onPoint, onCreate, onOpenFile }) {
  const [openKey, setOpenKey] = useState(null);
  const options = [
    ...group.existing.map((r) => ({ value: `note:${r.id}`, label: `${r.baseName} (exists)`, to: bestLinkTextFor(r, linkIndex) })),
    // Every spelling of the group, the ones only other notes use included; one that is the only name listed is no choice.
    ...(group.spellings || group.names)
      .filter((n) => group.names.some((m) => m.key !== n.key))
      .map((n) => ({ value: `name:${n.key}`, label: n.target, to: n.target, key: n.key }))
  ];
  return (
    <div className="rs-report-group">
      {group.names.map((name) => (
        <div key={name.key}>
          <div className="rs-report-row">
            <button className="rs-report-name" onClick={() => setOpenKey(openKey === name.key ? null : name.key)} title="Show the notes that link to it">
              {name.target} <span className="rs-count">{name.total}</span>
            </button>
            {!name.isAsset && onCreate && (
              <button className="ui-btn rs-report-btn" disabled={busy} onClick={() => onCreate(name)} title={`Create the note "${name.target.split('/').pop()}"`}>
                Create
              </button>
            )}
          </div>
          {openKey === name.key &&
            name.sources.map((s) => (
              <button key={s.file.id} className="toc-row rs-report-source" onClick={() => onOpenFile(s.file.id)} title={s.file.name}>
                {stripExt(s.file.name)} {s.count > 1 && <span className="rs-count">{s.count}</span>}
              </button>
            ))}
        </div>
      ))}
      {options.length > 0 && onPoint && (
        <select
          className="ui-select rs-report-select"
          value=""
          disabled={busy}
          onChange={(e) => {
            const pick = options.find((o) => o.value === e.target.value);
            if (pick) onPoint(group, pick);
          }}
          aria-label="Point these links to one note"
        >
          <option value="">Point {group.names.length > 1 ? 'all' : 'it'} to…</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

function MentionLine({ hit }) {
  const start = Math.max(0, hit.col - 30);
  return (
    <span className="rs-report-line">
      {start > 0 ? '…' : ''}
      {hit.line.slice(start, hit.col)}
      <mark>{hit.text}</mark>
      {hit.line.slice(hit.col + hit.text.length, hit.col + hit.text.length + 40)}
    </span>
  );
}

function LinkReports({ file, files, linksByFileId, linkIndex, getBody, indexVersion, ensureIndexed, onRewriteNote, onCreateNote, onOpenFile }) {
  const [unmadeOpen, setUnmadeOpen] = useState(true);
  const [mentionsOpen, setMentionsOpen] = useState(!!file);
  const [shownGroups, setShownGroups] = useState(PAGE);
  const [shownNotes, setShownNotes] = useState(PAGE);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [confirmAll, setConfirmAll] = useState(false);
  const fileId = file?.id || null;

  useEffect(() => {
    ensureIndexed?.();
  }, [ensureIndexed]);
  useEffect(() => {
    setMentionsOpen(!!fileId);
    setShownGroups(PAGE);
    setShownNotes(PAGE);
    setNote('');
    setConfirmAll(false);
  }, [fileId]);

  const notes = useMemo(() => files.filter((f) => f.kind === 'note'), [files]);
  const groups = useMemo(() => {
    if (!unmadeOpen) return [];
    const all = unmadeLinkGroups(notes, linksByFileId, linkIndex);
    if (!fileId) return all;
    // With a note open, only its own links are listed and repointed.
    return all
      .map((g) => ({
        ...g,
        spellings: g.names,
        names: g.names
          .map((n) => {
            const sources = n.sources.filter((s) => s.file.id === fileId);
            return { ...n, sources, total: sources.reduce((sum, s) => sum + s.count, 0) };
          })
          .filter((n) => n.sources.length)
      }))
      .filter((g) => g.names.length);
  }, [unmadeOpen, notes, linksByFileId, linkIndex, fileId]);
  const unmadeCount = groups.reduce((n, g) => n + g.names.length, 0);

  // [{ file, matcher, hits }]: with a note open, the other notes' names in
  // it, then its own name in other notes.
  const mentions = useMemo(() => {
    if (!mentionsOpen) return [];
    const all = buildMentionMatcher(linkIndex.records);
    const scan = (f, matcher) => ({ file: f, matcher, hits: findMentions(getBody(f.id) || '', matcher, f.id) });
    if (!fileId) return notes.map((f) => scan(f, all)).filter((e) => e.hits.length).sort((a, b) => a.file.name.localeCompare(b.file.name));
    const self = linkIndex.records.find((r) => r.id === fileId);
    const own = self && buildMentionMatcher([self]);
    // A name two notes share is not offered as a link.
    const unique = own && all?.byName.get(self.baseName.trim().toLowerCase()) === self;
    const elsewhere = unique ? notes.filter((f) => f.id !== fileId).map((f) => scan(f, own)).sort((a, b) => a.file.name.localeCompare(b.file.name)) : [];
    return [scan(file, all), ...elsewhere].filter((e) => e.hits.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mentionsOpen, notes, linkIndex, getBody, indexVersion, fileId]);
  const mentionCount = mentions.reduce((n, e) => n + e.hits.length, 0);
  useEffect(() => setConfirmAll(false), [mentionCount]);

  // Runs [{ file, change }] one note at a time; `change(text)` returns the new text.
  const run = async (jobs, done) => {
    if (busy || !onRewriteNote) return;
    const failed = [];
    let changed = 0;
    for (let i = 0; i < jobs.length; i += 1) {
      setBusy(`Working… ${i + 1}/${jobs.length}`);
      try {
        const r = await onRewriteNote(jobs[i].file.id, jobs[i].change);
        if (r && r.before !== r.after) changed += 1;
      } catch (err) {
        failed.push(`${stripExt(jobs[i].file.name)}: ${err.message}`);
      }
    }
    setBusy('');
    setConfirmAll(false);
    setNote(`${done} in ${changed} note${changed === 1 ? '' : 's'}.${failed.length ? ` Not changed: ${failed.join('; ')}` : ''}`);
  };

  const pointGroup = (group, pick) => {
    const from = group.names.filter((n) => n.key !== pick.key);
    const keys = new Set(from.map((n) => n.key));
    const sources = new Map();
    from.forEach((n) => n.sources.forEach((s) => sources.set(s.file.id, s.file)));
    run(
      Array.from(sources.values()).map((f) => ({ file: f, change: (text) => repointLinks(text, keys, pick.to) })),
      `Links now point to ${pick.to}`
    );
  };
  const createNote = async (name) => {
    if (busy) return;
    setBusy('Creating…');
    try {
      await onCreateNote(name.target.split('/').pop());
      setNote('');
    } catch (err) {
      setNote(`Not created: ${err.message}`);
    }
    setBusy('');
  };
  // Links the mentions `pick` chooses in one listed note; refuses text that is no longer what was listed.
  const linkJob = (entry, pick) => {
    const listed = getBody(entry.file.id) || '';
    return {
      file: entry.file,
      change: (text) => {
        if (text !== listed) throw new Error('the note changed since it was listed; look again');
        return linkMentions(text, entry.matcher, entry.file.id, linkIndex, pick);
      }
    };
  };

  return (
    <>
      <p className="muted small rs-report-scope">{file ? 'For this note:' : 'No note is open, so these cover every note in this space.'}</p>
      <Section title="Unmade links" count={unmadeOpen ? unmadeCount : null} open={unmadeOpen} onToggle={() => setUnmadeOpen((v) => !v)}>
        {groups.length === 0 && <p className="muted small empty-hint">Every link points to a note that exists.</p>}
        {groups.slice(0, shownGroups).map((g) => (
          <UnmadeGroup key={g.names[0].key} group={g} linkIndex={linkIndex} busy={!!busy} onPoint={onRewriteNote && pointGroup} onCreate={onCreateNote && createNote} onOpenFile={onOpenFile} />
        ))}
        {groups.length > shownGroups && (
          <button className="ui-btn ghost rs-report-more" onClick={() => setShownGroups((n) => n + PAGE)}>
            Show more ({groups.length - shownGroups} left)
          </button>
        )}
      </Section>
      <Section title="Unlinked mentions" count={mentionsOpen ? mentionCount : null} open={mentionsOpen} onToggle={() => setMentionsOpen((v) => !v)}>
        {mentions.length === 0 && <p className="muted small empty-hint">No note name is written here as plain text.</p>}
        {mentions.length > 0 && onRewriteNote && (
          <div className="rs-report-row rs-report-all">
            {confirmAll ? (
              <>
                <span className="muted small">Link all {mentionCount.toLocaleString()}?</span>
                <button className="ui-btn primary rs-report-btn" disabled={!!busy} onClick={() => run(mentions.map((e) => linkJob(e, () => true)), 'Mentions linked')}>
                  Link
                </button>
                <button className="ui-btn rs-report-btn" onClick={() => setConfirmAll(false)}>
                  Cancel
                </button>
              </>
            ) : (
              <button className="ui-btn rs-report-btn" disabled={!!busy} onClick={() => setConfirmAll(true)}>
                Link all
              </button>
            )}
          </div>
        )}
        {mentions.slice(0, shownNotes).map((entry) => (
          <div key={entry.file.id} className="rs-report-group">
            <div className="rs-report-row">
              <button className="rs-report-name" onClick={() => onOpenFile(entry.file.id)} title={entry.file.name}>
                {entry.file.id === fileId ? 'In this note' : stripExt(entry.file.name)} <span className="rs-count">{entry.hits.length}</span>
              </button>
              {onRewriteNote && entry.hits.length > 1 && (
                <button className="ui-btn rs-report-btn" disabled={!!busy} onClick={() => run([linkJob(entry, () => true)], 'Mentions linked')}>
                  Link {entry.hits.length}
                </button>
              )}
            </div>
            {entry.hits.slice(0, PAGE).map((hit) => (
              <div key={hit.n} className="rs-report-row rs-report-hit">
                <MentionLine hit={hit} />
                {onRewriteNote && (
                  <button className="ui-btn rs-report-btn" disabled={!!busy} onClick={() => run([linkJob(entry, (m) => m.n === hit.n)], 'Mention linked')} title={`Make it a link to ${hit.target.baseName}`}>
                    Link
                  </button>
                )}
              </div>
            ))}
            {entry.hits.length > PAGE && <p className="muted small empty-hint">{entry.hits.length - PAGE} more in this note.</p>}
          </div>
        ))}
        {mentions.length > shownNotes && (
          <button className="ui-btn ghost rs-report-more" onClick={() => setShownNotes((n) => n + PAGE)}>
            Show more ({mentions.length - shownNotes} notes left)
          </button>
        )}
      </Section>
      {(busy || note) && <p className="muted small rs-report-status">{busy || note}</p>}
    </>
  );
}

export { LinkReports };
