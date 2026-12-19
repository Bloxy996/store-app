// Loaded into the generated service worker (vite.config.js, workbox
// importScripts). Receives what is shared to the installed app from the
// Android share sheet (manifest share_target): pictures, audio files, videos, or
// text. Each file is parked in a cache entry, the text in one more, and
// the app is opened on the spark capture form, which picks them up
// (src/lib/sharedScreenshot.js) and removes them.
const SHARE_CACHE = 'store-share-target';

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  const scope = new URL(self.registration.scope);
  if (event.request.method !== 'POST' || url.origin !== scope.origin || url.pathname !== `${scope.pathname}share-target`) return;
  event.respondWith(
    (async () => {
      let shared = '';
      try {
        const form = await event.request.formData();
        // A new share replaces one that was never picked up.
        await caches.delete(SHARE_CACHE);
        const cache = await caches.open(SHARE_CACHE);
        const files = [...form.getAll('screenshot'), ...form.getAll('audio'), ...form.getAll('video')].filter((f) => f && typeof f !== 'string' && f.size > 0);
        await Promise.all(
          files.map((file, i) =>
            cache.put(`shared-file-${i}`, new Response(file, { headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name || 'shared') } }))
          )
        );
        // Apps put a page's address in `text` or in `url`, some in both:
        // a value is left out only when it repeats an earlier one, or is
        // the address and already stands as a whole word in the text.
        const [title, body, url] = ['title', 'text', 'url'].map((k) => String(form.get(k) || '').trim());
        const parts = [title];
        if (body !== title) parts.push(body);
        if (url !== title && !body.split(/\s+/).includes(url)) parts.push(url);
        const text = parts.filter(Boolean).join(' ');
        if (text) await cache.put('shared-text', new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } }));
        if (files.length || text) shared = '&shared=1';
      } catch {
        // Fall through: open the capture form with nothing filled in.
      }
      return Response.redirect(`${scope.pathname}?embed=spark${shared}`, 303);
    })()
  );
});
