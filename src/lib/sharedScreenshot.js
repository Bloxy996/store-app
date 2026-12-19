// What public/share-target-sw.js parked when something was shared to the
// installed app: resolves to { imageFiles, audioFiles, videoFiles, text }, or null if
// there is nothing; the parked copies are removed once read.
const SHARE_CACHE = 'store-share-target';

const SHARED_SCREENSHOT = new URLSearchParams(window.location.search).get('shared') === '1';

async function readShared() {
  if (!('caches' in window)) return null;
  const cache = await caches.open(SHARE_CACHE);
  const imageFiles = [];
  const audioFiles = [];
  const videoFiles = [];
  let text = '';
  const keys = await cache.keys();
  // In the order they were shared (shared-file-0, -1, …).
  keys.sort((a, b) => a.url.localeCompare(b.url, undefined, { numeric: true }));
  for (const key of keys) {
    const res = await cache.match(key);
    if (!res) continue;
    if (key.url.endsWith('/shared-text')) {
      text = await res.text();
      continue;
    }
    const blob = await res.blob();
    const type = blob.type || res.headers.get('Content-Type') || '';
    const file = new File([blob], decodeURIComponent(res.headers.get('X-File-Name') || 'shared'), { type });
    if (type.startsWith('image/')) imageFiles.push(file);
    else if (type.startsWith('audio/')) audioFiles.push(file);
    else if (type.startsWith('video/')) videoFiles.push(file);
  }
  await caches.delete(SHARE_CACHE);
  return imageFiles.length || audioFiles.length || videoFiles.length || text ? { imageFiles, audioFiles, videoFiles, text } : null;
}

// Read once per page load: every caller gets the same answer.
let taken = null;
const takeShared = () => (taken ||= readShared());

export { SHARED_SCREENSHOT, takeShared };
