import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.SPACELESS_PLAYWRIGHT || '../../.tools/qa/node_modules/playwright');
const voiceFixture = {
  name: 'chat-during-voice-fixture',
  enforce: 'pre',
  resolveId(id, importer) {
    if (id === 'livekit-client' && importer?.replaceAll('\\', '/').endsWith('/src/lib/use-backend-voice.ts')) {
      return '\0chat-during-voice-fixture';
    }
  },
  load(id) {
    if (id !== '\0chat-during-voice-fixture') return;
    return `
      export const RoomEvent = {};
      export const ConnectionState = { Disconnected: 'disconnected' };
      export const ParticipantEvent = { IsSpeakingChanged: "speaking" };
      export const Track = { Source: { Microphone: 'microphone', Camera: 'camera', ScreenShare: 'screen' } };
      export class Room {
        remoteParticipants = new Map();
        localParticipant = {
          identity: 'voice-local-call',
          isMicrophoneEnabled: false,
          isCameraEnabled: false,
          getTrackPublication: () => undefined,
          setMicrophoneEnabled: async enabled => { this.localParticipant.isMicrophoneEnabled = enabled; },
          on() {},
          off() {},
          publishData: async () => {},
        };
        on() {}
        registerTextStreamHandler() {}
        async connect() { this.state = 'connected'; window.outboxQa.voice.connections++; }
        async disconnect() { this.state = 'disconnected'; window.outboxQa.voice.disconnects++; }
        async startAudio() {}
      }
    `;
  },
};
const server = await createServer({
  plugins: [voiceFixture],
  cacheDir: '../node_modules/.vite-voice-outbox-qa',
  optimizeDeps: { exclude: ['livekit-client'] },
  server: { host: '127.0.0.1', port: 0, strictPort: false },
});
await server.listen();
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.SPACELESS_QA_CHROMIUM_EXE });
  const page = await browser.newPage({ userAgent: 'SpaceLess browser QA', viewport: { width: 1240, height: 800 } });
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const callbacks = [];
    const revisions = {};
    const rooms = {};
    const commits = new Map();
    let socket;
    let frame = 0;
    const actor = { user_id: '1', username: 'qa', full_name: 'QA SpaceLess', avatar_url: null };
    const friend = { user_id: '2', username: 'friend', full_name: 'Bạn thử nghiệm', avatar_url: null };
    const room = (id, name, type, channel) => ({ room_id: id, room_name: name, type, channel_id: channel, is_read_only: false,
      member_ids: type === 'DM' ? ['1', '2'] : null, last_message_sequence: '0', last_read_sequence: '0', unread_count: 0, last_message: null });
    const data = { profile: { ...actor, email: 'qa@example.test', address: null, phone: null, date_of_birth: null },
      channels: [{ channel_id: '10', channel_name: 'Testing', description: null, role: 'CREATOR', icon_url: null, members: [{ ...actor, role: 'CREATOR' }] }],
      rooms: [room('11', 'chung', 'TEXT', '10'), room('12', 'thiết kế', 'TEXT', '10'), room('13', 'Studio', 'VOICE', '10')],
      dms: [room('21', 'Tin nhắn', 'DM', null)], friends: [friend], friend_presence: { 2: { online: true, version: '1' } },
      friend_requests: [], invitations: [], voice_states: [], revisions };
    const push = message => callbacks[socket]({ index: frame++, message });
    const emit = message => {
      const stream = `room:${message.room_id}`;
      const revision = String(Number(revisions[stream] || 0) + 1);
      revisions[stream] = revision;
      push({ kind: 'event', data: { type: 'MESSAGE_CREATE', stream, revision, data: message } });
    };
    const requests = [];
    const uploads = [];
    const actions = [];
    const qa = window.outboxQa = {
      requests, uploads, actions,
      voice: { connections: 0, disconnects: 0, leaves: 0 },
      releaseFile: () => uploads.at(-1).resolve('file-1'),
      release: ({ content, drop, eventFirst, deferEvent }) => {
        const pending = requests.find(request => !request.done && request.body.content === content);
        if (!pending) throw new Error(`No pending POST for ${content}`);
        pending.done = true;
        const items = rooms[pending.roomId] ??= [];
        const key = `${pending.roomId}:${pending.body.client_id}`;
        let message = commits.get(key);
        if (!message) {
          const sequence = String(items.length + 1);
          message = { room_id: pending.roomId, room_sequence: sequence, message_id: `${pending.roomId}${sequence}`,
            sender_id: actor.user_id, client_id: pending.body.client_id, content, time_created: new Date().toISOString(), time_edited: null,
            my_reaction: null, reaction_counts: {}, attachments: pending.body.upload_ids.map(() => ({ attachment_id: 'attachment-1', file_name: 'layout.txt', file_size_bytes: 6 })) };
          commits.set(key, message);
          items.push(message);
        }
        if (eventFirst) emit(message);
        if (drop) pending.reject({ status: 0, code: 'IPC_ERROR', message: 'Mất phản hồi gửi tin.' });
        else pending.resolve(structuredClone(message));
        if (deferEvent) qa.emitLater = () => emit(message);
      },
    };
    window.isTauri = true;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    window.__TAURI_INTERNALS__ = {
      transformCallback: callback => callbacks.push(callback) - 1,
      unregisterCallback: id => { delete callbacks[id]; },
      invoke(command, args) {
        if (command === 'app_connection_status') return 'ready';
        if (command === 'auth_availability') return { password: true, google: false, message: '' };
        if (command === 'auth_password_login') return actor;
        if (command === 'auth_logout') return;
        if (command === 'workspace_expiry') return new Date(Date.now() + 600_000).toISOString();
        if (command === 'workspace_socket_open') { socket = args.events.id; frame = 0; push({ kind: 'open' }); return; }
        if (command === 'workspace_socket_close') return;
        if (command === 'plugin:event|listen') return 1;
        if (command === 'plugin:event|unlisten' || command === 'pending_channel_invite') return null;
        if (command === 'workspace_upload') return new Promise(resolve => uploads.push({ resolve, roomId: args.input.roomId, encoded: args.input.encoded }));
        if (command !== 'workspace_request') throw new Error(`Unknown command ${command}`);
        const { path, method, body } = args;
        if (path === '/bootstrap') return structuredClone(data);
        if (path === '/notifications') return { items: [], unread_count: 0, through: null };
        if (method === 'POST' && path === '/rooms/13/voice/join') {
          return { voice_session_id: 'local-call', livekit_url: 'wss://unused.invalid', livekit_token: 'local-fixture' };
        }
        if (method === 'DELETE' && path === '/rooms/13/voice/leave?voice_session_id=local-call') {
          qa.voice.leaves++;
          return null;
        }
        if (method === 'PUT' && /\/reactions\/me$/.test(path)) { actions.push({ path, method, body }); return; }
        if (method === 'DELETE' && /\/messages\/\d+$/.test(path)) {
          actions.push({ path, method });
          if (qa.deleteFailures > 0) {
            qa.deleteFailures--;
            return Promise.reject({ status: 403, code: 'FORBIDDEN', message: 'Xóa tin nhắn thất bại trong bài kiểm tra.' });
          }
          return;
        }
        const [, roomId, action] = path.match(/^\/rooms\/(\d+)\/([^?]+)/) ?? [];
        if (action === 'read-state') return body;
        if (action === 'messages' && method === 'POST') return new Promise((resolve, reject) => requests.push({ roomId, body, resolve, reject, done: false }));
        if (action === 'messages') {
          const items = rooms[roomId] ?? [];
          return { items: structuredClone(items), revision: revisions[`room:${roomId}`] || '0', next_cursor: null, has_more: false, last_message_sequence: String(items.length), read_state: [] };
        }
        throw new Error(`Unknown API request ${method} ${path}`);
      },
    };
  });
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
  const field = name => page.getByLabel(name, { exact: true });
  const button = name => page.getByRole('button', { name, exact: true });
  await field('Tên đăng nhập').fill('qa');
  await field('Mật khẩu').fill('only-a-local-fixture');
  await button('Đăng nhập SpaceLessApp').click();
  const dock = page.getByRole('navigation', { name: 'Điều hướng kênh và tin nhắn' });
  const openChat = async () => {
    await dock.getByRole('button', { name: /Testing/ }).click();
    await button('Mở phòng chung').click();
    await field('Nhắn tin tới #chung').waitFor();
  };
  const send = async (input, value) => {
    await input.fill(value);
    await input.press('Enter');
  };
  const post = content => page.waitForFunction(text => outboxQa.requests.some(request => request.body.content === text && !request.done), content);
  const release = (content, options = {}) => page.evaluate(args => outboxQa.release(args), { content, ...options });
  const history = page.getByRole('region', { name: 'Lịch sử tin nhắn' });
  const row = content => history.locator('[data-message-frame]').filter({ hasText: content });

  await openChat();
  const channel = field('Nhắn tin tới #chung');
  await channel.fill('Bản nháp giữ nguyên khi mở thoại');
  const channelNav = page.getByRole('navigation', { name: 'Điều hướng trong kênh', exact: true });
  const studio = channelNav.getByRole('button', { name: 'Vào phòng thoại Studio', exact: true });
  await studio.click();
  await button('Tắt mic').click();
  await button('Tắt âm thanh tai nghe').click();
  assert.equal(await channel.isVisible(), false);
  await channelNav.getByRole('button', { name: 'Vào phòng chat chung', exact: true }).click();
  assert.equal(await channel.inputValue(), 'Bản nháp giữ nguyên khi mở thoại');
  assert.equal(await page.getByRole('region', { name: 'Phòng đàm thoại', exact: true }).count(), 0);
  assert(await studio.getAttribute('aria-describedby'));
  await channelNav.getByRole('list', { name: 'Người trong phòng Studio', exact: true }).getByText('QA SpaceLess (Bạn)', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => outboxQa.voice), { connections: 1, disconnects: 0, leaves: 0 });
  await channelNav.getByRole('button', { name: 'Vào phòng chat thiết kế', exact: true }).click();
  await field('Nhắn tin tới #thiết kế').waitFor();
  await channelNav.getByRole('button', { name: 'Vào phòng chat chung', exact: true }).click();
  await field('Đính kèm tệp').setInputFiles({ name: 'layout.txt', mimeType: 'text/plain', buffer: Buffer.from('upload') });
  await send(channel, 'Tin có tệp');
  await row('Tin có tệp').getByText('layout.txt', { exact: true }).waitFor();
  await row('Tin có tệp').getByText('Đang tải tệp lên', { exact: true }).waitFor();
  await send(channel, 'Tin kế tiếp');
  await row('Tin kế tiếp').getByText('Đang chờ gửi', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => outboxQa.requests.length), 0);

  assert.deepEqual(await page.evaluate(() => outboxQa.voice), { connections: 1, disconnects: 0, leaves: 0 });
  await studio.click();
  assert.equal(await button('Tắt mic').getAttribute('aria-pressed'), 'false');
  assert.equal(await button('Tắt âm thanh tai nghe').getAttribute('aria-pressed'), 'true');
  await button('Rời phòng thoại').click();
  await page.waitForFunction(() => outboxQa.voice.leaves === 1);
  assert.deepEqual(await page.evaluate(() => outboxQa.voice), { connections: 1, disconnects: 1, leaves: 1 });

  await dock.getByRole('button', { name: 'Tin nhắn trực tiếp', exact: true }).click();
  await page.getByRole('button', { name: /Bạn thử nghiệm/ }).first().click();
  const dm = field('Nhắn tin riêng cho Bạn thử nghiệm');
  await send(dm, 'Tin nhắn riêng');
  await row('Tin nhắn riêng').getByText('Đang gửi', { exact: true }).waitFor();
  await post('Tin nhắn riêng');
  await release('Tin nhắn riêng', { eventFirst: true });
  await row('Tin nhắn riêng').getByText('✓ Đã gửi', { exact: true }).waitFor();
  assert.equal(await row('Tin nhắn riêng').count(), 1);

  await page.evaluate(() => outboxQa.releaseFile());
  await post('Tin có tệp');
  assert.deepEqual(await page.evaluate(() => outboxQa.uploads.map(({ roomId, encoded }) => ({ roomId, encoded }))), [{ roomId: '11', encoded: 'dXBsb2Fk' }]);
  await release('Tin có tệp', { drop: true });
  await post('Tin kế tiếp');
  await openChat();
  await row('Tin có tệp').getByRole('button', { name: /layout.txt/ }).waitFor();
  assert.equal(await row('Tin có tệp').count(), 1);
  await release('Tin kế tiếp', { deferEvent: true });
  await row('Tin kế tiếp').getByText('✓ Đã gửi', { exact: true }).waitFor();
  await row('Tin kế tiếp').hover();
  await row('Tin kế tiếp').getByRole('button', { name: 'Biểu cảm 👍' }).click();
  await page.waitForFunction(() => outboxQa.actions.some(action => action.body?.reaction_type === '👍'));
  await page.evaluate(() => outboxQa.emitLater());
  assert.equal(await row('Tin kế tiếp').count(), 1);

  await send(channel, 'Thử lại cùng mã');
  await post('Thử lại cùng mã');
  await release('Thử lại cùng mã', { drop: true });
  await row('Thử lại cùng mã').getByRole('alert').waitFor();
  await row('Thử lại cùng mã').getByRole('button', { name: 'Thử gửi lại' }).click();
  await post('Thử lại cùng mã');
  const keys = await page.evaluate(() => outboxQa.requests.filter(request => request.body.content === 'Thử lại cùng mã').map(request => request.body.client_id));
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
  await release('Thử lại cùng mã');
  await row('Thử lại cùng mã').getByText('✓ Đã gửi', { exact: true }).waitFor();
  assert.deepEqual(await history.locator('[data-message-frame] .workspace-message-text').allTextContents(), ['Tin có tệp', 'Tin kế tiếp', 'Thử lại cùng mã']);
  await row('Thử lại cùng mã').hover();
  await row('Thử lại cùng mã').getByRole('button', { name: 'Thao tác tin nhắn' }).click();
  await page.getByRole('menuitem', { name: 'Xóa tin nhắn' }).click();
  await page.evaluate(() => { outboxQa.deleteFailures = 2; });
  await page.getByRole('alertdialog', { name: 'Xóa tin nhắn?' }).getByRole('button', { name: 'Xóa tin nhắn', exact: true }).click();
  const deleteError = page.getByRole('alert').filter({ hasText: 'Xóa tin nhắn thất bại trong bài kiểm tra.' });
  for (const count of [2, 3]) {
    await deleteError.waitFor();
    assert(await row('Thử lại cùng mã').isVisible());
    await deleteError.getByRole('button', { name: 'Thử lại', exact: true }).click();
    await page.waitForFunction(expected => outboxQa.actions.filter(action => action.method === 'DELETE').length === expected, count);
  }
  await row('Thử lại cùng mã').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => new Set(outboxQa.actions.filter(action => action.method === 'DELETE').map(action => action.path)).size), 1);
  await page.evaluate(() => {
    FileReader.prototype.readAsDataURL = function () { outboxQa.readStarted = true; };
    FileReader.prototype.abort = function () { outboxQa.readAborted = true; this.dispatchEvent(new ProgressEvent('loadend')); };
  });
  await field('Đính kèm tệp').setInputFiles({ name: 'sign-out.txt', mimeType: 'text/plain', buffer: Buffer.from('private file') });
  await send(channel, 'Tệp chưa đọc xong');
  await page.waitForFunction(() => outboxQa.readStarted);
  await dock.getByRole('button', { name: /^Cài đặt người dùng/ }).click();
  await button('Đăng xuất').click();
  await page.waitForFunction(() => outboxQa.readAborted);
  assert.equal(await page.evaluate(() => outboxQa.uploads.length), 1);
  assert.deepEqual(errors, []);
  console.log('PASS · optimistic channel and DM sends, file upload, per-room order, chat during an active call, acknowledgement races, and idempotent retry');
} finally {
  await browser?.close();
  await server.close();
}
