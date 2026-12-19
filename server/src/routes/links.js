import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

import express, { Router } from 'express';

import { getSession } from '../session.js';

const router = Router();

// Chat's outside links: does each address load? Asked from here because a
// web page may not read another site's reply. Signed-in users only, a few
// addresses per request, public web addresses only (never this machine or
// a private network), so this cannot be used to reach anything internal.
const MAX_URLS = 20;
const TIMEOUT_MS = 7000;
const MAX_REDIRECTS = 4;

function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const low = ip.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(low);
  if (mapped) return isPrivateAddress(mapped[1]);
  return low === '::' || low === '::1' || /^f[cd]/.test(low) || /^fe[89ab]/.test(low) || low.startsWith('ff') || low.startsWith('64:ff9b:') || low.startsWith('::ffff:');
}

// The name is resolved once, by the connection itself, and a private
// address fails it: there is no second lookup that could answer differently.
function publicLookup(host, options, done) {
  dns.lookup(host, { ...options, all: true }, (err, found) => {
    if (err) return done(err);
    if (!found.length || found.some((a) => isPrivateAddress(a.address))) return done(Object.assign(new Error('Not a public address'), { code: 'EPRIVATE' }));
    return options.all ? done(null, found) : done(null, found[0].address, found[0].family);
  });
}

// -> { status, location } of a GET, the body unread.
function head(url, signal) {
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http).get(
      url,
      { lookup: publicLookup, signal, agent: false, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; store-link-check)', Accept: 'text/html,*/*;q=0.8' } },
      (res) => {
        resolve({ status: res.statusCode, location: res.headers.location });
        res.destroy();
      }
    );
    req.on('error', reject);
  });
}

function publicUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (url.port && !['80', '443'].includes(url.port)) return null;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  // A name is checked when it is connected to (publicLookup); a literal address has no lookup, so here.
  return net.isIP(host) && isPrivateAddress(host) ? null : url;
}

// -> 'ok' (the page loads), 'gone' (no such page or site), 'unknown' (the site would not say: sign-in wall, bots refused, too slow).
async function checkUrl(raw) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    let next = raw;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const url = publicUrl(next);
      if (!url) return 'unknown';
      const res = await head(url, abort.signal);
      if (res.status >= 300 && res.status < 400 && res.location) {
        next = new URL(res.location, url).href;
        continue;
      }
      if (res.status >= 200 && res.status < 300) return 'ok';
      return res.status === 404 || res.status === 410 ? 'gone' : 'unknown';
    }
    return 'unknown';
  } catch (err) {
    return err.code === 'ENOTFOUND' ? 'gone' : 'unknown'; // the name does not resolve
  } finally {
    clearTimeout(timer);
  }
}

router.post('/api/links/check', express.json({ limit: '64kb' }), async (req, res) => {
  const session = await getSession(req, res);
  if (!session.refreshToken) {
    res.status(401).json({ error: 'Not signed in' });
    return;
  }
  const urls = [...new Set((Array.isArray(req.body?.urls) ? req.body.urls : []).filter((u) => typeof u === 'string' && u.length <= 2000))].slice(0, MAX_URLS);
  const results = await Promise.all(urls.map(async (url) => ({ url, state: await checkUrl(url) })));
  res.json({ results });
});

export { router as linksRouter, isPrivateAddress };
