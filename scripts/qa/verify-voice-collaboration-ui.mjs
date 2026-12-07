import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.SPACELESS_PLAYWRIGHT || '../../.tools/qa/node_modules/playwright');
const output = fileURLToPath(new URL('../../docs/qa/voice-collaboration', import.meta.url));

const sdkFixture = {
  name: 'voice-collaboration-browser-fixture',
  enforce: 'pre',
  resolveId(id, importer) {
    if (id === 'livekit-client' && importer?.replaceAll('\\', '/').endsWith('/src/lib/use-backend-voice.ts')) {
      return '\0voice-collaboration-browser-fixture';
    }
  },
  load(id) {
    if (id !== '\0voice-collaboration-browser-fixture') return;
    return [
      'export const RoomEvent = new Proxy({}, { get: (_, event) => event });',
      'export const ConnectionState = { Disconnected: "disconnected" };',
      'export const ParticipantEvent = { IsSpeakingChanged: "speaking" };',
      'export const Track = { Source: { Microphone: "microphone", Camera: "camera", ScreenShare: "screen" } };',
      'export class Room {',
      '  callbacks = new Map();',
      '  streams = new Map();',
      '  remoteParticipants = new Map();',
      '  localParticipant = {',
      '    permissions: { canPublishData: true },',
      '    isMicrophoneEnabled: false, isCameraEnabled: false,',
      '    getTrackPublication() {}, on() {}, off() {},',
      '    publishData: async (payload, options) => {',
      '      if (this.state !== "connected") throw new Error("Room is disconnected");',
      '      this.channel.postMessage({ sender: this.localParticipant.identity, payload, topic: options.topic });',
      '    },',
      '    sendText: async (text, options) => {',
      '      this.channel.postMessage({ sender: this.localParticipant.identity, text, target: options.destinationIdentities?.[0], topic: options.topic });',
      '    },',
      '  };',
      '  on(event, callback) {',
      '    this.callbacks.set(event, [...(this.callbacks.get(event) ?? []), callback]);',
      '  }',
      '  registerTextStreamHandler(topic, callback) { this.streams.set(topic, callback); }',
      '  async connect(_url, token) {',
      '    const { roomId, userId } = JSON.parse(token);',
      '    this.localParticipant.identity = "voice-session-" + userId;',
      '    this.channel = new BroadcastChannel("spaceless-fixture-" + roomId);',
      '    this.channel.onmessage = ({ data }) => {',
      '      if (data.text !== undefined && (data.target === undefined || data.target === this.localParticipant.identity)) {',
      '        void this.streams.get(data.topic)?.({ readAll: async () => data.text }, { identity: data.sender });',
      '      } else if (data.payload) {',
      '        for (const callback of this.callbacks.get("DataReceived") ?? []) {',
      '          callback(data.payload, { identity: data.sender }, undefined, data.topic);',
      '        }',
      '      }',
      '    };',
      '    this.state = "connected";',
      '  }',
      '  async disconnect() {',
      '    this.state = "disconnected";',
      '    this.channel?.close();',
      '    for (const callback of this.callbacks.get("Disconnected") ?? []) callback();',
      '  }',
      '}',
    ].join('\n');
  },
};
const server = await createServer({
  plugins: [sdkFixture],
  cacheDir: '../node_modules/.vite-voice-collaboration-ui-qa',
  optimizeDeps: { exclude: ['livekit-client'] },
  server: { host: '127.0.0.1', port: 0, strictPort: false },
});
await server.listen();
let browser;

