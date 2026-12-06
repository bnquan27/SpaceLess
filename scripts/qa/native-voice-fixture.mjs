import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseEnv } from 'node:util';

const api = 'https://spaceless-staging-api.whgaming200.workers.dev/api/v1';
const require = createRequire(import.meta.url);

async function nativeVoiceFixture(recovery) {
  const config = parseEnv(readFileSync('.env.staging.local', 'utf8'));
  const database = new URL(config.DATABASE_URL);
  assert.equal(database.hostname, 'aws-0-ap-southeast-1.pooler.supabase.com');
  const { Client } = require(join(resolve(process.env.SPACELESS_TEST_TOOLS || '.tools/qa/node_modules'), 'pg'));
  const dbOptions = {
    connectionString: database.href.replace(/\?.*$/, ''),
    ssl: {
      ca: readFileSync(resolve(process.env.SPACELESS_STAGING_CA || 'docs/qa/supabase-staging-20261119-190740/prod-ca-2021.crt')),
      rejectUnauthorized: true,
    },
    connectionTimeoutMillis: 15000,
    query_timeout: 20000,
  };
  let db = new Client(dbOptions);
  const name = recovery?.name || 'nativevoiceqa_' + randomBytes(8).toString('hex');
  const accounts = ['An', 'Bình'].map((displayName, index) => ({
    username: name + '_' + index,
    password: randomBytes(24).toString('base64url'),
    full_name: 'QA ' + displayName,
    email: name + '_' + index + '@example.invalid',
    date_of_birth: '2000-01-01',
    phone: '+84900000000',
  }));
  const channel = { id: undefined, name };
  const rooms = [{ name: 'Studio' }, { name: 'Sảnh' }];
  const tokens = new Map();
  let connected = false;
  let closed = false;

  async function request(path, method = 'GET', body, token) {
    const gate = process.env.SPACELESS_DESKTOP_STAGING_TOKEN || config.STAGING_GATE_TOKEN;
    const response = await fetch(api + path, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(gate ? { 'x-spaceless-staging-token': gate } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const value = response.status === 204 ? null : await response.json();
    assert(response.ok, method + ' ' + path.split('?')[0] + ' returned ' + response.status);
    return value;
  }

  async function cleanup() {
    if (closed) return;
    if (!connected) {
      db = new Client(dbOptions);
      await db.connect();
      connected = true;
    }
    try {
      await removeFixture();
    } finally {
      await db.end();
      connected = false;
    }
  }

  async function removeFixture() {
    const users = (await db.query('SELECT id::text, username FROM users WHERE username=ANY($1::text[]) ORDER BY username',
      [accounts.map(account => account.username)])).rows;
    const ids = users.map(user => user.id);
    if (recovery && users.length) assert.deepEqual(users, recovery.userIds.map((id, index) => ({ id, username: name + '_' + index })), 'Recovery identities changed');
    const owned = (await db.query('SELECT id::text, creator_id::text, name, is_available FROM channels WHERE name=$1', [name])).rows;
    assert(owned.length <= 1, 'Fixture channel name is ambiguous');
    const [current] = owned;
    if (current) {
      const owner = users.find(user => user.username === accounts[0].username);
      assert(owner && current.creator_id === owner.id, 'Refusing cleanup of a channel with a different creator');
      channel.id = current.id;
      const members = (await db.query('SELECT user_id::text FROM channel_members WHERE channel_id=$1', [channel.id])).rows;
      assert(members.every(member => ids.includes(member.user_id)), 'Refusing cleanup of a channel with outside members');
      if (current.is_available) {
        assert(!recovery, 'Recovery requires an already disabled fixture channel');
        let ownerToken = tokens.get(accounts[0]);
        if (!ownerToken) {
          ownerToken = (await request('/auth/login', 'POST', {
            username: accounts[0].username, password: accounts[0].password,
          })).access_token;
          tokens.set(accounts[0], ownerToken);
        }
        await request('/channels/' + channel.id, 'DELETE', undefined, ownerToken);
      }
      const deadline = Date.now() + 20000;
      let remaining;
      do {
        remaining = (await db.query('SELECT id FROM voice_sessions WHERE user_id=ANY($1::bigint[])', [ids])).rowCount;
        if (remaining) await delay(250);
      } while (remaining && Date.now() < deadline);
      assert.equal(remaining, 0, 'Fixture voice sessions remain; preserving revocation jobs for retry');
    }
    await db.query('BEGIN');
    try {
      const locked = (await db.query('SELECT id::text, username FROM users WHERE username=ANY($1::text[]) ORDER BY username FOR UPDATE',
        [accounts.map(account => account.username)])).rows;
      assert.deepEqual(locked, users, 'Fixture users changed during cleanup');
      if (current) {
        const rows = (await db.query('SELECT creator_id::text, name FROM channels WHERE id=$1 FOR UPDATE', [channel.id])).rows;
        assert.deepEqual(rows, [{ creator_id: current.creator_id, name }]);
      }
      const roomIds = (await db.query('SELECT id::text FROM rooms WHERE channel_id=$1', [channel.id ?? null])).rows.map(row => row.id);
      const voiceStreams = (await db.query("SELECT DISTINCT stream FROM outbox_events WHERE stream LIKE 'voice-session:%' AND data->'payload'->>'user_id'=ANY($1::text[])", [ids])).rows.map(row => row.stream);
      const streams = [...ids.map(id => 'user:' + id), ...roomIds.map(id => 'room:' + id), ...voiceStreams, ...(channel.id ? ['channel:' + channel.id] : [])];
      for (const table of ['outbox_events', 'stream_revisions']) {
        await db.query('DELETE FROM ' + table + ' WHERE stream=ANY($1::text[])', [streams]);
      }
      for (const table of ['media_jobs', 'message_reads', 'message_send_receipts', 'messages', 'room_moderator_denials', 'room_members']) {
        await db.query('DELETE FROM ' + table + ' WHERE room_id=ANY($1::bigint[])', [roomIds]);
      }
      await db.query('DELETE FROM rooms WHERE id=ANY($1::bigint[])', [roomIds]);
      if (channel.id) {
        await db.query('DELETE FROM room_categories WHERE channel_id=$1', [channel.id]);
        await db.query('DELETE FROM channel_invitations WHERE channel_id=$1', [channel.id]);
        await db.query('DELETE FROM channel_members WHERE channel_id=$1 AND user_id=ANY($2::bigint[])', [channel.id, ids]);
        const removed = await db.query('DELETE FROM channels WHERE id=$1 AND name=$2 AND creator_id=$3', [channel.id, name, current.creator_id]);
        assert.equal(removed.rowCount, 1);
      }
      for (const table of ['message_notifications', 'password_reset_tokens', 'google_identities', 'revoked_tokens', 'auth_sessions', 'user_details']) {
        await db.query('DELETE FROM ' + table + ' WHERE user_id=ANY($1::bigint[])', [ids]);
      }
      const removed = await db.query('DELETE FROM users WHERE id=ANY($1::bigint[]) AND username=ANY($2::text[])',
        [ids, accounts.map(account => account.username)]);
      assert.equal(removed.rowCount, ids.length);
      await db.query('COMMIT');
      assert.equal((await db.query('SELECT id FROM users WHERE username=ANY($1::text[])', [accounts.map(account => account.username)])).rowCount, 0);
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }
    tokens.clear();
    closed = true;
  }

  try {
    await db.connect();
    connected = true;
    if (recovery) {
      await cleanup();
      return { name, removedUserIds: recovery.userIds };
    }
    assert.equal((await request('/status')).status, 'ready');
    for (const account of accounts) {
      assert.equal((await request('/auth/register', 'POST', account)).username, account.username);
      const token = (await request('/auth/login', 'POST', { username: account.username, password: account.password })).access_token;
      tokens.set(account, token);
      account.id = (await request('/users/me', 'GET', undefined, token)).user_id;
      const persisted = (await db.query('SELECT id::text FROM users WHERE username=$1', [account.username])).rows;
      assert.deepEqual(persisted, [{ id: account.id }], 'Staging API and database disagree about fixture user');
    }
    const owner = tokens.get(accounts[0]);
    channel.id = (await request('/channels', 'POST', { channel_name: name }, owner)).channel.channel_id;
    const persisted = (await db.query('SELECT creator_id::text, name FROM channels WHERE id=$1', [channel.id])).rows;
    assert.deepEqual(persisted, [{ creator_id: accounts[0].id, name }]);
    await db.query('INSERT INTO channel_members (channel_id,user_id,role_id) VALUES ($1,$2,3)', [channel.id, accounts[1].id]);
    for (const room of rooms) {
      room.id = (await request('/channels/' + channel.id + '/rooms', 'POST', {
        room_name: room.name, type: 'VOICE', is_private: true, member_ids: [accounts[1].id],
      }, owner)).room_id;
    }
    return {
      accounts,
      channel,
      rooms,
      marker: name,
      async verifyRoomAssignments(expectedRooms) {
        const ids = accounts.map(account => account.id);
        const rows = (await db.query(
          'SELECT user_id::text, room_id::text FROM voice_sessions WHERE user_id=ANY($1::bigint[])',
          [ids],
        )).rows;
        assert.equal(rows.length, ids.length);
        for (const [index, id] of ids.entries()) {
          assert.equal(rows.find(row => row.user_id === id)?.room_id, expectedRooms[index].id);
        }
      },
      desktopEnv: {
        SPACELESS_DESKTOP_STAGING: '1',
        ...(config.GOOGLE_OAUTH_CLIENT_ID ? { SPACELESS_DESKTOP_GOOGLE_CLIENT_ID: config.GOOGLE_OAUTH_CLIENT_ID } : {}),
        ...((process.env.SPACELESS_DESKTOP_STAGING_TOKEN || config.STAGING_GATE_TOKEN) ? {
          SPACELESS_DESKTOP_STAGING_TOKEN: process.env.SPACELESS_DESKTOP_STAGING_TOKEN || config.STAGING_GATE_TOKEN,
        } : {}),
      },
      cleanup,
    };
  } catch (error) {
    try {
      if (connected) await cleanup();
      else await db.end().catch(() => {});
    } catch (cleanupError) {
      await db.end().catch(() => {});
      throw new AggregateError([error, cleanupError], 'Native staging fixture creation and cleanup failed for ' + name);
    }
    throw error;
  }
}

export async function createNativeVoiceFixture() {
  return nativeVoiceFixture();
}

export async function recoverNativeVoiceFixture({ name, userIds }) {
  assert.match(name, /^nativevoiceqa_[0-9a-f]{16}$/);
  assert.equal(userIds.length, 2);
  for (const id of userIds) assert.match(id, /^[1-9][0-9]+$/);
  assert.notEqual(userIds[0], userIds[1]);
  return nativeVoiceFixture({ name, userIds });
}
