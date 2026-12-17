// A service's rate limits as it reports them with each reply
// (x-ratelimit-limit-requests, -remaining-requests, -reset-requests, and the
// same for tokens), and the display-only folding of a model's repeated lines.

const LIMITS_KEY = 'store-chat-limits';

// "2m59.56s", "7.66s", "1h2m" or plain seconds -> ms; an epoch time (ms) -> ms from `now`.
function resetToMs(value, now) {
  const s = String(value ?? '').trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    return n > 1e11 ? Math.max(0, n - now) : n * 1000;
  }
  let ms = 0;
  let found = false;
  s.replace(/(\d+(?:\.\d+)?)(ms|h|m|s)/g, (_, n, unit) => {
    found = true;
    ms += Number(n) * { h: 3600000, m: 60000, s: 1000, ms: 1 }[unit];
    return '';
  });
  return found ? ms : null;
}

// headers: { 'limit-requests': '100', 'remaining-requests': '87', 'reset-requests': '2m' … }
// -> [{ name, limit, remaining, resetAt }] for each limit that has both numbers.
function parseLimits(headers, now = Date.now()) {
  const names = Object.keys(headers || {}).filter((k) => k.startsWith('limit-')).map((k) => k.slice(6));
  return names
    .map((name) => {
      const limit = Number(headers[`limit-${name}`]);
      const remaining = Number(headers[`remaining-${name}`]);
      const reset = resetToMs(headers[`reset-${name}`], now);
      return { name, limit, remaining, resetAt: reset == null ? null : now + reset };
    })
    .filter((l) => l.limit > 0 && Number.isFinite(l.remaining));
}

function loadLimits() {
  try {
    const v = JSON.parse(localStorage.getItem(LIMITS_KEY) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
function saveLimits(all) {
  try {
    localStorage.setItem(LIMITS_KEY, JSON.stringify(all));
  } catch {
    // Storage unavailable: the bars last for this page only.
  }
}

// How long a limit's window is, read from its reset time: Groq counts
// requests by the day and tokens by the minute, and says so only this way.
function untilText(ms) {
  if (ms <= 0) return 'now';
  const s = Math.ceil(ms / 1000);
  if (s < 90) return `${s} s`;
  if (s < 5400) return `${Math.ceil(s / 60)} min`;
  return `${(s / 3600).toFixed(1)} h`;
}

const MIN_REPEATS = 3;
// A long line that is one sentence written over and over.
const INLINE_REPEAT_RE = /(.{12,240}?)(?:\s*\1){2,}/g;

// -> [{ text, count }]: runs of ordinary text (count 1) and lines or
// sentences written `count` times back to back. Display only. `inline`
// (off while text is still arriving, it is the slow part) also looks
// inside long lines.
function foldRepeats(text, inline = true, markdown = false) {
  const out = [];
  const plain = (t) => {
    const last = out[out.length - 1];
    if (last && last.count === 1) last.text += `\n${t}`;
    else out.push({ text: t, count: 1 });
  };
  const lines = String(text || '').split('\n');
  // In Markdown a fenced code block stays whole: folding inside it would
  // cut the block in two and leave its closing fence opening a new one.
  let fence = '';
  for (let i = 0; i < lines.length; ) {
    const key = lines[i].trim();
    if (markdown) {
      const mark = /^(```+|~~~+)/.exec(key)?.[1];
      if (fence ? mark && mark[0] === fence[0] && mark.length >= fence.length && key === mark : mark) {
        fence = fence ? '' : mark;
        plain(lines[i]);
        i++;
        continue;
      }
      if (fence) {
        plain(lines[i]);
        i++;
        continue;
      }
    }
    let j = i + 1;
    if (key) while (j < lines.length && lines[j].trim() === key) j++;
    if (j - i >= MIN_REPEATS) {
      out.push({ text: lines[i], count: j - i });
      i = j;
      continue;
    }
    const line = lines[i];
    i++;
    if (!inline || line.length < 400 || line.length > 60000) {
      plain(line);
      continue;
    }
    let at = 0;
    let piece = '';
    INLINE_REPEAT_RE.lastIndex = 0;
    for (let m; (m = INLINE_REPEAT_RE.exec(line)); ) {
      piece += line.slice(at, m.index);
      if (piece.trim()) plain(piece);
      piece = '';
      const unit = m[1].trim();
      out.push({ text: unit, count: Math.round(m[0].replace(/\s+/g, '').length / unit.replace(/\s+/g, '').length) });
      at = m.index + m[0].length;
    }
    if (line.slice(at).trim() || !at) plain(line.slice(at));
  }
  return out;
}

const hasRepeats = (segments) => segments.some((s) => s.count > 1);

export { parseLimits, loadLimits, saveLimits, untilText, foldRepeats, hasRepeats };
