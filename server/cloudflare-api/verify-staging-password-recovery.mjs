// Staging scenario: password recovery through the deployed Worker.
//   node server/cloudflare-api/verify-staging-password-recovery.mjs
//
// With SPACELESS_RECOVERY_QA_INBOX=<name>@gmail.com the account uses the plus address
// <name>+<run marker>@gmail.com, so the Worker issues a real token and Gmail delivers the
// email to that QA inbox. The emailed token stays secret: the runner swaps the issued row's
// hash for one it knows, keeping the Worker-set expiry, then resets through the API.
// Without the inbox no email is sent: the runner inserts a 15-minute token row itself and
// records issuance as "seeded".
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { call, database, json, marker, openSocket, registerAccounts, cleanupRun, scenario, setting, strongPassword, until } from './staging-qa.mjs';

const mark = marker('pwqa');
const run = scenario('password-recovery', mark);
const db = database();
const inbox = setting('SPACELESS_RECOVERY_QA_INBOX', '');
assert(!inbox || /^[a-z0-9.]+@gmail\.com$/i.test(inbox), 'SPACELESS_RECOVERY_QA_INBOX must be a plain Gmail address');
const neutral = 'Đã tiếp nhận yêu cầu, bạn sẽ nhận được email nếu đã đăng ký';
const sockets = [];
let error;

const tokenColumns = async () => new Set((await db.query(
  "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='password_reset_tokens'")).rows.map(row => row.column_name));
const unused = columns => columns.has('is_used') ? 'NOT is_used' : 'used_at IS NULL';
const forgot = email => json('/auth/forgot-password', { body: { email } });

try {
  await db.connect();
  run.step('fixtures');
  const email = inbox ? inbox.replace('@', '+' + mark + '@') : undefined;
  const [account] = await registerAccounts(mark, 1, () => (email ? { email } : {}));
  const columns = await tokenColumns();
  const oldSocket = await openSocket(account.token);
  sockets.push(oldSocket);

  run.step('neutral_response_and_quota_for_unknown_address');
  const unknown = `${mark}_unknown@example.invalid`;
  for (let n = 0; n < 3; n++) assert.equal((await forgot(unknown)).message, neutral);
  const limited = await call('/auth/forgot-password', { body: { email: unknown }, status: 429, code: 'RATE_LIMITED' });
  assert(Number(limited.headers.get('retry-after')) > 0 && Number(limited.headers.get('retry-after')) <= 900);
  await call('/auth/forgot-password', { body: { email: 'không-phải-email' }, status: 400, code: 'INVALID_EMAIL' });
  run.check('unknown_address_gets_neutral_reply_and_is_limited_after_three_requests', { retryAfter: limited.headers.get('retry-after') });

  run.step('token_issuance');
  let issuance;
  if (email) {
    assert.equal((await forgot(email)).message, neutral);
    const issued = await until(async () => (await db.query(
      `SELECT expires_at - now() AS remaining FROM password_reset_tokens WHERE user_id=$1 AND ${unused(columns)}`, [account.id])).rows, 10000);
    assert.equal(issued.length, 1, 'Exactly one unused token per request');
    issuance = 'worker';
  } else {
    issuance = 'seeded';
    const placeholder = createHash('sha256').update(randomBytes(32)).digest();
    await db.query("INSERT INTO password_reset_tokens (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '15 minutes')", [placeholder, account.id]);
  }
  const token = randomBytes(32).toString('hex');
  const swapped = await db.query(`UPDATE password_reset_tokens SET token_hash=$1 WHERE user_id=$2 AND ${unused(columns)} AND expires_at > now() + interval '14 minutes'`,
    [createHash('sha256').update(Buffer.from(token, 'hex')).digest(), account.id]);
  assert.equal(swapped.rowCount, 1, 'The token was issued with a 15-minute lifetime');
  run.check('known_address_issues_one_fifteen_minute_token', { issuance, emailSent: Boolean(email) });

  run.step('reset_validation');
  await call('/auth/reset-password', { body: { token: 'not-a-token', new_password: strongPassword() }, status: 400, code: 'INVALID_RESET_TOKEN' });
  await call('/auth/reset-password', { body: { token: randomBytes(32).toString('hex'), new_password: strongPassword() }, status: 400, code: 'INVALID_RESET_TOKEN' });
  await call('/auth/reset-password', { body: { token, new_password: 'yeu' }, status: 400, code: 'INVALID_PASSWORD' });
  run.check('malformed_unknown_token_and_weak_password_are_rejected_without_using_the_token');

  run.step('reset');
  const newPassword = strongPassword();
  await call('/auth/reset-password', { body: { token, new_password: newPassword }, status: 204 });
  run.check('valid_token_resets_password');

  run.step('sessions_revoked');
  await call('/users/me', { token: account.token, status: 401 });
  await until(() => !oldSocket.isOpen(), 15000);
  await call('/auth/login', { body: { username: account.username, password: account.password }, status: 401, code: 'INVALID_CREDENTIALS' });
  const fresh = await json('/auth/login', { body: { username: account.username, password: newPassword } });
  assert.equal((await json('/users/me', { token: fresh.access_token })).user_id, account.id);
  run.check('reset_revokes_old_session_and_socket_and_only_new_password_signs_in');

  run.step('token_single_use');
  await call('/auth/reset-password', { body: { token, new_password: strongPassword() }, status: 400, code: 'INVALID_RESET_TOKEN' });
  const expiredToken = randomBytes(32).toString('hex');
  await db.query("INSERT INTO password_reset_tokens (token_hash, user_id, expires_at) VALUES ($1, $2, now() - interval '1 minute')",
    [createHash('sha256').update(Buffer.from(expiredToken, 'hex')).digest(), account.id]);
  await call('/auth/reset-password', { body: { token: expiredToken, new_password: strongPassword() }, status: 400, code: 'INVALID_RESET_TOKEN' });
  run.check('used_and_expired_tokens_are_rejected');

  run.step('change_password_after_reset');
  const changed = strongPassword();
  await call('/auth/change-password', { body: { current_password: 'Sai-mat-khau-1!', new_password: changed }, token: fresh.access_token, status: 400, code: 'WRONG_PASSWORD' });
  await call('/auth/change-password', { body: { current_password: newPassword, new_password: changed }, token: fresh.access_token, status: 204 });
  await call('/users/me', { token: fresh.access_token, status: 401 });
  await json('/auth/login', { body: { username: account.username, password: changed } });
  run.check('signed_in_password_change_checks_current_password_and_revokes_sessions');
} catch (caught) {
  error = caught;
} finally {
  for (const { socket } of sockets) socket.terminate();
  await run.finish(error, () => cleanupRun(db, mark));
}
