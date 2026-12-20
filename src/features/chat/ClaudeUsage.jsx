import { Fragment, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { IconDownload, IconPlus, IconTrash, IconUpload, IconX } from '../../components/icons.jsx';
import {
  NOTES_LIMIT, PLANS, USAGE_KEY, accountKey, countdown, localInputValue, mergeUsage,
  parseLocalInput, parseResetNotice, parseUsage, serializeUsage, sortAccounts, startSession, usageState, withNewAccount
} from './claudeUsage.js';
import { showResetAlert } from './claudeUsageAlerts.js';
import './claudeUsage.css';

const listeners = new Set();
const notified = new Map();
const NOTIFY_KEY = `${USAGE_KEY}-notify`;
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function readAccounts(raw) {
  try {
    return raw ? parseUsage(raw) : [];
  } catch {
    return [];
  }
}

function storageValue(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

let accounts = readAccounts(storageValue(USAGE_KEY));
let notifications = storageValue(NOTIFY_KEY) === '1';
const getAccounts = () => accounts;
const getNotifications = () => notifications;

function refresh(event) {
  if (event.key === USAGE_KEY || event.key === null) accounts = readAccounts(storageValue(USAGE_KEY));
  if (event.key === NOTIFY_KEY || event.key === null) notifications = storageValue(NOTIFY_KEY) === '1';
  listeners.forEach((listener) => listener());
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

function save(key, value) {
  localStorage.setItem(key, value);
  refresh({ key });
}

function PlanSelect({ label, value, onChange }) {
  return (
    <select className="ui-select" aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
      {PLANS.map((plan) => <option key={plan}>{plan}</option>)}
    </select>
  );
}

function withReset(account, kind, time) {
  if (kind === 'session') return { ...account, sessionEnds: time, sessionLimited: time != null };
  return { ...account, [`${kind}Ends`]: time };
}

function ResetEditor({ account, onSave, onClose }) {
  const [notice, setNotice] = useState('');
  const [kind, setKind] = useState('session');
  const [exactReset, setExactReset] = useState(() => usageState(account).session);
  const [reset, setReset] = useState(() => localInputValue(exactReset));
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const readNotice = () => {
    const found = parseResetNotice(notice);
    setError(found ? '' : 'Could not read a reset time from that notice. Enter it below in your local time.');
    setFeedback(found ? 'Reset time filled in. Check the time and limit before saving.' : '');
    if (found) {
      if (found.kind) setKind(found.kind);
      setExactReset(found.time);
      setReset(localInputValue(found.time));
    }
  };
  return (
    <form className="claude-usage-editor ui-card" onSubmit={(event) => {
      event.preventDefault();
      const date = exactReset ?? parseLocalInput(reset);
      if (!(date > Date.now())) {
        setError('Enter a reset date and time in the future.');
        return;
      }
      onSave(kind, date);
    }}>
      <div className="claude-usage-editor-title">
        <strong>Record a limit · {account.email}</strong>
        <button className="ui-btn ghost" type="button" aria-label="Close limit editor" onClick={onClose}><IconX size={15} /></button>
      </div>
      <label className="claude-usage-field">
        <span className="ui-label">Claude’s limit notice (optional)</span>
        <textarea className="ui-input" rows={2} maxLength={1000} value={notice} onChange={(event) => setNotice(event.target.value)} placeholder="5-hour limit reached - resets 3:00 PM" />
      </label>
      <button className="ui-btn ghost" type="button" disabled={!notice.trim()} onClick={readNotice}>Read reset from notice</button>
      {feedback && <p className="claude-usage-muted" role="status">{feedback}</p>}
      <div className="claude-usage-form">
        <label className="claude-usage-field">
          <span className="ui-label">Limit</span>
          <select className="ui-select" value={kind} onChange={(event) => {
            const type = event.target.value;
            setKind(type);
            const date = usageState(account)[type];
            setExactReset(date);
            setReset(localInputValue(date));
            setError('');
            setFeedback('');
          }}>
            <option value="session">5-hour session</option>
            <option value="weekly">Weekly (account-wide)</option>
            {(account.plan === 'Max' || kind === 'fable' || account.fableEnds) && <option value="fable">Weekly (Fable only)</option>}
          </select>
        </label>
        <label className="claude-usage-field">
          <span className="ui-label">Reset date and time (local)</span>
          <input className="ui-input" type="datetime-local" required value={reset} onChange={(event) => {
            setExactReset(null);
            setReset(event.target.value);
          }} />
        </label>
        <button className="ui-btn primary" type="submit">Save limit</button>
      </div>
      {error && <p className="claude-usage-error" role="alert">{error}</p>}
    </form>
  );
}

function Availability({ account, now, clear }) {
  const { session, weekly, fable, availableAt } = usageState(account, now);
  const labels = { session: account.sessionLimited ? 'Session limit' : 'Session window', weekly: 'Weekly limit', fable: 'Fable-only limit' };
  return (
    <>
      <strong className={availableAt ? 'claude-usage-limited' : 'claude-usage-available'}>
        {availableAt ? `Available in ${countdown(availableAt - now)}` : 'Available'}
      </strong>
      {availableAt && <div><time dateTime={new Date(availableAt).toISOString()}>{dateTime.format(availableAt)}</time></div>}
      {!session && !weekly && !fable && <div className="claude-usage-muted">No active window</div>}
      {[['session', session], ['weekly', weekly], ['fable', fable]].map(([kind, end]) => end && (
        <div className="claude-usage-window" key={kind}>
          <span>{labels[kind]} resets <time dateTime={new Date(end).toISOString()}>{dateTime.format(end)}</time></span>
          <button className="ui-btn ghost" type="button" title={`Clear ${kind} reset`} aria-label={`Clear ${kind} reset for ${account.email}`} onClick={() => clear(kind)}><IconX size={12} /></button>
        </div>
      ))}
    </>
  );
}

function ClaudeUsage({ shown, onClose }) {
  const rows = useSyncExternalStore(subscribe, getAccounts);
  const notify = useSyncExternalStore(subscribe, getNotifications);
  const [now, setNow] = useState(Date.now);
  const [email, setEmail] = useState('');
  const [plan, setPlan] = useState('Free');
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const fileInput = useRef(null);
  const previousCheck = useRef(Date.now());
  const hasTimer = rows.some(({ sessionEnds, weeklyEnds, fableEnds }) => sessionEnds > now || weeklyEnds > now || fableEnds > now);

  useEffect(() => {
    previousCheck.current = Date.now();
    setNow(previousCheck.current);
    if (!hasTimer || (!shown && !notify)) return;
    const tick = () => {
      const current = Date.now();
      if (notify && globalThis.Notification?.permission === 'granted') {
        for (const row of getAccounts()) {
          const { availableAt } = usageState(row, previousCheck.current);
          const key = accountKey(row.email);
          if (availableAt && availableAt <= current && notified.get(key) !== availableAt) {
            notified.set(key, availableAt);
            showResetAlert(key, navigator.serviceWorker, globalThis.Notification).catch(() => {
              setError('The account reset, but this browser could not deliver its reset alert.');
            });
          }
        }
      }
      previousCheck.current = current;
      setNow(current);
    };
    const timer = window.setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [hasTimer, notify, shown]);

  const persist = (next) => {
    try {
      save(USAGE_KEY, serializeUsage(next));
      setError('');
      setNow(Date.now());
      return true;
    } catch {
      setError('Could not save this change. Check that browser storage is available.');
      return false;
    }
  };
  const updateRow = (key, update) => persist(getAccounts().map((row) => accountKey(row.email) === key ? update(row) : row));
  const add = (event) => {
    event.preventDefault();
    setFeedback('');
    try {
      if (persist(withNewAccount(getAccounts(), { email, plan }))) setEmail('');
    } catch (err) {
      setError(err.message);
    }
  };
  const exportRows = () => {
    const url = URL.createObjectURL(new Blob([serializeUsage(getAccounts())], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'claude-usage.json';
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const importRows = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setFeedback('');
    try {
      const incoming = parseUsage(await file.text());
      const current = getAccounts();
      const next = mergeUsage(current, incoming);
      if (persist(next)) {
        const added = next.length - current.length;
        setFeedback(`Added ${added} · skipped ${incoming.length - added} already tracked.`);
      }
    } catch (err) {
      setError(err.message);
    }
  };
  const toggleNotification = async () => {
    setError('');
    try {
      if (!notify && (await Notification.requestPermission()) !== 'granted') {
        setError('Notifications are not allowed in this browser. Change site permissions to enable them.');
        return;
      }
      save(NOTIFY_KEY, notify ? '0' : '1');
    } catch {
      setError('Notifications can’t be enabled in this browser.');
    }
  };
  const available = rows.filter((row) => !usageState(row, now).availableAt).length;

  return (
    <section className="claude-usage" aria-label="Claude usage tracker" hidden={!shown}>
      <div className="claude-usage-content">
        <header className="claude-usage-header">
          <div>
            <p className="claude-usage-kicker">CHAT / ACCOUNT TRACKER</p>
            <h2>Claude usage</h2>
            <p className="claude-usage-muted">Track when your included usage is available again on claude.ai.</p>
          </div>
          <button className="ui-btn ghost" type="button" onClick={onClose}><IconX size={15} /> Close</button>
        </header>
        <div className="claude-usage-summary ui-card">
          <div><strong>{available}</strong><span>Available</span></div>
          <div><strong>{rows.length - available}</strong><span>Waiting for reset</span></div>
          <div><strong>{rows.length}</strong><span>Tracked accounts</span></div>
        </div>
        <form className="claude-usage-form claude-usage-add" onSubmit={add}>
          <label className="claude-usage-field">
            <span className="ui-label">Account email</span>
            <input className="ui-input" type="email" autoComplete="off" required maxLength={254} placeholder="you@example.com" value={email} onChange={(event) => setEmail(event.target.value)} />
          </label>
          <div className="claude-usage-field"><span className="ui-label">Plan</span><PlanSelect label="New account plan" value={plan} onChange={setPlan} /></div>
          <button className="ui-btn primary" type="submit"><IconPlus size={15} /> Add account</button>
        </form>
        {error && <p className="claude-usage-error" role="alert">{error}</p>}
        {feedback && <p className="claude-usage-muted" role="status">{feedback}</p>}
        {!rows.length ? (
          <div className="claude-usage-empty ui-card">
            <strong>No accounts tracked yet</strong>
            <p className="claude-usage-muted">Add an email to track a session or record the reset from Claude’s limit notice.</p>
          </div>
        ) : (
          <table className="claude-usage-table" role="table" aria-label="Claude account availability, soonest first">
            <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Account</th><th scope="col" role="columnheader">Availability</th><th scope="col" role="columnheader">Notes</th><th scope="col" role="columnheader">Actions</th></tr></thead>
            <tbody role="rowgroup">
              {sortAccounts(rows, now).map((row) => {
                const key = accountKey(row.email);
                const state = usageState(row, now);
                return (
                  <Fragment key={key}>
                    <tr role="row">
                      <th scope="row" role="rowheader"><strong>{row.email}</strong><PlanSelect label={`Plan for ${row.email}`} value={row.plan} onChange={(value) => updateRow(key, (r) => ({ ...r, plan: value }))} /></th>
                      <td role="cell"><Availability account={row} now={now} clear={(kind) => updateRow(key, (r) => withReset(r, kind, null))} /></td>
                      <td role="cell"><textarea className="ui-input" rows={2} maxLength={NOTES_LIMIT} aria-label={`Notes for ${row.email}`} placeholder="What is this account used for?" value={row.notes} onChange={(event) => {
                        const notes = event.target.value;
                        updateRow(key, (r) => ({ ...r, notes }));
                      }} /></td>
                      <td role="cell" className="claude-usage-actions">
                        <button className="ui-btn ghost" type="button" onClick={() => updateRow(key, (r) => startSession(r))} disabled={!!(state.session || state.weekly)} title="Start the five-hour window when you send the first message in Claude">Start session</button>
                        <button className="ui-btn ghost" type="button" aria-expanded={editing === key} onClick={() => { setEditing(editing === key ? null : key); setDeleting(null); }}>Hit limit</button>
                        <button className="ui-btn ghost" type="button" aria-label={`Delete ${row.email}`} title="Delete account" aria-expanded={deleting === key} onClick={() => { setDeleting(deleting === key ? null : key); setEditing(null); }}><IconTrash size={15} /></button>
                      </td>
                    </tr>
                    {editing === key && <tr role="row" className="claude-usage-detail"><td role="cell" colSpan={4}><ResetEditor account={row} onClose={() => setEditing(null)} onSave={(kind, date) => {
                      if (updateRow(key, (r) => withReset(r, kind, date))) setEditing(null);
                    }} /></td></tr>}
                    {deleting === key && <tr role="row" className="claude-usage-detail"><td role="cell" colSpan={4}>
                      <div className="claude-usage-confirm">
                        <span>Stop tracking <strong>{row.email}</strong> and delete its notes?</span>
                        <button className="ui-btn ghost" type="button" onClick={() => setDeleting(null)}>Cancel</button>
                        <button className="ui-btn danger" type="button" onClick={() => {
                          if (persist(getAccounts().filter((r) => accountKey(r.email) !== key))) setDeleting(null);
                        }}>Delete account</button>
                      </div>
                    </td></tr>}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
        <footer className="claude-usage-footer">
          <div className="claude-usage-tools">
            <button className="ui-btn ghost" type="button" onClick={() => fileInput.current?.click()}><IconUpload size={14} /> Import JSON</button>
            <input type="file" accept=".json,application/json" ref={fileInput} hidden onChange={importRows} />
            <button className="ui-btn ghost" type="button" disabled={!rows.length} onClick={exportRows}><IconDownload size={14} /> Export JSON</button>
            {'Notification' in globalThis && <button className="ui-btn ghost" type="button" aria-pressed={notify} onClick={toggleNotification}>Reset alerts: {notify ? 'on' : 'off'}</button>}
          </div>
          <p className="claude-usage-muted">Manual tracker · stored in this browser only. “Available” means no reported limit is active. Alerts need Chat to stay open.</p>
          <p className="claude-usage-muted">Start a session on your first message. If Claude shows a different reset, use that time. For weekly limits, check <a href="https://claude.ai/settings/usage" target="_blank" rel="noreferrer">Claude’s Usage settings</a> or its limit notice.</p>
        </footer>
      </div>
    </section>
  );
}

export { ClaudeUsage };
