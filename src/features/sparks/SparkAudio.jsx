import React, { useEffect, useRef, useState } from 'react';

import { IconAudio, IconVideo, IconEdit, IconLink2, IconLoader, IconTrash, IconX } from '../../components/icons.jsx';
import { useDriveImageUrl } from '../../hooks/useDriveImageUrl.js';
import { canCaptureScreen, playingSoundStream, screenVideoStream, stamp } from '../../lib/screenCapture.js';
import { SPARK_MAX_FILE_BYTES, SPARK_PREVIEW_LIMIT } from '../../lib/sparkStore.js';
import { NEAR_TITLE } from '../../lib/sparkSorts.js';
import { SparkTagEditor } from './SparkTags.jsx';

// Audio and video sparks: a spark whose main content is one or more audio
// clips (`audioFileIds`) or videos (`videoFileIds`), with its text as their
// caption. They are filed, linked and tagged like any spark; only the
// display differs (a player per clip). `kind` is 'audio' (the default) or
// 'video' throughout this file.
const KINDS = {
  audio: { Icon: IconAudio, noun: 'clip', label: 'Audio', accept: 'audio/*', idsOf: (s) => s.audioFileIds },
  video: { Icon: IconVideo, noun: 'video', label: 'Video', accept: 'video/*', idsOf: (s) => s.videoFileIds }
};
const Player = ({ kind, ...rest }) => (kind === 'video' ? <video className="spark-video-player" controls playsInline {...rest} /> : <audio className="spark-audio-player" controls {...rest} />);

// A saved clip. Its bytes are fetched when Play is first pressed, so a list
// of audio sparks costs nothing until one is listened to.
function DriveAudio({ token, fileId, kind = 'audio' }) {
  const [wanted, setWanted] = useState(false);
  const { url, error } = useDriveImageUrl(token, wanted ? fileId : null);
  const { Icon } = KINDS[kind];
  if (url) return <Player kind={kind} src={url} autoPlay />;
  return (
    <button className="btn-secondary spark-audio-load" disabled={wanted && !error} onClick={() => setWanted(true)}>
      {wanted && !error ? <IconLoader size={14} /> : <Icon size={14} />} {error ? 'Could not load, try again' : wanted ? 'Loading…' : 'Play'}
    </button>
  );
}

function LocalAudio({ file, kind = 'audio' }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const made = URL.createObjectURL(file);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [file]);
  return url ? <Player kind={kind} src={url} /> : null;
}

const RECORDING_TYPES = {
  audio: [
    ['audio/webm', 'webm'],
    ['audio/mp4', 'm4a'],
    ['audio/ogg', 'ogg']
  ],
  video: [
    ['video/webm', 'webm'],
    ['video/mp4', 'mp4']
  ]
};
// What each recording source is, and what to say when it cannot start.
const SOURCES = {
  mic: { kind: 'audio', open: () => navigator.mediaDevices.getUserMedia({ audio: true }), blocked: 'The microphone is blocked or missing.' },
  playing: { kind: 'audio', open: playingSoundStream },
  // The camera with the microphone, or without it when that is blocked.
  camera: {
    kind: 'video',
    open: () => navigator.mediaDevices.getUserMedia({ video: true, audio: true }).catch(() => navigator.mediaDevices.getUserMedia({ video: true })),
    blocked: 'The camera is blocked or missing.'
  },
  screen: { kind: 'video', open: screenVideoStream }
};
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

