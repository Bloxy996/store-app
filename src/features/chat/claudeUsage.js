const CLAUDE_USAGE_KEY = 'store-claude-usage';
const CLAUDE_USAGE_HELP = 'https://support.claude.com/en/articles/8114491-getting-started-with-claude#h_57262af5ae';

function addClaudeAccount(accounts, value) {
  const email = value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
  if (accounts.some((a) => a.email.toLowerCase() === email.toLowerCase())) throw new Error('That account is already tracked.');
  return [...accounts, { email, resetAt: null, notes: '' }];
}

function readClaudeAccounts(raw) {
  if (!raw) return [];
  const items = JSON.parse(raw);
  if (!Array.isArray(items)) throw new Error('Invalid Claude usage data.');
  return items.reduce((accounts, item) => {
    if (typeof item?.email !== 'string') return accounts;
    try {
      const next = addClaudeAccount(accounts, item.email);
      Object.assign(next.at(-1), {
        resetAt: Number.isFinite(item.resetAt) && Math.abs(item.resetAt) <= 8.64e15 ? item.resetAt : null,
        notes: typeof item.notes === 'string' ? item.notes : ''
      });
      return next;
    } catch {
      return accounts;
    }
  }, []);
}

function claudeAvailability(resetAt, now = Date.now()) {
  if (resetAt == null) return 'Not recorded';
  if (resetAt <= now) return 'Available · recorded limit reset';
  const minutes = Math.ceil((resetAt - now) / 60000);
  const hours = Math.floor(minutes / 60);
  return `Resets in ${hours ? `${hours}h ` : ''}${minutes % 60}m`;
}

function localResetInput(resetAt) {
  if (resetAt == null) return '';
  const date = new Date(resetAt);
  return new Date(resetAt - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export { CLAUDE_USAGE_KEY, CLAUDE_USAGE_HELP, addClaudeAccount, readClaudeAccounts, claudeAvailability, localResetInput };
