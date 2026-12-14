// Staging scenario: a client that loses its WebSocket catches up after reconnecting.
// The reader goes offline while the sender sends, edits and deletes messages; on reconnect
// the reader subscribes first, reads the bootstrap snapshot, then pages through history
// with after_sequence/through_sequence exactly as docs/rust-server-api.md describes.
//   node server/cloudflare-api/verify-staging-resync.mjs
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import {
  channelWithRooms, clientId, database, json, marker, openSocket, registerAccounts, cleanupRun, scenario, until,
} from './staging-qa.mjs';

const mark = marker('rsqa');
const run = scenario('reconnect-resync', mark);
const db = database();
const sockets = [];
let error;

const created = (connection, message) => connection.events.find(event =>
  event.type === 'MESSAGE_CREATE' && event.data?.message_id === message.message_id);

try {
  await db.connect();
  run.step('fixtures');
  const [sender, reader] = await registerAccounts(mark, 2);
  const { rooms: { chat: room } } = await channelWithRooms(mark, [sender, reader], { chat: 'TEXT' });
  const stream = 'room:' + room;
  const send = (content, account = sender) =>
    json(`/rooms/${room}/messages`, { body: { client_id: clientId(), content, upload_ids: [] }, token: account.token, status: 201 });

  run.step('online_delivery');
  const first = await openSocket(reader.token);
  sockets.push(first);
  const m1 = await send('Tin 1 trước khi mất mạng');
  const seen = await until(() => created(first, m1));
  assert.equal(seen.stream, stream);
  const lastSeenSequence = m1.room_sequence;
  const lastSeenRevision = BigInt(seen.revision);
  run.check('reader_receives_message_while_online', { room_sequence: m1.room_sequence });

  run.step('connection_lost');
  first.socket.terminate();
  await first.closed;
  const m2 = await send('Tin 2 khi người đọc mất mạng');
  const m3 = await send('Tin 3 sẽ bị xóa');
  const m4 = await send('Tin 4 khi người đọc mất mạng');
  await json(`/rooms/${room}/messages/${m1.message_id}`, { method: 'PATCH', body: { content: 'Tin 1 đã sửa khi mất mạng' }, token: sender.token });
  await json(`/rooms/${room}/messages/${m3.message_id}`, { method: 'DELETE', token: sender.token, status: 204 });
  assert.deepEqual([m2, m3, m4].map(message => message.room_sequence), ['2', '3', '4']);
  assert(!first.events.some(event => [m2, m3, m4].some(message => event.data?.message_id === message.message_id)));
  run.check('changes_made_while_reader_is_offline', { sent: 3, edited: 1, deleted: 1 });

  run.step('reconnect_subscribe_then_snapshot');
  const second = await openSocket(reader.token);
  sockets.push(second);
  const snapshot = await json('/bootstrap', { token: reader.token });
  const listed = snapshot.rooms.find(candidate => candidate.room_id === room);
  assert(listed, 'Bootstrap lists the room');
  assert.equal(listed.last_message_sequence, '4');
  const snapshotRevision = BigInt(snapshot.revisions[stream]);
  assert(snapshotRevision > lastSeenRevision, 'Snapshot revision advanced past the last event seen online');
  run.check('bootstrap_after_reconnect_reports_new_sequence_and_revision', {
    last_message_sequence: listed.last_message_sequence, revision_advanced_by: String(snapshotRevision - lastSeenRevision),
  });

  run.step('paged_catch_up');
  const through = listed.last_message_sequence;
  const pages = [];
  let cursor = lastSeenSequence;
  for (let page = 0; page < 5; page++) {
    const result = await json(`/rooms/${room}/messages?after_sequence=${cursor}&through_sequence=${through}&limit=1`, { token: reader.token });
    pages.push(result);
    assert.equal(result.through_sequence, through, 'Every page keeps the snapshot boundary');
    cursor = result.next_cursor;
    if (!result.has_more) break;
  }
  const caughtUp = pages.flatMap(result => result.items);
  assert.deepEqual(caughtUp.map(message => message.message_id), [m2.message_id, m4.message_id]);
  assert.equal(cursor, through, 'The cursor advances across the deleted sequence to the boundary');
  assert.equal(pages.at(-1).has_more, false);
  run.check('catch_up_pages_return_missed_messages_once_and_skip_deleted', { pages: pages.length, items: caughtUp.length, next_cursor: cursor });

  run.step('full_catch_up_includes_edit');
  const full = await json(`/rooms/${room}/messages?after_sequence=0&through_sequence=${through}`, { token: reader.token });
  assert.deepEqual(full.items.map(message => message.room_sequence), ['1', '2', '4']);
  assert.equal(full.items[0].content, 'Tin 1 đã sửa khi mất mạng');
  assert.equal(full.has_more, false);
  run.check('history_after_reconnect_has_offline_edit_and_no_deleted_message');

  run.step('live_after_reconnect');
  const m5 = await send('Tin 5 sau khi kết nối lại');
  const live = await until(() => created(second, m5));
  assert.equal(m5.room_sequence, '5');
  assert(BigInt(live.revision) > snapshotRevision, 'New events are newer than the snapshot');
  await delay(1000);
  const stale = second.events.filter(event => event.stream === stream && BigInt(event.revision) <= snapshotRevision);
  const ids = second.events.map(event => event.event_id).filter(Boolean);
  assert.equal(new Set(ids).size, ids.length, 'No event is delivered twice');
  run.check('new_socket_receives_live_events_after_snapshot', { live_revision: live.revision, stale_events_already_in_snapshot: stale.length });

  run.step('read_state_converges');
  await json(`/rooms/${room}/read-state`, { method: 'PUT', body: { last_read_sequence: m5.room_sequence }, token: reader.token });
  const after = await json('/bootstrap', { token: reader.token });
  const readRoom = after.rooms.find(candidate => candidate.room_id === room);
  assert.equal(readRoom.last_read_sequence, '5');
  assert.equal(readRoom.unread_count, 0);
  run.check('read_state_after_catch_up_clears_unread');
} catch (caught) {
  error = caught;
} finally {
  for (const { socket } of sockets) socket.terminate();
  await run.finish(error, () => cleanupRun(db, mark));
}
