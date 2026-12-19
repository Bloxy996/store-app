import React, { useEffect, useRef, useState } from 'react';

import { IconAudio, IconEdit, IconLink2, IconLoader, IconTrash, IconX } from '../../components/icons.jsx';
import { useDriveImageUrl } from '../../hooks/useDriveImageUrl.js';
import { canCaptureScreen, playingSoundStream, stamp } from '../../lib/screenCapture.js';
import { SparkTagEditor } from './SparkTags.jsx';

// Audio sparks: a spark whose main content is one or more audio clips
// (`audioFileIds`), with its text as their caption. They are filed, linked
// and tagged like any spark; only the display differs (a player per clip).

// A saved clip. Its bytes are fetched when Play is first pressed, so a list
// of audio sparks costs nothing until one is listened to.
function DriveAudio({ token, fileId }) {
  const [wanted, setWanted] = useState(false);
  const { url, error } = useDriveImageUrl(token, wanted ? fileId : null);
  if (url) return <audio className="spark-audio-player" src={url} controls autoPlay />;
  return (
    <button className="btn-secondary spark-audio-load" disabled={wanted && !error} onClick={() => setWanted(true)}>
      {wanted && !error ? <IconLoader size={14} /> : <IconAudio size={14} />} {error ? 'Could not load, try again' : wanted ? 'Loading…' : 'Play'}
    </button>
  );
}

function LocalAudio({ file }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const made = URL.createObjectURL(file);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [file]);
  return url ? <audio className="spark-audio-player" src={url} controls /> : null;
}

const RECORDING_TYPES = [
  ['audio/webm', 'webm'],
  ['audio/mp4', 'm4a'],
  ['audio/ogg', 'ogg']
];
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

// Records a clip; `onDone(file)` gets it on Stop. `start('mic')` records
// the microphone, `start('playing')` the sound of a tab, window or screen
// the browser lets the person pick (lib/screenCapture.js).
function useRecorder(onDone) {
  const [seconds, setSeconds] = useState(null); // null: not recording
  const [error, setError] = useState('');
  const recRef = useRef(null);
  const stop = () => recRef.current?.state === 'recording' && recRef.current.stop();
  // Leaving the form mid-recording releases the source and drops the clip.
  useEffect(
    () => () => {
      const rec = recRef.current;
      if (!rec) return;
      rec.ondataavailable = null;
      rec.onstop = null;
      rec.stream.getTracks().forEach((t) => t.stop());
    },
    []
  );
  const start = async (source = 'mic') => {
    setError('');
    let stream;
    try {
      stream = source === 'playing' ? await playingSoundStream() : await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      if (source !== 'playing') setError('The microphone is blocked or missing.');
      else if (err.message === 'silent') setError('No sound was shared. In Chrome or Edge, pick a tab or screen and tick the box to share its sound; other browsers cannot share sound.');
      return;
    }
    const [type, ext] = RECORDING_TYPES.find(([t]) => MediaRecorder.isTypeSupported(t)) || ['', 'webm'];
    const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks = [];
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      clearInterval(timer);
      stream.getTracks().forEach((t) => t.stop());
      recRef.current = null;
      setSeconds(null);
      const mime = (rec.mimeType || type || 'audio/webm').split(';')[0];
      if (chunks.length) onDone(new File(chunks, `recording-${stamp()}.${ext}`, { type: mime }));
    };
    // The browser's own "Stop sharing" ends the take too.
    stream.getTracks().forEach((t) => t.addEventListener('ended', stop));
    recRef.current = rec;
    setSeconds(0);
    rec.start();
  };
  return { recording: seconds !== null, seconds, error, start, stop };
}

const canRecord = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

