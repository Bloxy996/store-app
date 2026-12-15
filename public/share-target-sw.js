// Loaded into the generated service worker (vite.config.js, workbox
// importScripts). Receives an image shared to the installed app from the
// Android share sheet (manifest share_target): the picture is parked in a
// cache entry and the app is opened on the spark capture form, which picks
// it up (src/lib/sharedScreenshot.js) and removes it.
const SHARE_CACHE = 'store-share-target';
const SHARE_KEY = 'shared-screenshot';

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  const scope = new URL(self.registration.scope);
  if (event.request.method !== 'POST' || url.origin !== scope.origin || url.pathname !== `${scope.pathname}share-target`) return;
  event.respondWith(
    (async () => {
      let shared = '';
      try {
        const form = await event.request.formData();
        const file = form.getAll('screenshot').find((f) => f && typeof f !== 'string' && f.size > 0);
        if (file) {
          const cache = await caches.open(SHARE_CACHE);
          await cache.put(
            SHARE_KEY,
            new Response(file, { headers: { 'Content-Type': file.type || 'image/png', 'X-File-Name': encodeURIComponent(file.name || 'screenshot.png') } })
          );
          shared = '&shared=1';
        }
      } catch {
        // Fall through: open the capture form without a picture.
      }
      return Response.redirect(`${scope.pathname}?embed=spark${shared}`, 303);
    })()
  );
});
