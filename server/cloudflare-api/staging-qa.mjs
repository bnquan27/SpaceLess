// Shared fixture for the staging scenarios in verify-staging-*.mjs. Each run registers
// throwaway accounts through the public API, tags them with one marker, and removes every
// row they own from the staging database afterwards.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { isAbsolute, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseEnv } from 'node:util';

export const origin = 'https://spaceless-staging-api.whgaming200.workers.dev';
export const api = origin + '/api/v1';
const require = createRequire(import.meta.url);
const fileConfig = existsSync('.env.staging.local') ? parseEnv(readFileSync('.env.staging.local', 'utf8')) : {};

export function setting(name, fallback) {
  const value = process.env[name] ?? fileConfig[name] ?? fallback;
  if (value === undefined) throw Object.assign(new Error('Missing setting ' + name), { code: 'MISSING_SETTING' });
  return value;
}

export function tool(name) {
  const root = resolve(setting('SPACELESS_TEST_TOOLS', '.tools/qa/node_modules'));
  assert(isAbsolute(root));
  return require(join(root, name));
}

export function database() {
  const url = new URL(setting('DATABASE_URL'));
  assert.match(url.hostname, /\.pooler\.supabase\.com$/, 'Staging scenarios only run against the Supabase staging pooler');
  const { Client } = tool('pg');
  const db = new Client({
    host: url.hostname, port: Number(url.port), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), database: decodeURIComponent(url.pathname.slice(1)),
    ssl: { ca: readFileSync(resolve(setting('SPACELESS_STAGING_CA', 'docs/qa/supabase-staging-20261119-190740/prod-ca-2021.crt')), 'utf8'), rejectUnauthorized: true },
    connectionTimeoutMillis: 15000, statement_timeout: 20000,
  });
  db.on('error', () => {});
  return db;
}

export class ApiStatusError extends Error {
  constructor(method, path, status, expected, code) {
    super(`${method} ${path.split('?')[0]} returned ${status} ${code ?? ''}, expected ${expected}`.trim());
    Object.assign(this, { status, expected, code });
  }
}

