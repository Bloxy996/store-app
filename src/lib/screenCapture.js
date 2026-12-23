// What the browser can take from the screen for a spark, the site's
// counterpart of the Sparks app's Screenshot, Phone sound and Screen
// recording buttons (android/README.md). All go through getDisplayMedia: the browser asks
// which screen, window or tab to share. Phone browsers do not have it, so
// none is offered there.
import { normalizeDragRect, viewportToSourceRect } from './screenshotSelection.js';

const canCaptureScreen = () => !!navigator.mediaDevices?.getDisplayMedia;

const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

// Freezes `frame` full-screen and returns the drag rectangle in its own
// pixels, or null when the person cancels. This is the desktop-style square
// selection step: the screen is frozen first so the selector itself is never
// in the picture, and a redraw replaces the previous drag.
function selectScreenshotRegion(frame) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'screenshot-select-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', 'Select screenshot region');

    frame.classList.add('screenshot-select-frame');
    overlay.appendChild(frame);

    const box = document.createElement('div');
    box.className = 'screenshot-select-box';
    box.hidden = true;
    overlay.appendChild(box);

    const bar = document.createElement('div');
    bar.className = 'screenshot-select-bar';
    const label = document.createElement('span');
    label.textContent = 'Drag to select; keyboard: arrows move, Shift+arrows resize, Enter saves';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'ui-btn';
    cancel.textContent = 'Cancel';
    bar.append(label, cancel);
    overlay.appendChild(bar);

    let start = null;
    let current = null;
    let pointerId = null;
    let pressOnCancel = false;
    let keyboardRect = null;
    let settled = false;

    const finish = (value) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('keydown', onKey, true);
      overlay.remove();
      resolve(value);
    };

    const draw = (rect) => {
      box.hidden = false;
      box.style.left = `${rect.x}px`;
      box.style.top = `${rect.y}px`;
      box.style.width = `${rect.width}px`;
      box.style.height = `${rect.height}px`;
    };

    overlay.addEventListener('pointerdown', (e) => {
      pointerId = e.pointerId;
      pressOnCancel = e.target.closest('button') === cancel;
      keyboardRect = null;
      overlay.setPointerCapture(pointerId);
      start = { x: e.clientX, y: e.clientY };
      current = start;
      box.hidden = true;
      e.preventDefault();
    });

    overlay.addEventListener('pointermove', (e) => {
      if (pointerId !== e.pointerId || !start) return;
      current = { x: e.clientX, y: e.clientY };
      draw(normalizeDragRect(start, current));
    });

    overlay.addEventListener('pointerup', (e) => {
      if (pointerId !== e.pointerId || !start) return;
      current = { x: e.clientX, y: e.clientY };
      const drag = normalizeDragRect(start, current);
      start = null;
      pointerId = null;
      // A click is a redraw, except a click on Cancel. Starting a real drag
      // even on the bar means its pixels are never impossible to select.
      if (drag.width < 4 || drag.height < 4) {
        box.hidden = true;
        if (pressOnCancel) finish(null);
        pressOnCancel = false;
        return;
      }
      pressOnCancel = false;
      finish(viewportToSourceRect(drag, window.innerWidth, window.innerHeight, frame.width, frame.height));
    });

    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        finish(null);
        return;
      }
      if (e.key.startsWith('Arrow')) {
        e.preventDefault();
        const width0 = Math.max(4, Math.round(window.innerWidth / 2));
        const height0 = Math.max(4, Math.round(window.innerHeight / 2));
        const next = keyboardRect || {
          x: Math.round((window.innerWidth - width0) / 2),
          y: Math.round((window.innerHeight - height0) / 2),
          width: width0,
          height: height0,
        };
        const step = 10;
        if (e.shiftKey) {
          if (e.key === 'ArrowRight') next.width += step;
          if (e.key === 'ArrowLeft') next.width -= step;
          if (e.key === 'ArrowDown') next.height += step;
          if (e.key === 'ArrowUp') next.height -= step;
        } else {
          if (e.key === 'ArrowRight') next.x += step;
          if (e.key === 'ArrowLeft') next.x -= step;
          if (e.key === 'ArrowDown') next.y += step;
          if (e.key === 'ArrowUp') next.y -= step;
        }
        next.width = Math.min(window.innerWidth, Math.max(4, next.width));
        next.height = Math.min(window.innerHeight, Math.max(4, next.height));
        next.x = Math.min(window.innerWidth - next.width, Math.max(0, next.x));
        next.y = Math.min(window.innerHeight - next.height, Math.max(0, next.y));
        keyboardRect = next;
        draw(next);
        return;
      }
      if (e.key === 'Enter' && keyboardRect && e.target !== cancel) {
        e.preventDefault();
        finish(viewportToSourceRect(keyboardRect, window.innerWidth, window.innerHeight, frame.width, frame.height));
      }
    };
    window.addEventListener('keydown', onKey, true);
    cancel.addEventListener('click', () => finish(null));
    document.body.appendChild(overlay);
  });
}

const blobOf = (canvas) => new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));

// A square-selected still picture of the screen, window or tab the person
// picks, as a PNG File. null when they cancel the browser's prompt or the
// selection. After the browser picker closes the stream's first settled frame
// is frozen, then they drag the part to keep — like a computer's screenshot
// selection — rather than saving the whole screen.
async function takeScreenshot() {
  let stream;
  const controller = typeof CaptureController === 'undefined' ? null : new CaptureController();
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: false,
      ...(controller ? { controller } : {}),
    });
    // Keep Store focused so its crop dialog is the thing the person sees next.
    // Chrome throws for a whole monitor, where there is no window to focus.
    try {
      controller?.setFocusBehavior('no-focus-change');
    } catch {
      // Whole-screen captures cannot be focused; nothing else needs doing.
    }
  } catch {
    return null;
  }
  let frame;
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    // The first frames can still be the browser's own picker closing.
    await new Promise((resolve) => setTimeout(resolve, 300));
    frame = document.createElement('canvas');
    frame.width = video.videoWidth;
    frame.height = video.videoHeight;
    frame.getContext('2d').drawImage(video, 0, 0);
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
  if (!frame?.width || !frame?.height) return null;
  const region = await selectScreenshotRegion(frame);
  if (!region) return null;
  const crop = document.createElement('canvas');
  crop.width = region.width;
  crop.height = region.height;
  crop.getContext('2d').drawImage(
    frame,
    region.x,
    region.y,
    region.width,
    region.height,
    0,
    0,
    region.width,
    region.height,
  );
  const blob = await blobOf(crop);
  return blob ? new File([blob], `screenshot-${stamp()}.png`, { type: 'image/png' }) : null;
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
