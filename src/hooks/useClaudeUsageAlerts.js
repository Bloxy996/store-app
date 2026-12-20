import { useEffect } from 'react';

import { accountKey, usageState } from '../features/chat/claudeUsage.js';
import { claimResetAlert, scheduleResetAlerts, showResetAlert } from '../features/chat/claudeUsageAlerts.js';
import { getAccounts, getNotifications, reportAlertFailure, subscribe } from '../features/chat/claudeUsageStore.js';

function useClaudeUsageAlerts() {
  useEffect(() => {
    let active = true;
    const enabled = () => active && getNotifications() && globalThis.Notification?.permission === 'granted';
    const { refresh, reschedule, stop } = scheduleResetAlerts({
      read: getAccounts,
      enabled,
      deliver: async (key, reset) => {
        const eligible = () => enabled() && getAccounts().some((row) => accountKey(row.email) === key && usageState(row, 0).availableAt === reset);
        try {
          if (await claimResetAlert(key, reset, localStorage, navigator.locks, eligible) && eligible()) {
            await showResetAlert(key, navigator.serviceWorker, globalThis.Notification);
          }
        } catch {
          if (active) reportAlertFailure();
        }
      }
    });
    let accounts;
    let notifications;
    const sync = () => {
      const nextAccounts = getAccounts();
      const nextNotifications = getNotifications();
      if (accounts === nextAccounts && notifications === nextNotifications) return;
      accounts = nextAccounts;
      notifications = nextNotifications;
      reschedule();
    };
    const unsubscribe = subscribe(sync);
    document.addEventListener('visibilitychange', refresh);
    sync();
    return () => {
      active = false;
      stop();
      unsubscribe();
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
}

export { useClaudeUsageAlerts };
