import express, { Router } from 'express';

import { getSession } from '../session.js';

const router = Router();

// Chat's request to a model service, sent from here instead of the browser.
// The only reason: these services send their rate limits (x-ratelimit-*) in
// headers a web page may not read. The user's API key arrives in the
// Authorization header, is passed on and is never stored or logged.
// Only the services listed here can be reached, so this is not an open proxy.
const RELAY_TARGETS = {
  groq: 'https://api.groq.com/openai/v1/chat/completions'
};
const PASS_HEADERS = /^(x-ratelimit-.*|retry-after|content-type|x-request-id)$/i;

router.post('/api/chat/relay/:service', express.json({ limit: '4mb' }), async (req, res) => {
  const target = RELAY_TARGETS[req.params.service];
  if (!target) {
    res.status(404).json({ error: 'Unknown service' });
    return;
  }
  const session = await getSession(req, res);
  if (!session.refreshToken) {
    res.status(401).json({ error: 'Not signed in' });
    return;
  }
  const abort = new AbortController();
  res.on('close', () => abort.abort());
  let upstream;
  try {
    upstream = await fetch(target, {
      method: 'POST',
      signal: abort.signal,
      headers: { 'Content-Type': 'application/json', Authorization: req.get('authorization') || '' },
      body: JSON.stringify(req.body)
    });
  } catch (err) {
    if (!abort.signal.aborted) res.status(502).json({ error: 'Could not reach the service' });
    return;
  }
  res.status(upstream.status);
  const exposed = ['X-Store-Relay'];
  upstream.headers.forEach((v, k) => {
    if (!PASS_HEADERS.test(k)) return;
    res.setHeader(k, v);
    exposed.push(k);
  });
  res.setHeader('Access-Control-Expose-Headers', exposed.join(', '));
  // Marks the reply as relayed, and keeps `compression` from holding the stream back.
  res.setHeader('X-Store-Relay', '1');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.flushHeaders();
  try {
    for await (const chunk of upstream.body) res.write(chunk);
  } catch {
    // The browser went away or the service cut the stream; nothing to add.
  }
  res.end();
});

export { router as chatRouter };
