self.addEventListener('notificationclick', (event) => {
  if (!event.notification.tag.startsWith('store-claude-')) return;
  event.notification.close();
  event.waitUntil((async () => {
    const scope = self.registration.scope;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (!client.url.startsWith(scope) || new URL(client.url).searchParams.get('embed') === 'spark') continue;
      try {
        if (await client.focus()) return;
      } catch {
        // The matching window may have closed while the notification was open.
      }
    }
    await self.clients.openWindow(scope);
  })());
});
