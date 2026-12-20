async function showResetAlert(key, serviceWorker, NotificationClass) {
  const title = 'Claude usage available';
  const options = { tag: `store-claude-${key}`, body: 'A tracked account has reset. Open Chat to see which one.' };
  try {
    const registration = await serviceWorker?.getRegistration();
    if (registration?.active) {
      await (await serviceWorker.ready).showNotification(title, options);
      return;
    }
  } catch {
    // Try the page notification when the worker cannot deliver it.
  }
  new NotificationClass(title, options);
}

export { showResetAlert };
