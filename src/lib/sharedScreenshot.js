// The picture handed over by public/share-target-sw.js when an image is
// shared to the installed app. Resolves to a File, or null if there is
// none; the parked copy is removed once read.
const SHARE_CACHE = 'store-share-target';
const SHARE_KEY = 'shared-screenshot';

const SHARED_SCREENSHOT = new URLSearchParams(window.location.search).get('shared') === '1';

async function takeSharedScreenshot() {
  if (!('caches' in window)) return null;
  const cache = await caches.open(SHARE_CACHE);
  const res = await cache.match(SHARE_KEY);
  if (!res) return null;
  const blob = await res.blob();
  await cache.delete(SHARE_KEY);
  const name = decodeURIComponent(res.headers.get('X-File-Name') || 'screenshot.png');
  return new File([blob], name, { type: blob.type || res.headers.get('Content-Type') || 'image/png' });
}

export { SHARED_SCREENSHOT, takeSharedScreenshot };
