const SESSION_MS = 5 * 60 * 60 * 1000;
const PLANS = ['Free', 'Pro', 'Max'];
const USAGE_KEY = 'store-claude-usage-v1';
const NOTES_LIMIT = 240;
const EMAIL_RE = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const FIXED_ZONES = { z: 0, utc: 0, gmt: 0, pst: -480, pdt: -420, mst: -420, mdt: -360, cst: -360, cdt: -300, est: -300, edt: -240 };
const REGION_ZONES = {
  pt: 'America/Los_Angeles', mt: 'America/Denver', ct: 'America/Chicago', et: 'America/New_York'
};
const validTime = (v) => Number.isSafeInteger(v) && v > 0 && v <= 8.64e15;

function normalizeAccount(value) {
  const email = typeof value?.email === 'string' ? value.email.trim() : '';
  if (email.length > 254 || !EMAIL_RE.test(email)) throw new Error('Enter a valid email address.');
  if (!PLANS.includes(value.plan)) throw new Error('Unknown Claude plan.');
  return {
    email,
    plan: value.plan,
    notes: typeof value.notes === 'string' ? value.notes.slice(0, NOTES_LIMIT) : '',
    sessionEnds: validTime(value.sessionEnds) ? value.sessionEnds : null,
    sessionLimited: value.sessionLimited === true && validTime(value.sessionEnds),
    weeklyEnds: validTime(value.weeklyEnds) ? value.weeklyEnds : null,
    fableEnds: validTime(value.fableEnds) ? value.fableEnds : null
  };
}

const accountKey = (email) => email.toLowerCase();

function withNewAccount(accounts, value) {
  const account = normalizeAccount(value);
  if (accounts.some((row) => accountKey(row.email) === accountKey(account.email))) {
    throw new Error('That email is already tracked.');
  }
  return [...accounts, account];
}

function serializeUsage(accounts) {
  return JSON.stringify({ version: 1, accounts }, null, 2);
}

function parseUsage(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Choose a valid Claude usage JSON backup.');
  }
  if (data?.version !== 1 || !Array.isArray(data.accounts)) throw new Error('Not a supported Claude usage backup.');
  const accounts = data.accounts.map(normalizeAccount);
  if (new Set(accounts.map(({ email }) => accountKey(email))).size !== accounts.length) {
    throw new Error('The backup contains duplicate emails.');
  }
  return accounts;
}

function mergeUsage(current, incoming) {
  const keys = new Set(current.map(({ email }) => accountKey(email)));
  return [...current, ...incoming.filter(({ email }) => !keys.has(accountKey(email)))];
}

function startSession(account, now = Date.now()) {
  if (account.sessionEnds > now || account.weeklyEnds > now) return account;
  return { ...account, sessionEnds: now + SESSION_MS, sessionLimited: false };
}

function usageState(account, now = Date.now()) {
  const session = account.sessionEnds > now ? account.sessionEnds : null;
  const weekly = account.weeklyEnds > now ? account.weeklyEnds : null;
  const fable = account.fableEnds > now ? account.fableEnds : null;
  const availableAt = Math.max(account.sessionLimited ? session : 0, weekly) || null;
  return { session, weekly, fable, availableAt };
}

function sortAccounts(accounts, now) {
  return [...accounts].sort((a, b) =>
    (usageState(a, now).availableAt || 0) - (usageState(b, now).availableAt || 0) || a.email.localeCompare(b.email));
}

