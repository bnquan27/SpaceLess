import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { loadLinkPreview } from '../../src/lib/link-preview.ts';

let active = 0;
let maximum = 0;
const requests = new Map();
const server = createServer(async (request, response) => {
  active++;
  maximum = Math.max(maximum, active);
  try {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const { url } = JSON.parse(Buffer.concat(chunks));
    const count = (requests.get(url) ?? 0) + 1;
    requests.set(url, count);
    await delay(url.includes('slow') ? 100 : 15);
    response.setHeader('content-type', 'application/json');
    if (url.includes('auth') && count === 1) {
      response.statusCode = 401;
      response.end(JSON.stringify({ error: { code: 'UNAUTHORIZED' } }));
    } else {
      response.end(JSON.stringify(url.includes('unavailable') && count === 1 ? { status: 'unavailable' } : { status: 'unverified', title: url }));
    }
  } finally { active--; }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const endpoint = `http://127.0.0.1:${server.address().port}`;
const api = {
  async request(path, method, body, signal) {
    assert.equal(path, '/link-previews');
    const response = await fetch(endpoint, { method, signal, body: JSON.stringify(body) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  },
};
try {
  const links = Array.from({ length: 12 }, (_, index) => `https://example.com/${index}`);
  const results = await Promise.all([...links, links[0], links[1]].map(url => loadLinkPreview(api, url)));
  assert(results.every(value => value.status === 'unverified'));
  assert.equal(maximum, 3);
  assert(links.every(url => requests.get(url) === 1), 'Repeated URLs share an in-flight request');
  await loadLinkPreview(api, links[0]);
  assert.equal(requests.get(links[0]), 1, 'Resolved previews are cached');

  const abort = new AbortController();
  const shared = 'https://example.com/slow-shared';
  const cancelled = assert.rejects(loadLinkPreview(api, shared, abort.signal), { name: 'AbortError' });
  const remaining = loadLinkPreview(api, shared);
  abort.abort();
  await cancelled;
  assert.equal((await remaining).title, shared, 'Cancelling one card preserves another subscriber');
  assert.equal(requests.get(shared), 1);

  const blockers = links.slice(0, 3).map((_, index) => loadLinkPreview(api, `https://example.com/slow-${index}`));
  const queuedAbort = new AbortController();
  const queued = 'https://example.com/cancelled-before-start';
  const removed = assert.rejects(loadLinkPreview(api, queued, queuedAbort.signal), { name: 'AbortError' });
  queuedAbort.abort();
  await Promise.all([...blockers, removed]);
  await delay(10);
  assert.equal(requests.get(queued), undefined, 'A disposed queued card makes no HTTP request');
  assert.equal((await loadLinkPreview(api, queued)).title, queued, 'A new subscriber can retry a disposed URL');

  const transient = 'https://example.com/unavailable';
  assert.equal((await loadLinkPreview(api, transient)).status, 'unavailable');
  assert.equal((await loadLinkPreview(api, transient)).status, 'unverified', 'Unavailable responses are not cached');
  const auth = 'https://example.com/auth';
  await assert.rejects(loadLinkPreview(api, auth), /HTTP 401/);
  assert.equal((await loadLinkPreview(api, auth)).status, 'unverified', 'Auth failures are not cached');
  console.log('PASS bounded concurrency, in-flight dedup, cache, subscriber cancellation, queued disposal and transient retries over real HTTP');
} finally {
  server.closeAllConnections();
  server.close();
  await once(server, 'close');
}
