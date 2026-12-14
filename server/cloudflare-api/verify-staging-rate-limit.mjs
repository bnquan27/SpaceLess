// Staging scenario: one account may send at most 5 new messages in any 2-second window,
// counted across every room. Run from the repository root:
//   node server/cloudflare-api/verify-staging-rate-limit.mjs
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import {
  ApiStatusError, call, channelWithRooms, clientId, database, json, marker, openSocket,
  registerAccounts, cleanupRun, scenario, until,
} from './staging-qa.mjs';

const mark = marker('rlqa');
const run = scenario('message-rate-limit', mark);
const db = database();
const sockets = [];
let error;

async function send(account, room, id = clientId(), content = 'Tin kiểm thử giới hạn ' + id.slice(0, 6)) {
  const started = performance.now();
  try {
    const { data } = await call(`/rooms/${room}/messages`, { body: { client_id: id, content, upload_ids: [] }, token: account.token, status: 201 });
    return { status: 201, message: data, client_id: id, content, room, started };
  } catch (failure) {
    if (!(failure instanceof ApiStatusError) || failure.status !== 429) throw failure;
    return { status: 429, code: failure.code, client_id: id, content, room, started };
  }
}

async function burst(account, rooms, count) {
  // Parallel sends land inside one 2-second window; the server serializes them per account.
  for (let attempt = 1; attempt <= 3; attempt++) {
    const started = performance.now();
    const results = await Promise.all(Array.from({ length: count }, (_, n) => send(account, rooms[n % rooms.length])));
    const elapsed = performance.now() - started;
    if (elapsed < 1500) return { results, elapsed };
    // A slow network could let the window slide mid-burst; wait it out and repeat.
    await delay(2200);
  }
  throw Object.assign(new Error('Could not complete a burst within 1.5 s'), { code: 'SLOW_NETWORK' });
}

try {
  await db.connect();
  run.step('fixtures');
  const [sender, reader] = await registerAccounts(mark, 2);
  const { rooms } = await channelWithRooms(mark, [sender, reader], { first: 'TEXT', second: 'TEXT' });
  const roomIds = [rooms.first, rooms.second];
  const watcher = await openSocket(reader.token);
  sockets.push(watcher);

  run.step('burst_across_two_rooms');
  const { results, elapsed } = await burst(sender, roomIds, 7);
  const accepted = results.filter(result => result.status === 201);
  const limited = results.filter(result => result.status === 429);
  assert.equal(accepted.length, 5, 'Exactly five of seven parallel sends are accepted');
  assert.equal(limited.length, 2);
  assert(limited.every(result => result.code === 'MESSAGE_RATE_LIMITED'));
  assert(new Set(accepted.map(result => result.room)).size === 2, 'The burst used both rooms');
  run.check('six_or_more_sends_in_two_seconds_are_limited_across_rooms', { sends: 7, accepted: 5, limited: 2, burstMs: Math.round(elapsed) });

  run.step('limited_response_shape');
  const response = await fetch(`https://spaceless-staging-api.whgaming200.workers.dev/api/v1/rooms/${roomIds[0]}/messages`, {
    method: 'POST', headers: { Authorization: 'Bearer ' + sender.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: clientId(), content: 'Vẫn đang bị giới hạn', upload_ids: [] }), signal: AbortSignal.timeout(20000),
  });
  const body = await response.json();
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('retry-after'), '2');
  assert.equal(body.error.code, 'MESSAGE_RATE_LIMITED');
  assert.equal(typeof body.error.message, 'string');
  run.check('limited_response_has_retry_after_2_and_error_code', { retryAfter: '2' });

  run.step('retry_during_limit');
  const original = accepted[0];
  const replay = await json(`/rooms/${original.room}/messages`, { body: { client_id: original.client_id, content: original.content, upload_ids: [] }, token: sender.token, status: 200 });
  assert.deepEqual(replay.message_id, original.message.message_id);
  await call(`/rooms/${limited[0].room}/messages`, { body: { client_id: limited[0].client_id, content: limited[0].content, upload_ids: [] }, token: sender.token, status: 429, code: 'MESSAGE_RATE_LIMITED' });
  run.check('retry_of_accepted_client_id_returns_existing_message_while_limited');

  run.step('limit_is_per_account');
  const other = await send(reader, roomIds[0]);
  assert.equal(other.status, 201, 'Another account is not limited by the sender');
  run.check('other_account_can_send_while_sender_is_limited');

  run.step('rejected_messages_are_not_stored_or_broadcast');
  const stored = [];
  for (const room of roomIds) stored.push(...(await json(`/rooms/${room}/messages?limit=50`, { token: reader.token })).items);
  const fromSender = stored.filter(message => message.sender_id === sender.id).map(message => message.client_id).sort();
  assert.deepEqual(fromSender, accepted.map(result => result.client_id).sort());
  await until(() => accepted.every(result => watcher.events.some(event => event.type === 'MESSAGE_CREATE' && event.data?.message_id === result.message.message_id)), 20000);
  await delay(1000);
  const broadcast = watcher.events.filter(event => event.type === 'MESSAGE_CREATE' && event.data?.sender_id === sender.id);
  assert.equal(broadcast.length, 5);
  run.check('only_accepted_messages_are_stored_and_broadcast', { stored: fromSender.length, broadcast: broadcast.length });

  run.step('limit_lifts_after_retry_after');
  await delay(2300);
  const resent = await send(sender, limited[0].room, limited[0].client_id, limited[0].content);
  assert.equal(resent.status, 201, 'The rejected message succeeds after Retry-After');
  run.check('rejected_message_succeeds_after_waiting_retry_after');

  run.step('steady_sender_is_not_limited');
  await delay(2300);
  const steady = [];
  for (let n = 0; n < 8; n++) {
    steady.push(await send(sender, roomIds[n % 2]));
    await delay(550);
  }
  assert(steady.every(result => result.status === 201), 'Eight sends spaced over two seconds per five are all accepted');
  run.check('sender_below_five_per_two_seconds_is_never_limited', { sends: 8, spacingMs: 550 });
} catch (caught) {
  error = caught;
} finally {
  for (const { socket } of sockets) socket.terminate();
  await run.finish(error, () => cleanupRun(db, mark));
}