function countdown(ms) {
  const total = Math.max(1, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const min = Math.floor(total / 60) % 60;
  const sec = total % 60;
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h ${min}m`;
  if (hours) return `${hours}h ${min}m`;
  return min ? `${min}m ${sec}s` : `${sec}s`;
}

function localInputValue(time) {
  if (!validTime(time)) return '';
  const date = new Date(time);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function parseLocalInput(value) {
  const time = new Date(value).getTime();
  return validTime(time) && localInputValue(time) === value ? time : null;
}

function readZone(suffix) {
  const text = suffix.trim().replace(/^\(\s*/, '').replaceAll('−', '-');
  const offset = /^(?:(?:utc|gmt)\s*)?([+-])(\d{1,2})(?::?(\d\d))?(?![\d:])/.exec(text);
  if (offset) {
    const [, sign, hours, minutes] = offset;
    if (Number(hours) > 23 || Number(minutes || 0) > 59) return undefined;
    return (sign === '-' ? -1 : 1) * (Number(hours) * 60 + Number(minutes || 0));
  }
  if (/^(?:(?:utc|gmt)\s*)?[+-]\s*\d/.test(text)) return undefined;
  const code = /^(z|utc|gmt|[pcme]t|[a-z]{2,4}t)\b/.exec(text)?.[1];
  if (!code) return null;
  if (Object.hasOwn(FIXED_ZONES, code)) return FIXED_ZONES[code];
  const region = REGION_ZONES[code];
  return region ? new Intl.DateTimeFormat('en-CA', {
    timeZone: region, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23'
  }) : undefined;
}

function wallMinute(time, zone) {
  if (typeof zone === 'number') return Math.floor(time / MINUTE_MS) * MINUTE_MS + zone * MINUTE_MS;
  if (zone) {
    const parts = Object.fromEntries(zone.formatToParts(time).map(({ type, value }) => [type, Number(value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  }
  const date = new Date(time);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes());
}

// Check the offsets on both sides of the wall time to handle repeated or skipped DST times.
function wallCandidates(wall, zone) {
  return [...new Set([wall - DAY_MS, wall + DAY_MS].map((sample) => wall + sample - wallMinute(sample, zone)))]
    .filter((time) => wallMinute(time, zone) === wall)
    .sort((a, b) => a - b);
}

// Use the browser's time zone only when Claude's notice did not specify one.
function parseResetNotice(notice, now = Date.now()) {
  const text = notice.toLowerCase().replace(/\b([ap])\.?\s*m\b\.?/g, '$1m');
  if (/\bapproaching\b/.test(text) || /\b(?:continuing with|now using) (?:usage )?credits\b/.test(text)) return null;
  const anchor = /\b(?:resets?(?:\s+(?:at|on))?|until)\s*:?\s*/.exec(text);
  if (!anchor) return null;
  const value = text.slice(anchor.index + anchor[0].length);
  const kind = /\bweekly\b/.test(text) ? (/\bfable\b/.test(text) ? 'fable' : 'weekly') : /\b(?:session|5[- ]hour|five[- ]hour)\b/.test(text) ? 'session' : null;
  const iso = /^(\d{4}-\d\d-\d\d)[t ](\d\d:\d\d)(?![\d:])/.exec(value);
  if (iso) {
    const date = new Date(`${iso[1]}T${iso[2]}Z`);
    const zone = readZone(value.slice(iso[0].length));
    if (zone === undefined || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 16) !== `${iso[1]}T${iso[2]}`) return null;
    const time = wallCandidates(date.getTime(), zone).find((candidate) => candidate > now);
    return time === undefined ? null : { time, kind };
  }
  const clock = /^(?:(today|tomorrow|sun(?:day)?|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?),?\s+(?:at\s+)?)?(\d{1,2})(?::(\d\d))?(?:\s*(am|pm))?(?:\b|(?=z\b))(?!\s*[:/\d])/.exec(value);
  if (!clock) return null;
  const [, day, h, m, period] = clock;
  const zone = readZone(value.slice(clock[0].length));
  if (zone === undefined) return null;
  let hour = Number(h);
  const minute = Number(m || 0);
  if ((!period && !m) || minute > 59 || (period ? hour < 1 || hour > 12 : hour > 23)) return null;
  if (period) hour = hour % 12 + (period === 'pm' ? 12 : 0);
  const date = new Date(wallMinute(now, zone));
  const weekday = WEEKDAYS.indexOf(day?.slice(0, 3));
  const days = day === 'tomorrow' ? 1 : weekday < 0 ? 0 : (weekday - date.getUTCDay() + 7) % 7;
  const wall = date.setUTCHours(hour, minute, 0, 0) + days * DAY_MS;
  const candidates = wallCandidates(wall, zone);
  let time = candidates.find((candidate) => candidate > now);
  if (time === undefined && candidates.length && day !== 'today' && day !== 'tomorrow') {
    time = wallCandidates(wall + (weekday < 0 ? 1 : 7) * DAY_MS, zone)[0];
  }
  return time === undefined ? null : { time, kind };
}

export {
  NOTES_LIMIT, PLANS, SESSION_MS, USAGE_KEY, accountKey, countdown, localInputValue, mergeUsage,
  parseLocalInput, parseResetNotice, parseUsage, serializeUsage, sortAccounts, startSession, usageState, withNewAccount
};
