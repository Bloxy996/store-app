import { USAGE_KEY, accountKey, usageState } from './claudeUsage.js';

const MAX_DELAY = 2 ** 31 - 1;

function scheduleResetAlerts({ read, enabled, deliver, now = Date.now, schedule = setTimeout, cancel = clearTimeout }) {
  let checkedThrough = now();
  let wasEnabled = false;
  let timer;
  const check = (rebaseline) => {
    cancel(timer);
    const time = now();
    if (!enabled()) {
      wasEnabled = false;
      return;
    }
    if (rebaseline || !wasEnabled) checkedThrough = time;
    wasEnabled = true;
    let next = Infinity;
    const due = [];
    for (const row of read()) {
      const { availableAt } = usageState(row, checkedThrough);
      if (!availableAt) continue;
      if (availableAt <= time) due.push([accountKey(row.email), availableAt]);
      else next = Math.min(next, availableAt);
    }
    checkedThrough = Math.max(checkedThrough, time);
    if (next !== Infinity) timer = schedule(refresh, Math.min(MAX_DELAY, next - time));
    for (const args of due) deliver(...args);
  };
  const refresh = () => check(false);
  const reschedule = () => check(true);
  return { refresh, reschedule, stop: () => cancel(timer) };
}

function claimResetAlert(key, reset, storage, locks, eligible = () => true) {
  const claim = () => {
    const entry = `${USAGE_KEY}-alert:${key}`;
    if (!eligible() || storage.getItem(entry) === String(reset)) return false;
    storage.setItem(entry, String(reset));
    return true;
  };
  return locks ? locks.request(`${USAGE_KEY}-alert:${key}`, claim) : claim();
}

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

export { claimResetAlert, scheduleResetAlerts, showResetAlert };
