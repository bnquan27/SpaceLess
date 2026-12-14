// Staging scenario: Google sign-in.
//   node server/cloudflare-api/verify-staging-google.mjs
//
// Always (no Google account needed):
//   - Google accepts the staging desktop client ID with a loopback redirect and PKCE.
//   - The Worker validates exchange input, has Google secrets configured, reaches Google's
//     token endpoint and rejects an authorization code Google did not issue.
//   - With SPACELESS_VERIFY_EXE, the Windows app starts Google sign-in against staging, opens its
//     loopback listener, rejects a forged callback and cancels. This opens a Google tab in the
//     default browser; the runner cannot close it.
// Full sign-in (needs a Google test account, never a personal one):
//   SPACELESS_GOOGLE_QA_EMAIL=<test account> and SPACELESS_GOOGLE_QA_PROFILE=<browser profile dir>.
//   Prepare the profile once with `--setup-profile` and sign in to the test account by hand.
//   Each run then completes consent in that profile, exchanges the code at staging, signs in
//   twice to prove the account is reused, logs out, and deletes the account if this run created it.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { call, database, json, marker, removeUsers, scenario, setting, tool, until } from './staging-qa.mjs';

const clientIdValue = setting('GOOGLE_OAUTH_CLIENT_ID');
assert.match(clientIdValue, /^[\w-]+\.apps\.googleusercontent\.com$/);
const qaEmail = setting('SPACELESS_GOOGLE_QA_EMAIL', '');
const qaProfile = setting('SPACELESS_GOOGLE_QA_PROFILE', '');
const exe = setting('SPACELESS_VERIFY_EXE', '');
const secret = () => randomBytes(32).toString('base64url');

function authorizationUrl(port, { state, nonce, verifier }) {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  for (const [key, value] of Object.entries({
    client_id: clientIdValue, redirect_uri: `http://127.0.0.1:${port}`, response_type: 'code',
    scope: 'openid email profile', state, nonce,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    ...(qaEmail ? { login_hint: qaEmail } : {}),
  })) url.searchParams.set(key, value);
  return url;
}

if (process.argv.includes('--setup-profile')) {
  assert(qaProfile, 'Set SPACELESS_GOOGLE_QA_PROFILE to the directory that keeps the test sign-in');
  const { chromium } = tool('playwright');
  const context = await chromium.launchPersistentContext(resolve(qaProfile), { channel: 'msedge', headless: false });
  const page = context.pages()[0] ?? await context.newPage();
  await page.goto('https://accounts.google.com/');
  console.log('Sign in to the Google TEST account in the opened window, then close the window.');
  await context.waitForEvent('close', { timeout: 0 });
  process.exit(0);
}

const mark = marker('ggqa');
const run = scenario('google-sign-in', mark);
const db = database();
const created = [];
let error;

