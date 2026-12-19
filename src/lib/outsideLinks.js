// Links to pages outside the store that a proposed change would add, and
// whether each loads (asked of the store's server: server/src/routes/links.js).
import { BACKEND_URL } from './vaultConfig.js';

// An address may hold one level of brackets, as Wikipedia's do: …/Roguelike_(genre)
const URL_RE = /https?:\/\/[^\s<>"'`\])(]+(?:\([^\s<>"'`()]*\)[^\s<>"'`\])(]*)*/g;
const trimUrl = (u) => u.replace(/[.,;:!?*_]+$/, '');
const urlsIn = (text) => (String(text || '').match(URL_RE) || []).map(trimUrl);
const MAX_CHECKED = 20; // per request to the server

// Every web address the changes would add: in new notes, in new sparks, and
// in an edit's new text when its old text did not already hold it.
function newOutsideLinks(changes) {
  const found = new Set();
  (changes.creates || []).forEach((c) => urlsIn(c.content).forEach((u) => found.add(u)));
  (changes.sparks || []).forEach((s) => urlsIn(s.text).forEach((u) => found.add(u)));
  (changes.updates || []).forEach((up) =>
    up.changes.forEach((c) => {
      const had = new Set(urlsIn(c.search));
      urlsIn(c.replace).forEach((u) => !had.has(u) && found.add(u));
    })
  );
  (changes.actions || []).forEach((a) => {
    if (a.type === 'edit-spark') urlsIn(a.text).forEach((u) => found.add(u));
    if (a.type === 'property') urlsIn(a.value).forEach((u) => found.add(u));
    if (a.type === 'row' || a.type === 'card' || a.type === 'event') urlsIn(a.body).forEach((u) => found.add(u));
    if (a.type === 'card' || a.type === 'arrow') urlsIn(a.label).forEach((u) => found.add(u));
  });
  return [...found];
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// `text` without the links to `urls`: [words](url) becomes words; a bare or <bracketed> address is removed.
function unlink(text, urls) {
  let out = String(text ?? '');
  urls.forEach((u) => {
    const e = esc(u);
    out = out
      .replace(new RegExp(`\\[([^\\]]*)\\]\\(\\s*<?${e}>?(?:\\s+"[^"]*")?\\s*\\)`, 'g'), '$1')
      .replace(new RegExp(`<${e}>`, 'g'), '');
  });
  // A bare address goes only when it is that address whole, not a longer one that starts the same.
  const gone = new Set(urls);
  return out.replace(URL_RE, (found) => (gone.has(trimUrl(found)) ? found.slice(trimUrl(found).length) : found));
}

// The same changes with every link to one of `urls` taken out. An edit left with nothing to change is dropped.
function dropLinks(changes, urls) {
  if (!urls.length) return changes;
  return {
    ...changes,
    creates: changes.creates.map((c) => ({ ...c, content: unlink(c.content, urls) })),
    sparks: changes.sparks.map((s) => ({ ...s, text: unlink(s.text, urls) })),
    updates: changes.updates
      .map((up) => ({ ...up, changes: up.changes
          .map((c) => {
            // An address the old text already had is not this proposal's to remove.
            const had = new Set(urlsIn(c.search));
            return { ...c, replace: unlink(c.replace, urls.filter((u) => !had.has(u))) };
          })
          .filter((c) => c.replace !== c.search)
      }))
      .filter((up) => up.changes.length),
    actions: (changes.actions || [])
      // A property set to a missing page is not set at all: emptying it would remove the property.
      .filter((a) => !(a.type === 'property' && urlsIn(a.value).some((u) => urls.includes(u))))
      .map((a) => (a.type === 'edit-spark' && a.text != null ? { ...a, text: unlink(a.text, urls) } : a))
      .map((a) => (a.type === 'card' || a.type === 'event' ? { ...a, body: unlink(a.body, urls) } : a))
      .map((a) => ((a.type === 'card' || a.type === 'arrow') && a.label ? { ...a, label: unlink(a.label, urls) } : a))
      // A cell that was only a missing page's address (and punctuation around it) is left out; a row left with no cells is not added.
      .map((a) => (a.type === 'row' ? { ...a, body: a.body.split('\n').map((line) => [line, unlink(line, urls)]).filter(([was, line]) => was === line || /^[^:]*:.*[^\s\p{P}]/u.test(line)).map(([, line]) => line).join('\n') } : a))
      .filter((a) => !(a.type === 'row' && !a.body.trim()))
  };
}

// -> [{ url, state }] with state 'ok', 'gone' or 'unknown'; null when the server could not be asked.
async function checkOutsideLinks(urls) {
  const out = [];
  try {
    for (let i = 0; i < urls.length; i += MAX_CHECKED) {
      const res = await fetch(`${BACKEND_URL || ''}/api/links/check`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ urls: urls.slice(i, i + MAX_CHECKED) })
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (!Array.isArray(data.results)) return null;
      out.push(...data.results);
    }
  } catch {
    return null;
  }
  return out;
}

export { newOutsideLinks, dropLinks, unlink, checkOutsideLinks };