// Records a clip; `onDone(file)` gets it on Stop. `start('mic')` records
// the microphone, `start('playing')` the sound of a tab, window or screen
// the browser lets the person pick (lib/screenCapture.js), `start('camera')`
// a video from the camera and `start('screen')` a video of what they pick.
// A take stops by itself at SPARK_MAX_FILE_BYTES and is kept.
function useRecorder(onDone) {
  const [seconds, setSeconds] = useState(null); // null: not recording
  const [error, setError] = useState('');
  const recRef = useRef(null);
  const goneRef = useRef(false);
  const stop = () => recRef.current?.state === 'recording' && recRef.current.stop();
  // Leaving the form mid-recording releases the source and drops the clip.
  useEffect(
    () => {
      goneRef.current = false;
      return () => {
        goneRef.current = true;
        const rec = recRef.current;
        if (!rec) return;
        rec.ondataavailable = null;
        rec.onstop = null;
        rec.stream.getTracks().forEach((t) => t.stop());
      };
    },
    []
  );
  const start = async (source = 'mic') => {
    setError('');
    const { kind, open, blocked } = SOURCES[source];
    let stream;
    try {
      stream = await open();
    } catch (err) {
      if (blocked) setError(blocked);
      else if (err.message === 'silent') setError('No sound was shared. In Chrome or Edge, pick a tab or screen and tick the box to share its sound; other browsers cannot share sound.');
      return;
    }
    // The form was left while the browser was still asking.
    if (goneRef.current) return stream.getTracks().forEach((t) => t.stop());
    const [type, ext] = RECORDING_TYPES[kind].find(([t]) => MediaRecorder.isTypeSupported(t)) || ['', 'webm'];
    const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks = [];
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    let bytes = 0;
    rec.ondataavailable = (e) => {
      if (!e.data.size) return;
      chunks.push(e.data);
      bytes += e.data.size;
      if (bytes >= SPARK_MAX_FILE_BYTES - 8 * 1024 * 1024 && rec.state === 'recording') {
        setError('Stopped at 200 MB, the most one spark file can be.');
        rec.stop();
      }
    };
    rec.onstop = () => {
      clearInterval(timer);
      stream.getTracks().forEach((t) => t.stop());
      recRef.current = null;
      setSeconds(null);
      const mime = (rec.mimeType || type || `${kind}/webm`).split(';')[0];
      if (chunks.length) onDone(new File(chunks, `${kind === 'video' ? source : 'recording'}-${stamp()}.${ext}`, { type: mime }));
    };
    // The browser's own "Stop sharing" ends the take too.
    stream.getTracks().forEach((t) => t.addEventListener('ended', stop));
    recRef.current = rec;
    setSeconds(0);
    // In pieces, so the size is known while it runs.
    rec.start(1000);
  };
  return { recording: seconds !== null, seconds, error, start, stop };
}

const canRecord = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

// A phone or tablet: `capture` on a file input opens its camera.
const HAS_TOUCH_CAMERA = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;