function setupClient(userId) {
  const names = ['An', 'Bình', 'Chi', 'Dung'];
  const members = names.map((name, index) => ({
    user_id: String(index + 1), username: 'qa' + index, full_name: name, avatar_url: null, role: 'MEMBER',
  }));
  const profile = members.find(person => person.user_id === userId);
  const room = (id, room_name, type) => ({
    room_id: id, channel_id: '10', room_name, type, is_read_only: false, member_ids: null, unread_count: 0,
    last_message_sequence: '0', last_read_sequence: '0', last_message: null,
  });
  const data = {
    profile, channels: [{ channel_id: '10', channel_name: 'Nhóm kiểm tra', role: 'MEMBER', members }],
    rooms: [room('11', 'chung', 'TEXT'), room('13', 'Studio', 'VOICE'), room('14', 'Phòng bên', 'VOICE')],
    voice_states: members.map(person => ({
      room_id: person.user_id === '4' ? '14' : '13', user_id: person.user_id, state: 'CONNECTED',
      voice_session_id: 'session-' + person.user_id,
    })),
    friends: [], dms: [], friend_requests: [], invitations: [], revisions: {},
  };
  const callbacks = [];
  const joinGates = new Map();
  let voiceGrants = 0;
  window.voiceCollaborationRequests = [];
  window.holdVoiceGrant = roomId => {
    let resolveGrant;
    const ready = new Promise(resolve => { resolveGrant = resolve; });
    joinGates.set(roomId, { ready, resolveGrant });
  };
  window.releaseVoiceGrant = (roomId, reason) => {
    const gate = joinGates.get(roomId);
    joinGates.delete(roomId);
    gate.resolveGrant(reason);
  };
  window.isTauri = true;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__TAURI_INTERNALS__ = {
    transformCallback: callback => callbacks.push(callback) - 1,
    unregisterCallback: id => { delete callbacks[id]; },
    invoke(command, args) {
      if (command === 'app_connection_status') return 'ready';
      if (command === 'auth_availability') return { password: true, google: false, message: '' };
      if (command === 'auth_password_login') return profile;
      if (command === 'workspace_expiry') return new Date(Date.now() + 600_000).toISOString();
      if (command === 'workspace_socket_open') {
        callbacks[args.events.id]({ index: 0, message: { kind: 'open' } });
        return;
      }
      if (command === 'plugin:event|listen') return 1;
      if (['workspace_socket_close', 'plugin:event|unlisten', 'pending_channel_invite'].includes(command)) return null;
      if (command !== 'workspace_request') throw new Error('Unexpected command ' + command);
      const { path, method, body } = args;
      window.voiceCollaborationRequests.push({ path, method });
      if (path === '/bootstrap') return structuredClone(data);
      if (path === '/notifications') return { items: [], unread_count: 0, through: null };
      const joining = path.match(/^\/rooms\/(13|14)\/voice\/join$/);
      if (method === 'POST' && joining) {
        const roomId = joining[1];
        const grant = { voice_session_id: 'session-' + userId + '-' + ++voiceGrants, livekit_url: 'wss://unused.invalid', livekit_token: JSON.stringify({ userId, roomId }) };
        const gate = joinGates.get(roomId);
        return gate ? gate.ready.then(reason => {
          if (reason) throw { status: 403, code: 'FORBIDDEN', message: reason };
          return grant;
        }) : grant;
      }
      if (method === 'DELETE' && /\/voice\/leave\?/.test(path)) return null;
      if (path.endsWith('/read-state')) return body;
      if (path.startsWith('/rooms/11/messages') && method === 'GET') {
        return { items: [], revision: '0', next_cursor: null, has_more: false, last_message_sequence: '0', read_state: [] };
      }
      throw new Error('Unexpected workspace request ' + method + ' ' + path);
    },
  };
}

const button = (page, name) => page.getByRole('button', { name, exact: true });
const board = page => page.getByRole('region', { name: 'Bảng trắng dùng chung', exact: true });
const chat = page => page.getByRole('complementary', { name: 'Trò chuyện phòng thoại', exact: true });
const notice = page => page.getByRole('complementary', { name: 'Lời mời bảng trắng', exact: true });
const enterWorkspace = async (context, userId) => {
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => console.error('Browser ' + userId + ': ' + error.message));
  await page.addInitScript(setupClient, userId);
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port);
  await page.getByLabel('Tên đăng nhập', { exact: true }).fill('qa');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('local-fixture-password');
  await button(page, 'Đăng nhập SpaceLessApp').click();
  await button(page, 'Kênh: Nhóm kiểm tra').click();
  return page;
};
const connect = async (context, userId, roomName = 'Studio') => {
  const page = await enterWorkspace(context, userId);
  await button(page, 'Vào phòng thoại ' + roomName).click();
  await button(page, 'Hiện trò chuyện').waitFor();
  return page;
};

