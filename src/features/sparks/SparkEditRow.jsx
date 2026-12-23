import { useMemo, useState } from 'react';

import { allSparkCategoryPaths, cleanCategoryPath, isVideoSpark, sanitizeSparkField } from '../../lib/sparkStore.js';
import { CategoryField, NoteLinker } from './SparkCaptureForm.jsx';
import { SparkAudioPicker } from './SparkAudio.jsx';
import { SparkImagePicker, imagesFromPaste } from './SparkImages.jsx';

// A spark opened for editing in the list: its text, category and linked
// notes/files, and for an image, audio or video spark its pictures, clips or
// videos (text is the caption). `onSave(changes, newImageFiles, newClipFiles,
// clipField, splitMedia)` gets the changed fields (`clipField`: 'audioFileIds' or
// 'videoFileIds', where the new clips go); the caller uploads the new files, appends their ids and splits the result when asked. `uploadImages` being
// absent (no direct Google sign-in) leaves pictures removable only.
function SparkEditRow({ spark, sparks, token, filesMeta, getBody, busy, canAddImages, onSave, onCancel }) {
  // The spark as it was when editing began.
  const [spark0] = useState(spark);
  const [links0] = useState(spark.linkedFileIds || []);
  const [images0] = useState(spark.imageFileIds || []);
  const isVideo = isVideoSpark(spark0);
  const clipField = isVideo ? 'videoFileIds' : 'audioFileIds';
  // Its clips or videos: the pickers and the save treat both alike.
  const [audio0] = useState(spark[clipField] || []);
  const isAudio = audio0.length > 0;
  const isImage = !isAudio && images0.length > 0;
  const [audioIds, setAudioIds] = useState(audio0);
  const [audioFiles, setAudioFiles] = useState([]);
  const [imageIds, setImageIds] = useState(images0);
  const [imageFiles, setImageFiles] = useState([]);
  const [saving, setSaving] = useState(false);
  const [recording, setRecording] = useState(false);
  const [splitMedia, setSplitMedia] = useState(false);
  const [text, setText] = useState(spark.text);
  const [category, setCategory] = useState(spark.category);
  const [linkedFileIds, setLinkedFileIds] = useState(links0);
  const existingPaths = useMemo(() => allSparkCategoryPaths(sparks), [sparks]);
  const cleanText = sanitizeSparkField(text);
  const cleanCategory = cleanCategoryPath(category);
  const mediaCount = isAudio ? audioIds.length + audioFiles.length : isImage ? imageIds.length + imageFiles.length : 0;
  // Blank is a real category state: the Android capture panel sends those
  // sparks to the Inbox, and they must remain editable there.
  const canSave = !busy && !saving && !recording && (isAudio ? mediaCount > 0 : isImage ? mediaCount > 0 : cleanText);
  // Only what was changed here, so a save made elsewhere meanwhile (a
  // spelling fix, a move) is not undone by this one.
  const save = async () => {
    if (!canSave) return;
    const changes = {};
    if (text !== spark0.text) changes.text = cleanText;
    if (category !== spark0.category) changes.category = cleanCategory;
    if (linkedFileIds !== links0) changes.linkedFileIds = linkedFileIds;
    if (imageIds !== images0) changes.imageFileIds = imageIds;
    if (audioIds !== audio0) changes[clipField] = audioIds;
    setSaving(true);
    try {
      await onSave(changes, imageFiles, audioFiles, clipField, splitMedia);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="spark-edit-row">
      {isImage && <SparkImagePicker token={token} ids={imageIds} files={imageFiles} onIds={setImageIds} onFiles={setImageFiles} disabled={!canAddImages} disabledWhy="Adding images requires direct Google sign-in" />}
      {isAudio && <SparkAudioPicker kind={isVideo ? 'video' : 'audio'} token={token} ids={audioIds} files={audioFiles} onIds={setAudioIds} onFiles={setAudioFiles} onRecording={setRecording} disabled={!canAddImages} disabledWhy="Adding audio and video requires direct Google sign-in" />}
      <textarea
        className="spark-textarea"
        rows={2}
        autoFocus
        aria-label={isImage || isAudio ? 'Caption' : 'Spark text'}
        placeholder={isImage || isAudio ? 'Caption (optional)…' : undefined}
        onPaste={(e) => {
          const pasted = isImage && canAddImages ? imagesFromPaste(e) : [];
          if (!pasted.length) return;
          e.preventDefault();
          setImageFiles((f) => [...f, ...pasted]);
        }}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            save();
          } else if (e.key === 'Escape') onCancel();
        }}
      />
      <CategoryField value={category} onChange={setCategory} existingPaths={existingPaths} />
      {mediaCount > 1 && (
        <label className="spark-import-option">
          <input type="checkbox" checked={splitMedia} onChange={(e) => setSplitMedia(e.target.checked)} />
          Split into one spark per file when saving
        </label>
      )}
      <NoteLinker filesMeta={filesMeta} getBody={getBody} linkedIds={linkedFileIds} onChange={setLinkedFileIds} />
      <div className="spark-capture-actions">
        <button className="btn-secondary spark-add-btn" onClick={onCancel}>Cancel</button>
        <button className="btn-primary" onClick={save} disabled={!canSave}>{saving ? 'Saving…' : 'Save'}</button>
      </div>
    </div>
  );
}

export { SparkEditRow };