// The clips or videos of a spark being written or edited: `ids` already
// saved, `files` still to upload. Add by recording or by picking files.
// `onRecording(bool)` lets the form hold its save while a take is running,
// since the take only becomes a file on Stop.
function SparkAudioPicker({ kind = 'audio', token, ids = [], files, onIds, onFiles, onRecording, disabled, disabledWhy }) {
  const { Icon, noun, label, accept } = KINDS[kind];
  const video = kind === 'video';
  const [tooLarge, setTooLarge] = useState(false);
  const inputRef = useRef(null);
  const cameraRef = useRef(null);
  const filesRef = useRef(files);
  filesRef.current = files;
  const recorder = useRecorder((file) => onFiles([...filesRef.current, file]));
  const { recording } = recorder;
  useEffect(() => {
    onRecording?.(recording);
    return () => onRecording?.(false);
  }, [recording]); // eslint-disable-line react-hooks/exhaustive-deps
  const add = (list) => {
    const all = Array.from(list || []).filter((f) => f.type.startsWith(`${kind}/`));
    const more = all.filter((f) => f.size <= SPARK_MAX_FILE_BYTES);
    setTooLarge(more.length < all.length);
    if (more.length) onFiles([...files, ...more]);
  };
  const total = ids.length + files.length;
  const shownIds = ids.slice(0, SPARK_PREVIEW_LIMIT);
  const shownFiles = files.slice(0, SPARK_PREVIEW_LIMIT - shownIds.length);
  const hidden = total - shownIds.length - shownFiles.length;
  return (
    <div className="spark-audio-pick">
      {shownIds.map((id) => (
        <span className="spark-audio-pick-item" key={id}>
          <DriveAudio token={token} fileId={id} kind={kind} />
          <button className="icon-btn" aria-label={`Remove ${noun}`} onClick={() => onIds(ids.filter((x) => x !== id))}>
            <IconX size={12} />
          </button>
        </span>
      ))}
      {shownFiles.map((f, i) => (
        <span className="spark-audio-pick-item" key={`${f.name}-${i}`}>
          <LocalAudio file={f} kind={kind} />
          <button className="icon-btn" aria-label={`Remove ${f.name}`} onClick={() => onFiles(files.filter((x) => x !== f))}>
            <IconX size={12} />
          </button>
        </span>
      ))}
      {total > 0 && (
        <span className="muted small">
          {total} {kind === 'video' ? 'video' : 'audio file'}{total === 1 ? '' : 's'}
          {hidden > 0 && ` · ${hidden} more not shown`}
        </span>
      )}
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple
        className="spark-file-input-hidden"
        onChange={(e) => {
          add(e.target.files);
          e.target.value = '';
        }}
      />
      {video && HAS_TOUCH_CAMERA && (
        <input
          ref={cameraRef}
          type="file"
          accept="video/*"
          capture="environment"
          className="spark-file-input-hidden"
          onChange={(e) => {
            add(e.target.files);
            e.target.value = '';
          }}
        />
      )}
      <span className="spark-audio-pick-buttons">
        {(canRecord() || (video && HAS_TOUCH_CAMERA)) &&
          (recorder.recording ? (
            <button className="btn-secondary spark-audio-recording" onClick={recorder.stop}>
              <span className="spark-audio-dot" /> Stop {clock(recorder.seconds)}
            </button>
          ) : video ? (
            <>
              {HAS_TOUCH_CAMERA ? (
                <button className="btn-secondary" onClick={() => cameraRef.current?.click()} disabled={disabled} title={disabled ? disabledWhy : 'Record a video with the camera; the text becomes the caption'}>
                  <IconVideo size={14} /> Record camera
                </button>
              ) : (
                <button className="btn-secondary" onClick={() => recorder.start('camera')} disabled={disabled} title={disabled ? disabledWhy : 'Record a video from the camera, with the microphone; the text becomes the caption'}>
                  <IconVideo size={14} /> Record camera
                </button>
              )}
              {canCaptureScreen() && (
                <button className="btn-secondary" onClick={() => recorder.start('screen')} disabled={disabled} title={disabled ? disabledWhy : 'Record a video of a screen, window or tab you pick; in Chrome and Edge, tick the box to record its sound too'}>
                  <IconVideo size={14} /> Record screen
                </button>
              )}
            </>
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
        <button className="btn-secondary" onClick={() => inputRef.current?.click()} disabled={disabled || recorder.recording} title={disabled ? disabledWhy : `One or more ${kind} files make this ${video ? 'a video' : 'an audio'} spark; the text becomes their caption`}>
          <Icon size={14} /> {ids.length + files.length ? `Add ${kind}` : label}
        </button>
        {recorder.error && <span className="muted small">{recorder.error}</span>}
        {tooLarge && <span className="muted small">Left out: a file over 200 MB.</span>}
      </span>
    </div>
  );
}

// One row: caption, a player per clip or video, then the usual spark details.
const SparkAudioCard = React.memo(function SparkAudioCard({ kind = 'audio', spark: s, index, token, selectable, selected, showCategory, fileNames, busy, knownTags, onToggle, onOpenNote, onDelete, onDragStart, onAddTags, onRemoveTag, onPickTag, onEdit, near }) {
  return (
    <div className={`spark-audio-card ${selected ? 'selected' : ''}`} draggable={selectable} onDragStart={selectable ? (e) => onDragStart(e, s.id) : undefined}>
      {selectable && <input type="checkbox" aria-label="Select" checked={selected} onClick={(e) => onToggle(s.id, index, e.shiftKey)} onChange={() => {}} />}
      <div className="spark-audio-body">
        {s.text && <div className="spark-audio-caption">{s.text}</div>}
        <div className="spark-audio-clips">
          {KINDS[kind].idsOf(s).map((id) => (
            <DriveAudio key={id} token={token} fileId={id} kind={kind} />
          ))}
        </div>
        <div className="spark-row-meta">
          {near && <span className="spark-row-score" title={NEAR_TITLE}>{near}</span>}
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
              <button className="icon-btn spark-delete-btn" title={`Edit ${kind === 'video' ? 'videos' : 'clips'}, caption, category and links`} disabled={busy} onClick={() => onEdit(s.id)}>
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
