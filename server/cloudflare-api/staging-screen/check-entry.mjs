import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const worker = new URL('../.cloudflare/output/v1/workers/default/', import.meta.url);
const { exports, manifest, env } = JSON.parse(readFileSync(new URL('worker.config.json', worker)));
const bundle = new URL('bundle/', worker);
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'cloudflare:workers') {
      return { shortCircuit: true, url: 'data:text/javascript,export const env = {}; export class DurableObject {}' };
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === new URL('index.js', bundle).href) {
      return { shortCircuit: true, format: 'module', source: 'export default class { ctx = {exports: {}}; fetch(request) { return request; } }' };
    }
    return next(url, context);
  },
});
const entry = await import(new URL(manifest.mainModule, bundle));
hooks.deregister();

test('browser sessions use a dedicated SQLite object accessible only through Rust', async () => {
  assert.equal(env.BROWSER.type, 'browser');
  assert.equal(env.MOCHI_BROWSER.exportName, 'MochiBrowser');
  assert.equal(exports.MochiBrowser.storage, 'sqlite');
  assert.equal(typeof entry.MochiBrowser.prototype.alarm, 'function');
  const request = new Request('https://staging.invalid/api/v1/assistant/browser', {method: 'POST'});
  assert.equal(await new entry.default().fetch(request), request);
});

test('assistant token requests reach Rust with authentication intact', async () => {
  assert.equal(env.GEMINI_API_KEY.type, 'secrets-store-secret');
  assert.equal(env.GEMINI_API_KEY.secretName, 'GEMINI_API_KEY');
  assert.match(env.GEMINI_API_KEY.storeId, /^[a-f0-9]{32}$/);
  const request = new Request('https://staging.invalid/api/v1/assistant/token', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + crypto.randomUUID(), 'X-SpaceLess-Staging-Token': crypto.randomUUID() },
  });
  assert.equal(await new entry.default().fetch(request), request);
});

test('staging preserves existing ScreenSession alarms without a second grant issuer', () => {
  assert.equal(exports.ScreenSession?.type, 'durable-object', 'Restore the ScreenSession export in build.mjs');
  assert.equal(typeof entry.ScreenSession?.prototype.alarm, 'function');
  assert.equal(entry.ScreenSession.prototype.grant, undefined, 'Only Rust should issue screen grants');
});

test('the staging entry sends the original screen request to Rust', async () => {
  const request = new Request('https://staging.invalid/api/v1/rooms/17/voice/screen?voice_session_id=23', { method: 'POST' });
  assert.equal(await new entry.default().fetch(request), request, 'Delegate screen requests to super.fetch(request)');
});