async function checkVoiceJoin(context) {
  const page = await enterWorkspace(context, '1');
  const studio = button(page, 'Vào phòng thoại Studio');
  const next = button(page, 'Vào phòng thoại Phòng bên');
  const confirmSwitch = page.getByRole('alertdialog', { name: 'Bạn chắc chứ?', exact: true });
  const stage = page.getByRole('region', { name: 'Phòng thoại', exact: true });
  const joins = () => page.evaluate(() => voiceCollaborationRequests.filter(({ method, path }) => method === 'POST' && path.endsWith('/voice/join')).map(({ path }) => path));
  const hold = room => page.evaluate(id => holdVoiceGrant(id), room);
  const release = (room, reason) => page.evaluate(([id, error]) => releaseVoiceGrant(id, error), [room, reason]);
  const requestsReached = count => page.waitForFunction(n => voiceCollaborationRequests.filter(({ method, path }) => method === 'POST' && path.endsWith('/voice/join')).length === n, count);
  const pending = name => stage.getByRole('heading', { name, exact: true }).waitFor().then(() => stage.getByRole('status').filter({ hasText: 'Đang kết nối…' }).waitFor());

  await hold('13');
  await studio.click();
  await pending('Studio');
  await requestsReached(1);
  await page.getByRole('list', { name: 'Người trong phòng Studio' }).getByText('An (Bạn)', { exact: true }).waitFor();
  assert.equal(await button(page, 'Tham gia phòng thoại').count(), 0);
  assert.equal(await button(page, 'Tắt mic').count(), 0);
  await studio.click();
  await next.click();
  await pending('Phòng bên');
  assert.deepEqual(await joins(), ['/rooms/13/voice/join']);
  await release('13');
  await button(page, 'Hiện trò chuyện').waitFor();
  assert.deepEqual(await joins(), ['/rooms/13/voice/join', '/rooms/14/voice/join']);
  assert.deepEqual(await page.evaluate(() => voiceCollaborationRequests.filter(({ method, path }) => method === 'DELETE' && path.includes('/voice/leave')).map(({ path }) => path)), ['/rooms/13/voice/leave?voice_session_id=session-1-1']);

  await studio.click();
  await confirmSwitch.getByText('Studio', { exact: true }).waitFor();
  await confirmSwitch.getByRole('checkbox', { name: 'Không hỏi lại' }).check();
  await confirmSwitch.getByRole('button', { name: 'Hủy bỏ', exact: true }).click();
  await stage.getByRole('heading', { name: 'Phòng bên', exact: true }).waitFor();
  assert.deepEqual(await joins(), ['/rooms/13/voice/join', '/rooms/14/voice/join']);
  assert.equal(await page.evaluate(() => voiceCollaborationRequests.filter(({ method }) => method === 'DELETE').length), 1);
  await studio.click();
  await confirmSwitch.waitFor();
  await page.keyboard.press('Escape');
  await confirmSwitch.waitFor({ state: 'hidden' });
  await stage.getByRole('heading', { name: 'Phòng bên', exact: true }).waitFor();

  await hold('13');
  await studio.click();
  await confirmSwitch.getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await pending('Studio');
  await requestsReached(3);
  await button(page, 'Hủy kết nối').click();
  await release('13');
  await page.waitForFunction(() => voiceCollaborationRequests.some(({ path }) => path === '/rooms/13/voice/leave?voice_session_id=session-1-3'));
  assert.equal(await button(page, 'Hiện trò chuyện').count(), 0);
  assert.equal(await page.getByRole('list', { name: 'Người trong phòng Studio' }).getByText('An (Bạn)', { exact: true }).count(), 0);

  await hold('13');
  await studio.click();
  await pending('Studio');
  await requestsReached(4);
  await release('13', 'Phòng thử nghiệm đã từ chối kết nối.');
  await page.getByRole('alert').filter({ hasText: 'Phòng thử nghiệm đã từ chối kết nối.' }).waitFor();
  assert.equal(await button(page, 'Hủy kết nối').count(), 0);
  await studio.click();
  await button(page, 'Hiện trò chuyện').waitFor();
  await next.click();
  await confirmSwitch.getByRole('checkbox', { name: 'Không hỏi lại' }).check();
  await confirmSwitch.getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await requestsReached(6);
  await button(page, 'Hiện trò chuyện').waitFor();
  await studio.click();
  await requestsReached(7);
  await button(page, 'Hiện trò chuyện').waitFor();
  assert.equal(await confirmSwitch.count(), 0);
  await button(page, 'Rời phòng thoại').click();
  await page.close();

  const reopened = await connect(context, '1');
  await button(reopened, 'Vào phòng thoại Phòng bên').click();
  await reopened.waitForFunction(() => voiceCollaborationRequests.some(({ path, method }) => method === 'POST' && path === '/rooms/14/voice/join'));
  await button(reopened, 'Rời phòng thoại').click();
  await reopened.close();
}