/** One OAuth round in the prepared browser profile; resolves with what the exchange needs. */
async function consent(context) {
  const request = { state: secret(), nonce: secret(), verifier: secret() };
  let finish;
  const code = new Promise((ok, fail) => { finish = { ok, fail }; });
  const server = createServer((req, res) => {
    const query = new URL(req.url, 'http://127.0.0.1').searchParams;
    if (query.get('state') !== request.state) { res.writeHead(400).end(); return; }
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('SpaceLess QA: có thể đóng tab này.');
    query.get('code') ? finish.ok(query.get('code')) : finish.fail(new Error('Google returned ' + query.get('error')));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  const page = await context.newPage();
  try {
    await page.goto(authorizationUrl(port, request).href);
    const clicker = (async () => {
      // Pick the hinted account and approve consent when Google asks; stop once redirected.
      for (let n = 0; n < 40 && !page.url().startsWith('http://127.0.0.1'); n++) {
        const account = page.locator(`[data-identifier="${qaEmail.toLowerCase()}"], [data-email="${qaEmail.toLowerCase()}"]`).first();
        const approve = page.getByRole('button', { name: /^(Continue|Tiếp tục|Allow|Cho phép)$/ }).first();
        if (await account.isVisible().catch(() => false)) await account.click().catch(() => {});
        else if (await approve.isVisible().catch(() => false)) await approve.click().catch(() => {});
        else if (/\/(signin\/identifier|v3\/signin\/identifier|challenge)/.test(page.url())) {
          throw Object.assign(new Error('The QA profile is signed out; rerun --setup-profile'), { code: 'GOOGLE_PROFILE_SIGNED_OUT' });
        }
        await delay(750);
      }
    })();
    const value = await Promise.race([code, clicker.then(() => code), delay(45000).then(() => { throw Object.assign(new Error('Google consent timed out'), { code: 'TIMEOUT' }); })]);
    return { code: value, code_verifier: request.verifier, nonce: request.nonce, loopback_port: port };
  } finally {
    await page.close().catch(() => {});
    server.close();
  }
}

try {
  await db.connect();
  run.step('google_accepts_staging_client');
  const probe = await fetch(authorizationUrl(49152, { state: secret(), nonce: secret(), verifier: secret() }), { redirect: 'manual', signal: AbortSignal.timeout(15000) });
  const location = new URL(probe.headers.get('location') ?? '', 'https://accounts.google.com');
  assert.equal(probe.status, 302);
  assert(!location.pathname.includes('/error'), 'Google rejected the staging client: ' + location.searchParams.get('authError'));
  run.check('google_accepts_staging_desktop_client_loopback_redirect_and_pkce', { next: location.pathname });

  run.step('worker_exchange_contract');
  const base = { code: 'qa-' + randomBytes(12).toString('hex'), code_verifier: secret(), nonce: secret(), loopback_port: 49152 };
  const usersBefore = Number((await db.query('SELECT count(*) FROM google_identities')).rows[0].count);
  await call('/auth/google/exchange', { body: { ...base, code_verifier: 'short' }, status: 400, code: 'INVALID_GOOGLE_EXCHANGE' });
  await call('/auth/google/exchange', { body: { ...base, loopback_port: 0 }, status: 400, code: 'INVALID_GOOGLE_EXCHANGE' });
  await call('/auth/google/exchange', { body: { ...base, nonce: 'bad nonce with spaces and long enough!!' }, status: 400, code: 'INVALID_GOOGLE_EXCHANGE' });
  const forged = await call('/auth/google/exchange', { body: base, status: 401, code: 'INVALID_GOOGLE_LOGIN' });
  assert.equal(forged.headers.get('cache-control'), 'no-store');
  const usersAfter = Number((await db.query('SELECT count(*) FROM google_identities')).rows[0].count);
  assert.equal(usersAfter, usersBefore, 'A rejected exchange creates no identity');
  run.check('worker_validates_input_reaches_google_and_rejects_unissued_code', { forgedCode: 401 });

  if (exe) {
    run.step('desktop_google_start_and_cancel');
    const { chromium } = tool('playwright');
    const { attachDesktop, desktopEnvironment } = await import('../../scripts/qa/desktop-target.mjs');
    const profile = await mkdtemp(join(tmpdir(), 'spaceless-googleqa-'));
    const port = 19500 + Math.floor(Math.random() * 1000);
    const child = spawn(resolve(exe), [], { env: desktopEnvironment(profile, port), windowsHide: true, stdio: 'ignore' });
    let browser;
    try {
      let page;
      ({ browser, page } = await attachDesktop({ chromium, child, port, profile }));
      const listeners = () => execFileSync('netstat.exe', ['-ano', '-p', 'tcp'], { encoding: 'utf8' }).split(/\r?\n/)
        .map(line => line.trim().split(/\s+/))
        .filter(parts => parts[1]?.startsWith('127.0.0.1:') && parts[3] === 'LISTENING' && parts.at(-1) === String(child.pid))
        .map(parts => parts[1]);
      const before = new Set(listeners());
      const button = page.getByRole('button', { name: /bằng Google$/ });
      await button.click();
      const callback = await until(() => listeners().find(address => !before.has(address)), 15000, 250);
      assert.equal((await fetch(`http://${callback}/?state=forged&code=qa`, { signal: AbortSignal.timeout(5000) })).status, 400);
      await page.getByRole('button', { name: 'Hủy đăng nhập Google', exact: true }).click();
      await button.waitFor({ timeout: 15000 });
      await until(() => !listeners().includes(callback), 10000, 250);
      run.check('desktop_app_opens_loopback_rejects_forged_callback_and_cancels');
    } finally {
      await browser?.close().catch(() => {});
      if (child.exitCode === null) { child.kill(); await Promise.race([once(child, 'exit'), delay(5000)]); }
      await rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    }
  }

  if (qaEmail && qaProfile) {
    run.step('google_consent');
    const startedAt = new Date();
    const { chromium } = tool('playwright');
    const context = await chromium.launchPersistentContext(resolve(qaProfile), { channel: 'msedge', headless: false });
    try {
      const firstCode = await consent(context);
      const first = await json('/auth/google/exchange', { body: firstCode });
      const profile = await json('/users/me', { token: first.access_token });
      assert.equal(profile.email.toLowerCase(), qaEmail.toLowerCase());
      const identity = await db.query('SELECT created_at FROM google_identities WHERE user_id=$1', [profile.user_id]);
      assert.equal(identity.rowCount, 1);
      if (identity.rows[0].created_at >= startedAt) created.push(profile.user_id);
      run.check('google_consent_exchange_signs_in_to_staging', { newAccount: created.length === 1 });

      run.step('code_single_use_and_account_reuse');
      await call('/auth/google/exchange', { body: firstCode, status: 401, code: 'INVALID_GOOGLE_LOGIN' });
      const second = await json('/auth/google/exchange', { body: await consent(context) });
      assert.equal((await json('/users/me', { token: second.access_token })).user_id, profile.user_id);
      await call('/auth/login', { body: { username: profile.username, password: 'Khong-co-mat-khau-1!' }, status: 401, code: 'INVALID_CREDENTIALS' });
      run.check('code_is_single_use_and_second_sign_in_reuses_the_account');

      run.step('logout');
      await call('/auth/logout', { method: 'POST', token: second.access_token, status: 204 });
      await call('/users/me', { token: second.access_token, status: 401 });
      await json('/users/me', { token: first.access_token });
      await call('/auth/logout', { method: 'POST', token: first.access_token, status: 204 });
      run.check('logout_ends_only_that_google_session');
    } finally {
      await context.close().catch(() => {});
    }
  } else {
    run.report.full_consent = 'not_configured';
  }
} catch (caught) {
  error = caught;
} finally {
  await run.finish(error, async () => {
    try {
      return { outcome: 'passed', accountsRemoved: await removeUsers(db, created) };
    } finally {
      await db.end().catch(() => {});
    }
  });
}