// The clips of a spark being written or edited: `ids` already saved,
// `files` still to upload. Add by recording or by picking audio files.
// `onRecording(bool)` lets the form hold its save while a take is running,
// since the take only becomes a file on Stop.
function SparkAudioPicker({ token, ids = [], files, onIds, onFiles, onRecording, disabled, disabledWhy }) {
  const inputRef = useRef(null);
  const filesRef = useRef(files);
  filesRef.current = files;
  const recorder = useRecorder((file) => onFiles([...filesRef.current, file]));
  const { recording } = recorder;
  useEffect(() => {
    onRecording?.(recording);
    return () => onRecording?.(false);
  }, [recording]); // eslint-disable-line react-hooks/exhaustive-deps
  const add = (list) => {
    const more = Array.from(list || []).filter((f) => f.type.startsWith('audio/'));
    if (more.length) onFiles([...files, ...more]);
  };
  return (
    <div className="spark-audio-pick">
      {ids.map((id) => (
        <span className="spark-audio-pick-item" key={id}>
          <DriveAudio token={token} fileId={id} />
          <button className="icon-btn" aria-label="Remove clip" onClick={() => onIds(ids.filter((x) => x !== id))}>
            <IconX size={12} />
          </button>
        </span>
      ))}
      {files.map((f, i) => (
        <span className="spark-audio-pick-item" key={`${f.name}-${i}`}>
          <LocalAudio file={f} />
          <button className="icon-btn" aria-label={`Remove ${f.name}`} onClick={() => onFiles(files.filter((x) => x !== f))}>
            <IconX size={12} />
          </button>
        </span>
      ))}
      <input
        ref={inputRef}
        type="file"
        accept="audio/*"
        multiple
        className="spark-file-input-hidden"
        onChange={(e) => {
          add(e.target.files);
          e.target.value = '';
        }}
      />
      <span className="spark-audio-pick-buttons">
        {canRecord() &&
          (recorder.recording ? (
            <button className="btn-secondary spark-audio-recording" onClick={recorder.stop}>
              <span className="spark-audio-dot" /> Stop {clock(recorder.seconds)}
            </button>
          ) : (
            <>
              <button className="btn-secondary" onClick={() => recorder.start('mic')} disabled={disabled} title={disabled ? disabledWhy : 'Record from the microphone; the text becomes the caption'}>
                <IconAudio size={14} /> Record
              </button>
              {canCaptureScreen() && (
                <button className="btn-secondary" onClick={() => recorder.start('playing')} disabled={disabled} title={disabled ? disabledWhy : 'Record the sound a tab or the computer is playing (Chrome and Edge): pick it and tick the box to share its sound'}>
                  <IconAudio size={14} /> Record what's playing
                </button>
              )}
            </>
          ))}
        <button className="btn-secondary" onClick={() => inputRef.current?.click()} disabled={disabled || recorder.recording} title={disabled ? disabledWhy : 'One or more audio files make this an audio spark; the text becomes their caption'}>
          <IconAudio size={14} /> {ids.length + files.length ? 'Add audio' : 'Audio'}
        </button>
        {recorder.error && <span className="muted small">{recorder.error}</span>}
      </span>
    </div>
  );
}

// One row: caption, a player per clip, then the usual spark details.
const SparkAudioCard = React.memo(function SparkAudioCard({ spark: s, index, token, selectable, selected, showCategory, fileNames, busy, knownTags, onToggle, onOpenNote, onDelete, onDragStart, onAddTags, onRemoveTag, onPickTag, onEdit }) {
  return (
    <div className={`spark-audio-card ${selected ? 'selected' : ''}`} draggable={selectable} onDragStart={selectable ? (e) => onDragStart(e, s.id) : undefined}>
      {selectable && <input type="checkbox" aria-label="Select" checked={selected} onClick={(e) => onToggle(s.id, index, e.shiftKey)} onChange={() => {}} />}
      <div className="spark-audio-body">
        {s.text && <div className="spark-audio-caption">{s.text}</div>}
        <div className="spark-audio-clips">
          {s.audioFileIds.map((id) => (
            <DriveAudio key={id} token={token} fileId={id} />
          ))}
        </div>
        <div className="spark-row-meta">
          {showCategory && <span className="spark-row-category">{s.category}</span>}
          <span className="muted small">{new Date(s.createdAt).toLocaleDateString()}</span>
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
              <button className="icon-btn spark-delete-btn" title="Edit clips, caption, category and links" disabled={busy} onClick={() => onEdit(s.id)}>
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

export { SparkAudioCard, SparkAudioPicker };