/** Calls the staging API and asserts the status (and error code when given). */
export async function call(path, { method, body, token, status = 200, code, headers = {} } = {}) {
  method ??= body === undefined ? 'GET' : 'POST';
  const response = await fetch(api + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(25000),
    headers: { ...headers, ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (response.status !== status || (code && data?.error?.code !== code)) {
    throw new ApiStatusError(method, path, response.status, status, data?.error?.code);
  }
  return { data, headers: response.headers };
}

export const json = async (path, options) => (await call(path, options)).data;
export const marker = prefix => prefix + '_' + randomBytes(6).toString('hex');
export const clientId = () => randomBytes(16).toString('hex');
// Satisfies the shared password policy: 8–128 characters with an upper-case letter, a digit and a symbol.
export const strongPassword = () => 'Qa1!' + randomBytes(18).toString('base64url');

export async function until(predicate, timeoutMs = 20000, intervalMs = 150) {
  const deadline = Date.now() + timeoutMs;
  do {
    const value = await predicate();
    if (value) return value;
    await delay(intervalMs);
  } while (Date.now() < deadline);
  throw Object.assign(new Error('Timed out waiting for expected state'), { code: 'TIMEOUT' });
}

/** Registers `count` accounts named `<mark>_<n>` through the public API and signs each in. */
export async function registerAccounts(mark, count, overrides = () => ({})) {
  const accounts = [];
  for (let n = 0; n < count; n++) {
    const account = {
      username: `${mark}_${n}`, password: strongPassword(), full_name: 'Staging QA ' + n,
      date_of_birth: '2000-01-01', phone: '+84900000000', email: `${mark}_${n}@example.invalid`, ...overrides(n),
    };
    accounts.push(account);
    await json('/auth/register', { body: account, status: 201 });
    account.token = (await json('/auth/login', { body: { username: account.username, password: account.password } })).access_token;
    account.id = (await json('/users/me', { token: account.token })).user_id;
    assert.match(account.id, /^[1-9]\d*$/);
  }
  return accounts;
}

/** Creates a channel owned by accounts[0] with every other account as a member, plus the given rooms. */
export async function channelWithRooms(mark, accounts, rooms) {
  const [owner, ...members] = accounts;
  const created = await json('/channels', { body: { channel_name: mark }, token: owner.token, status: 201 });
  const channelId = created.channel.channel_id;
  await json('/channels/' + channelId, { method: 'PATCH', body: { join_mode: 'PUBLIC_LINK' }, token: owner.token });
  for (const member of members) {
    await json('/channel-links/' + created.channel.invite_code + '/join', { method: 'POST', token: member.token });
  }
  const ids = {};
  for (const [name, type] of Object.entries(rooms)) {
    ids[name] = (await json(`/channels/${channelId}/rooms`, {
      body: { room_name: `${mark}_${name}`, type, is_private: false, member_ids: [] }, token: owner.token, status: 201,
    })).room_id;
  }
  return { channelId, rooms: ids };
}

/** Opens an authenticated WebSocket and collects every JSON frame it receives. */
export async function openSocket(token) {
  const { WebSocket } = tool('ws');
  const socket = new WebSocket(api.replace('https:', 'wss:') + '/ws', {
    headers: { Authorization: 'Bearer ' + token }, handshakeTimeout: 15000, maxPayload: 256 * 1024,
  });
  const events = [];
  socket.on('message', raw => { try { events.push(JSON.parse(raw.toString())); } catch {} });
  socket.on('error', () => {});
  const closed = new Promise(ok => socket.once('close', ok));
  await new Promise((ok, fail) => { socket.once('open', ok); socket.once('unexpected-response', (_, res) => fail(new ApiStatusError('GET', '/ws', res.statusCode, 101))); socket.once('error', fail); });
  return { socket, events, closed, isOpen: () => socket.readyState === WebSocket.OPEN };
}

/** Deletes every staging row owned by the accounts whose usernames start with `mark_`. */
export async function removeAccounts(db, mark) {
  const owned = await db.query("SELECT id::text, username FROM users WHERE username LIKE $1 ESCAPE '\\'", [mark.replace(/_/g, '\\_') + '\\_%']);
  assert(owned.rows.every(row => row.username.startsWith(mark + '_')));
  return removeUsers(db, owned.rows.map(row => row.id));
}

/** Deletes the given users and every staging row they own. Callers must prove ownership first. */
export async function removeUsers(db, ids) {
  if (!ids.length) return 0;
  // Staging may lag the repository's migrations; skip tables it does not have.
  const tables = new Set((await db.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'")).rows.map(row => row.table_name));
  await db.query('BEGIN');
  try {
    const channels = (await db.query('SELECT id::text FROM channels WHERE creator_id = ANY($1::bigint[])', [ids])).rows.map(row => row.id);
    const rooms = (await db.query(`SELECT id::text FROM rooms WHERE channel_id = ANY($1::bigint[])
      OR id IN (SELECT room_id FROM dm_pairs WHERE lo = ANY($2::bigint[]) OR hi = ANY($2::bigint[]))`, [channels, ids])).rows.map(row => row.id);
    const sessions = (await db.query('SELECT id::text FROM voice_sessions WHERE user_id = ANY($1::bigint[]) OR room_id = ANY($2::bigint[])', [ids, rooms])).rows.map(row => row.id);
    const streams = [...ids.map(id => 'user:' + id), ...rooms.map(id => 'room:' + id),
      ...sessions.map(id => 'voice-session:' + id), ...channels.map(id => 'channel:' + id)];
    const run = (sql, params) => {
      const table = sql.match(/^DELETE FROM (\w+)/)[1];
      return tables.has(table) ? db.query(sql, params) : Promise.resolve({ rowCount: 0 });
    };
    for (const table of ['outbox_events', 'stream_revisions']) await run(`DELETE FROM ${table} WHERE stream = ANY($1::text[])`, [streams]);
    await run('DELETE FROM message_notifications WHERE user_id = ANY($1::bigint[])', [ids]);
    await run('DELETE FROM message_reactions WHERE user_id = ANY($1::bigint[])', [ids]);
    await run('DELETE FROM message_attachments WHERE message_id IN (SELECT id FROM messages WHERE room_id = ANY($1::bigint[]))', [rooms]);
    await run('DELETE FROM media_jobs WHERE voice_session_id = ANY($1::bigint[])', [sessions]);
    for (const table of ['media_jobs', 'voice_sessions', 'dm_calls', 'message_reads', 'message_send_receipts', 'deleted_message_keys', 'messages', 'room_members', 'dm_pairs']) {
      await run(`DELETE FROM ${table} WHERE room_id = ANY($1::bigint[])`, [rooms]);
    }
    await run('DELETE FROM file_uploads WHERE owner_id = ANY($1::bigint[])', [ids]);
    await run('DELETE FROM rooms WHERE id = ANY($1::bigint[])', [rooms]);
    await run('DELETE FROM room_categories WHERE channel_id = ANY($1::bigint[])', [channels]);
    await run('DELETE FROM channel_invitations WHERE channel_id = ANY($1::bigint[]) OR inviter_id = ANY($2::bigint[]) OR invitee_id = ANY($2::bigint[])', [channels, ids]);
    await run('DELETE FROM channel_members WHERE channel_id = ANY($1::bigint[]) OR user_id = ANY($2::bigint[])', [channels, ids]);
    await run('DELETE FROM channels WHERE id = ANY($1::bigint[])', [channels]);
    await run('DELETE FROM user_blocks WHERE blocker_id = ANY($1::bigint[]) OR blocked_id = ANY($1::bigint[])', [ids]);
    await run('DELETE FROM relations WHERE lo = ANY($1::bigint[]) OR hi = ANY($1::bigint[])', [ids]);
    for (const table of ['google_identities', 'password_reset_tokens', 'message_send_windows', 'revoked_tokens', 'auth_sessions', 'user_details']) {
      await run(`DELETE FROM ${table} WHERE ${table === 'message_send_windows' ? 'sender_id' : 'user_id'} = ANY($1::bigint[])`, [ids]);
    }
    const removed = await db.query('DELETE FROM users WHERE id = ANY($1::bigint[])', [ids]);
    assert.equal(removed.rowCount, ids.length);
    await db.query('COMMIT');
    return ids.length;
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

/** Removes the run's accounts and always closes the database connection. */
export async function cleanupRun(db, mark) {
  try {
    return { outcome: 'passed', accountsRemoved: await removeAccounts(db, mark) };
  } finally {
    await db.end().catch(() => {});
  }
}

/**
 * Collects named checks for one scenario and writes docs/qa/staging-scenarios/<name>.json.
 * Diagnostics never contain tokens, passwords or e-mail addresses.
 */
export function scenario(name, mark) {
  const report = { scenario: name, run: mark, worker: new URL(origin).hostname, started_at: new Date().toISOString(), checks: [] };
  let step = 'configuration';
  return {
    report,
    step(value) { step = value; },
    check(check, data = {}) {
      report.checks.push({ check, ...data });
      console.log(JSON.stringify({ scenario: name, check, outcome: 'passed', ...data }));
    },
    /** Records a failed check without stopping the run, so later steps still report. */
    fail(check, data = {}) {
      report.checks.push({ check, outcome: 'failed', ...data });
      console.error(JSON.stringify({ scenario: name, check, outcome: 'failed', ...data }));
    },
    async finish(error, cleanup) {
      if (error) {
        report.failure = { step, code: error.code ?? error.name, status: error.status, expected: error.expected, message: String(error.message).slice(0, 300) };
        console.error(JSON.stringify({ scenario: name, outcome: 'failed', ...report.failure }));
      }
      try {
        report.cleanup = await cleanup();
      } catch (cleanupError) {
        report.cleanup = { outcome: 'failed', code: cleanupError.code ?? cleanupError.name };
        console.error(JSON.stringify({ scenario: name, cleanup: 'failed', code: report.cleanup.code }));
      }
      const failedChecks = report.checks.some(check => check.outcome === 'failed');
      report.outcome = !error && !failedChecks && report.cleanup?.outcome !== 'failed' ? 'passed' : 'failed';
      report.finished_at = new Date().toISOString();
      const directory = resolve('docs/qa/staging-scenarios');
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, name + '.json'), JSON.stringify(report, null, 2) + '\n');
      if (report.outcome !== 'passed') process.exitCode = 1;
      console.log(JSON.stringify({ scenario: name, outcome: report.outcome, checks: report.checks.length }));
      return report;
    },
  };
}
