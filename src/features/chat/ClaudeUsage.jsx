import { useEffect, useState } from 'react';
import { CLAUDE_USAGE_KEY, CLAUDE_USAGE_HELP, addClaudeAccount, readClaudeAccounts, claudeAvailability, localResetInput } from './claudeUsage.js';

function ClaudeUsage() {
  const [state, setState] = useState(() => {
    try { return { accounts: readClaudeAccounts(localStorage.getItem(CLAUDE_USAGE_KEY)), loadError: '' }; }
    catch { return { accounts: [], loadError: 'Could not read saved Claude accounts.' }; }
  });
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);

  const { accounts, loadError } = state;
  const save = (next) => {
    try {
      localStorage.setItem(CLAUDE_USAGE_KEY, JSON.stringify(next));
      setState({ accounts: next, loadError: '' });
      setError('');
      return true;
    } catch {
      setError('Could not save Claude accounts on this browser.');
      return false;
    }
  };
  const update = (email, change) => save(accounts.map((a) => a.email === email ? { ...a, ...change } : a));

  return <section className="claude-usage" aria-label="Claude usage tracker">
    <h2>Claude usage</h2>
    <p><a href={CLAUDE_USAGE_HELP} target="_blank" rel="noreferrer">Claude Free</a> has a five-hour session limit, but message allowances vary. Enter the reset time Claude shows when you hit a limit; this tracker cannot see your account or predict your remaining usage. Emails and notes stay in this browser.</p>
    <form onSubmit={(e) => {
      e.preventDefault();
      try { if (save(addClaudeAccount(accounts, email))) setEmail(''); }
      catch (err) { setError(err.message); }
    }}>
      <input className="ui-input" type="email" aria-label="Claude account email" placeholder="Claude account email" value={email} required onChange={(e) => setEmail(e.target.value)} />
      <button className="ui-btn primary" disabled={!!loadError}>Add account</button>
    </form>
    {(loadError || error) && <p role="alert">{loadError || error}</p>}
    {!accounts.length ? <p>No Claude accounts tracked.</p> : <div className="claude-usage-scroll"><table>
      <thead><tr><th scope="col">Account</th><th scope="col">Usage reset (local time)</th><th scope="col">Notes</th><th scope="col">Actions</th></tr></thead>
      <tbody>{accounts.map((account) => <tr key={account.email}>
        <th scope="row">{account.email}</th>
        <td><input className="ui-input" type="datetime-local" aria-label={`Reset time for ${account.email}`} value={localResetInput(account.resetAt)} onChange={(e) => {
          const resetAt = e.target.value ? new Date(e.target.value).getTime() : null;
          if (resetAt === null || Number.isFinite(resetAt)) { update(account.email, { resetAt }); setNow(Date.now()); }
        }} /><small>{claudeAvailability(account.resetAt, now)}</small></td>
        <td><input className="ui-input" aria-label={`Notes for ${account.email}`} placeholder="What’s this account used for?" value={account.notes} onChange={(e) => update(account.email, { notes: e.target.value })} /></td>
        <td><button className="ui-btn ghost" aria-label={`Delete ${account.email}`} onClick={() => save(accounts.filter((a) => a.email !== account.email))}>Delete</button></td>
      </tr>)}</tbody>
    </table></div>}
  </section>;
}

export { ClaudeUsage };