const pointer = async (page, x, y) => {
  const bounds = await board(page).locator('canvas.interactive').boundingBox();
  assert(bounds && bounds.width > 100 && bounds.height > 100);
  await page.mouse.move(bounds.x + bounds.width * x, bounds.y + bounds.height * y);
};
const draw = async (page, x, y) => {
  await board(page).locator('label:has([data-testid="toolbar-freedraw"])').click();
  await pointer(page, x, y);
  await page.mouse.down();
  await pointer(page, x + 0.12, y + 0.17);
  await pointer(page, x + 0.25, y + 0.13);
  await page.mouse.up();
};

try {
  await mkdir(output, { recursive: true });
  browser = await chromium.launch({ executablePath: process.env.SPACELESS_QA_CHROMIUM_EXE });
  const context = await browser.newContext({ userAgent: 'SpaceLess collaboration QA', viewport: { width: 1280, height: 820 } });
  await checkVoiceJoin(context);
  const [an, binh, dung] = await Promise.all([connect(context, '1'), connect(context, '2'), connect(context, '4', 'Phòng bên')]);
  const errors = [];
  for (const page of [an, binh, dung]) page.on('pageerror', error => errors.push(error.message));

  await Promise.all([an, binh, dung].map(page => button(page, 'Hiện trò chuyện').click()));
  const text = 'Tin nhắn chỉ trong phòng Studio';
  await an.getByRole('textbox', { name: 'Tin nhắn phòng thoại', exact: true }).fill(text);
  await button(an, 'Gửi tin nhắn phòng thoại').click();
  await chat(binh).getByText(text, { exact: true }).waitFor();
  assert.equal(await chat(dung).getByText(text, { exact: true }).count(), 0);
  await button(an, 'Mở bảng trắng').click();
  await board(an).waitFor();
  await notice(binh).getByText('An mời bạn vào bảng trắng', { exact: true }).waitFor();
  assert.equal(await board(binh).count(), 0);
  assert.equal(await notice(dung).count(), 0);
  await button(binh, 'Tham gia bảng trắng').click();
  await board(binh).waitFor();

  await Promise.all([draw(an, 0.17, 0.25), draw(binh, 0.46, 0.48)]);
  const seesBoth = page => page.waitForFunction(() => document.querySelector('[data-excalidraw-board]')?.getAttribute('data-scene-count') === '2');
  await Promise.all([seesBoth(an), seesBoth(binh)]);
  await pointer(an, 0.25, 0.25);
  await pointer(binh, 0.67, 0.54);
  await an.screenshot({ path: join(output, 'shared-board.png') });

  const chi = await connect(context, '3');
  chi.on('pageerror', error => errors.push(error.message));
  await notice(chi).waitFor();
  assert.equal(await board(chi).count(), 0);
  await button(chi, 'Tham gia bảng trắng').click();
  await board(chi).waitFor();
  await seesBoth(chi);
  await button(chi, 'Mở trò chuyện phòng thoại').click();
  await chat(chi).getByText(text, { exact: true }).waitFor();
  await chi.screenshot({ path: join(output, 'voice-chat.png') });
  await button(an, 'Vào phòng chat chung').click();
  assert.equal(await an.getByText(text, { exact: true }).count(), 0);
  assert.equal(await an.evaluate(() => window.voiceCollaborationRequests.filter(request => request.method === 'POST' && request.path.startsWith('/rooms/11/messages')).length), 0);
  assert.equal(await notice(dung).count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS: one-click voice join, latest pending room, switch confirmation and saved preference, cancellation, failure/retry, chat and whiteboard sharing, and room isolation');
} finally {
  await browser?.close();
  await server.close();
}
