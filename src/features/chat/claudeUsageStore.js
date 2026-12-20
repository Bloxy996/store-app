import { USAGE_KEY, parseUsage, serializeUsage } from './claudeUsage.js';

const NOTIFY_KEY = `${USAGE_KEY}-notify`;
const listeners = new Set();

function storageValue(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function readAccounts() {
  try {
    const raw = storageValue(USAGE_KEY);
    return raw ? parseUsage(raw) : [];
  } catch {
    return [];
  }
}

let accounts = readAccounts();
let notifications = storageValue(NOTIFY_KEY) === '1';
let alertError = '';
const getAccounts = () => accounts;
const getNotifications = () => notifications;
const getAlertError = () => alertError;
const publish = () => listeners.forEach((listener) => listener());

function refresh({ key }) {
  if (key !== USAGE_KEY && key !== NOTIFY_KEY && key !== null) return;
  if (key === USAGE_KEY || key === null) accounts = readAccounts();
  if (key === NOTIFY_KEY || key === null) notifications = storageValue(NOTIFY_KEY) === '1';
  publish();
}

function subscribe(listener) {
  if (!listeners.size) {
    window.addEventListener('storage', refresh);
    refresh({ key: null });
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener('storage', refresh);
  };
}

function saveAccounts(next) {
  localStorage.setItem(USAGE_KEY, serializeUsage(next));
  refresh({ key: USAGE_KEY });
}

function saveNotifications(next) {
  localStorage.setItem(NOTIFY_KEY, next ? '1' : '0');
  alertError = '';
  refresh({ key: NOTIFY_KEY });
}

function reportAlertFailure() {
  alertError = 'The account reset, but this browser could not deliver its reset alert.';
  publish();
}

export { getAccounts, getAlertError, getNotifications, reportAlertFailure, saveAccounts, saveNotifications, subscribe };
