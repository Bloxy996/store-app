// What the browser can take from the screen for a spark, the site's
// counterpart of the Sparks app's Screenshot, Phone sound and Screen
// recording buttons (android/README.md). All go through getDisplayMedia: the browser asks
// which screen, window or tab to share. Phone browsers do not have it, so
// none is offered there.
const canCaptureScreen = () => !!navigator.mediaDevices?.getDisplayMedia;

const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

// One still picture of the screen, window or tab the person picks, as a
// PNG File. null when they cancel the browser's prompt.
async function takeScreenshot() {
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  } catch {
    return null;
  }
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    // The first frames can still be the browser's own picker closing.
    await new Promise((resolve) => setTimeout(resolve, 300));
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return blob ? new File([blob], `screenshot-${stamp()}.png`, { type: 'image/png' }) : null;
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}

// The sound of a tab, window or screen the person picks, as a stream with
// audio only. Throws 'none' when they cancel, 'silent' when what they
// picked shares no sound (the "Also share audio" box was left unticked, or
// the browser cannot share sound for that choice).
async function playingSoundStream() {
  let stream;
  try {
    // Browsers refuse a request for sound alone; the picture is dropped.
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
  } catch {
    throw new Error('none');
  }
  stream.getVideoTracks().forEach((t) => t.stop());
  const audio = stream.getAudioTracks();
  if (!audio.length) throw new Error('silent');
  return new MediaStream(audio);
}

// The picture of a screen, window or tab the person picks, with its sound
// where the browser shares it (Chrome and Edge, with the box ticked).
// Throws 'none' when they cancel.
async function screenVideoStream() {
  try {
    return await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
  } catch {
    throw new Error('none');
  }
}

export { screenVideoStream, canCaptureScreen, takeScreenshot, playingSoundStream, stamp };
