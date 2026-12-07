import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { preview } from 'vite';

const require = createRequire(import.meta.url);
const modules = resolve(process.env.SPACELESS_TEST_TOOLS || '.tools/qa/node_modules');
const { Client } = require(join(modules, 'pg'));
const { WebSocket } = require(join(modules, 'ws'));
const { chromium } = require(join(modules, 'playwright'));
const api = 'https://spaceless-staging-api.whgaming200.workers.dev/api/v1';
const config = parseEnv(readFileSync('.env.staging.local', 'utf8'));
const database = new URL(config.DATABASE_URL);
assert.equal(database.hostname, 'aws-0-ap-southeast-1.pooler.supabase.com');
const db = new Client({
  connectionString: database.href.replace(/\?.*$/, ''),
  ssl: { ca: readFileSync(resolve(process.env.SPACELESS_STAGING_CA || 'docs/qa/supabase-staging-20261119-190740/prod-ca-2021.crt')), rejectUnauthorized: true },
  connectionTimeoutMillis: 15000,
});
const mark = 'voiceqa_' + randomBytes(6).toString('hex');
const accounts = ['An', 'Bình'].map((name, i) => ({
  username: mark + '_' + i, password: randomBytes(24).toString('base64url'), full_name: 'QA ' + name,
  email: mark + '_' + i + '@example.invalid', date_of_birth: '2000-01-01', phone: '+84900000000',
}));
const output = resolve('docs/qa/voice-collaboration-staging');
const report = { checks: [], run: mark, mode: process.env.SPACELESS_STAGING_QA_DIST ? 'supplied build' : 'current build' };
let stage = 'configuration';
let browser;
let server;
let channel;
let textRoom;
let voiceRoom;
let alternateVoiceRoom;
let dbConnected = false;
const sockets = new Set();
const sessions = new Map();
const grantPermissions = [];

async function request(path, method = 'GET', body, token) {
  const response = await fetch(api + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body == null ? {} : { 'Content-Type': 'application/json' }) },
    body: body == null ? undefined : JSON.stringify(body),
  });
  const value = response.status === 204 ? null : await response.json();
  if (!response.ok) {
    throw Object.assign(new Error(method + ' ' + path.split('?')[0] + ' returned ' + response.status), {
      status: response.status, code: value?.error?.code || 'REQUEST_ERROR',
    });
  }
  return value;
}

function browserBridge() {
  const callbacks = new Map();
  let next = 0;
  const reframe = (id, index, message) => callbacks.get(id)?.({ index, message });
  window.deliverStagingVoiceFrame = reframe;
  window.isTauri = true;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__TAURI_INTERNALS__ = {
    transformCallback(callback) { const id = next++; callbacks.set(id, callback); return id; },
    unregisterCallback(id) { callbacks.delete(id); },
    async invoke(command, args) {
      if (command === 'plugin:event|listen') return 1;
      if (command === 'plugin:app|version') return '0.1.0';
      if (['plugin:event|unlisten', 'pending_channel_invite'].includes(command)) return null;
      const serialized = args?.events ? { ...args, events: args.events.toJSON() } : args;
      const outcome = await window.invokeStagingVoice(command, serialized);
      if (outcome.error) throw outcome.error;
      return outcome.value;
    },
  };
}

function installBridge(page, account) {
  let socket;
  let socketId;
  return page.exposeBinding('invokeStagingVoice', async (_, command, args) => {
    try {
      let value;
      if (command === 'app_connection_status') value = (await request('/status')).status;
      else if (command === 'auth_availability') value = { password: true, google: false, message: '' };
      else if (command === 'auth_password_login') {
        assert.equal(args.username, account.username);
        assert(args.password === account.password, 'Unexpected credentials input');
        account.session = await request('/auth/login', 'POST', { username: args.username, password: args.password });
        value = await request('/users/me', 'GET', null, account.session.access_token);
        assert.equal(value.user_id, account.id);
      } else if (command === 'workspace_expiry') value = account.session.expires_at;
      else if (command === 'workspace_request') {
        value = await request(args.path, args.method, args.body, account.session.access_token);
        const joined = args.method === 'POST' && args.path.match(/^\/rooms\/(\d+)\/voice\/join$/);
        if (joined) {
          const roomId = joined[1];
          assert([voiceRoom, alternateVoiceRoom].includes(roomId));
          sessions.set(account, { roomId, sessionId: value.voice_session_id });
          const claims = JSON.parse(Buffer.from(value.livekit_token.split('.')[1], 'base64url').toString('utf8'));
          assert.equal(claims.video.canPublishData, true, 'LiveKit token lacks data permission');
          assert.equal(claims.video.roomJoin, true);
          assert.equal(claims.video.roomAdmin, undefined);
          grantPermissions.push(claims.video.room);
        } else if (args.method === 'DELETE' && args.path.includes('/voice/leave?')) {
          sessions.delete(account);
        }
      } else if (command === 'workspace_socket_open') {
        const match = String(args.events).match(/^__CHANNEL__:(\d+)$/);
        assert(match, 'Invalid Tauri callback channel');
        const id = Number(match[1]);
        socket?.terminate();
        socketId = args.id;
        let index = 0;
        const ws = new WebSocket(api.replace('https:', 'wss:') + '/ws', {
          headers: { Authorization: 'Bearer ' + account.session.access_token }, handshakeTimeout: 15000,
        });
        socket = ws;
        sockets.add(ws);
        const frame = message => {
          if (socket === ws && !page.isClosed()) void page.evaluate(({ id, index, message }) => {
            window.deliverStagingVoiceFrame(id, index, message);
          }, { id, index: index++, message }).catch(() => {});
        };
        ws.on('open', () => frame({ kind: 'open' }));
        ws.on('message', raw => {
          const data = JSON.parse(raw.toString());
          frame(data.type === 'PRESENCE_UPDATE' ? { kind: 'presence', data: data.data } : { kind: 'event', data });
        });
        ws.on('error', () => {});
        ws.on('close', () => { sockets.delete(ws); frame({ kind: 'closed', reason: 'transport' }); });
        value = null;
      } else if (command === 'workspace_socket_close') {
        if (args.id === socketId) { const previous = socket; socket = undefined; previous?.terminate(); }
        value = null;
      } else throw new Error('Unexpected desktop command ' + command);
      return { value };
    } catch (error) {
      console.error(JSON.stringify({ stage, command, error: error.message, code: error.code }));
      return { error: { status: error.status ?? 0, code: error.code ?? 'IPC_ERROR', message: error.message } };
    }
  });
}

const button = (page, name) => page.getByRole('button', { name, exact: true });
const board = page => page.getByRole('complementary', { name: 'Bảng trắng phòng thoại', exact: true });
const chat = page => page.getByRole('complementary', { name: 'Trò chuyện phòng thoại', exact: true });
const notice = page => page.getByRole('complementary', { name: 'Lời mời bảng trắng', exact: true });

async function client(account) {
  const context = await browser.newContext({ userAgent: 'SpaceLess staging voice QA', viewport: { width: 1536, height: 940 } });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  await installBridge(page, account);
  await page.addInitScript(browserBridge);
  await page.addInitScript(() => {
    window.voiceCueNotes = [];
    const createOscillator = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function () {
      const oscillator = createOscillator.call(this);
      const start = oscillator.start.bind(oscillator);
      oscillator.start = when => {
        start(when);
        window.voiceCueNotes.push({ frequency: oscillator.frequency.value, state: this.state });
      };
      return oscillator;
    };
  });
  await page.addInitScript(() => {
    // Let Playwright drive the fallback file input instead of the native dialog.
    delete window.showOpenFilePicker;
  });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto(server.resolvedUrls.local[0]);
  await page.getByLabel('Tên đăng nhập', { exact: true }).fill(account.username);
  await page.getByLabel('Mật khẩu', { exact: true }).fill(account.password);
  await button(page, 'Đăng nhập SpaceLessApp').click();
  await button(page, 'Kênh: ' + mark).click();
  await button(page, 'Vào phòng thoại Studio').click();
  await button(page, 'Hiện trò chuyện').waitFor();
  assert.equal(await button(page, 'Tham gia phòng thoại').count(), 0);
  return page;
}

async function checkVoiceCues(page, count) {
  await page.waitForFunction(expected => window.voiceCueNotes.length >= expected, count * 2);
  const notes = await page.evaluate(() => window.voiceCueNotes);
  assert.deepEqual(notes.map(({ frequency, state }) => [Math.round(frequency), state]),
    Array.from({ length: count }, () => [[659, 'running'], [880, 'running']]).flat());
}

async function draw(page, offset, excalidraw) {
  const canvas = board(page).locator(excalidraw ? 'canvas.interactive' : '[data-voice-board]');
  if (excalidraw) await board(page).locator('label:has([data-testid="toolbar-freedraw"])').click();
  const box = await canvas.boundingBox();
  assert(box && box.width > 100 && box.height > 100);
  await page.mouse.move(box.x + box.width * (0.3 + offset), box.y + box.height * (0.38 + offset));
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * (0.46 + offset), box.y + box.height * (0.64 + offset), { steps: 10 });
  await page.mouse.up();
}

async function testImage(page, color, clipboard = false) {
  return page.evaluate(async ({ color, clipboard }) => {
    const canvas = document.createElement('canvas');
    canvas.width = 80;
    canvas.height = 50;
    const context = canvas.getContext('2d');
    context.fillStyle = color;
    context.fillRect(0, 0, canvas.width, canvas.height);
    if (!clipboard) return canvas.toDataURL('image/png').split(',')[1];
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  }, { color, clipboard });
}

async function waitForImage(page, color) {
  await page.waitForFunction(([red, green, blue]) => {
    return [...document.querySelectorAll('[data-excalidraw-board] canvas.static')].some(canvas => {
      if (!canvas.width || !canvas.height) return false;
      const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      let matches = 0;
      for (let index = 0; index < data.length; index += 16) {
        if (Math.abs(data[index] - red) < 5 && Math.abs(data[index + 1] - green) < 5 &&
            Math.abs(data[index + 2] - blue) < 5 && data[index + 3] > 250 && ++matches > 20) return true;
      }
      return false;
    });
  }, color, { timeout: 15000 });
}

async function cleanup() {
  for (const ws of sockets) ws.terminate();
  for (const [account, { roomId, sessionId }] of sessions) {
    await request('/rooms/' + roomId + '/voice/leave?voice_session_id=' + sessionId, 'DELETE', null, account.session?.access_token).catch(() => {});
  }
  await browser?.close();
  await server?.close();
  if (!dbConnected) return;
  const ids = (await db.query('SELECT id::text FROM users WHERE username = ANY($1::text[])', [accounts.map(account => account.username)])).rows.map(row => row.id);
  if (!ids.length) return;
  await db.query('BEGIN');
  try {
    if (channel) {
      const locked = await db.query('SELECT creator_id::text, name FROM channels WHERE id=$1 FOR UPDATE', [channel]);
      assert.deepEqual(locked.rows, [{ creator_id: accounts[0].id, name: mark }]);
    }
    const rooms = (await db.query('SELECT id::text FROM rooms WHERE channel_id=$1', [channel ?? null])).rows.map(row => row.id);
    const voice = (await db.query('SELECT id::text FROM voice_sessions WHERE room_id=ANY($1::bigint[])', [rooms])).rows.map(row => row.id);
    const streams = [...ids.map(id => 'user:' + id), ...rooms.map(id => 'room:' + id), ...voice.map(id => 'voice-session:' + id), ...(channel ? ['channel:' + channel] : [])];
    for (const table of ['outbox_events', 'stream_revisions']) await db.query('DELETE FROM ' + table + ' WHERE stream = ANY($1::text[])', [streams]);
    for (const table of ['media_jobs', 'voice_sessions', 'message_reads', 'message_send_receipts', 'messages', 'room_members']) {
      await db.query('DELETE FROM ' + table + ' WHERE room_id = ANY($1::bigint[])', [rooms]);
    }
    await db.query('DELETE FROM rooms WHERE id = ANY($1::bigint[])', [rooms]);
    if (channel) {
      await db.query('DELETE FROM channel_members WHERE channel_id=$1 AND user_id=ANY($2::bigint[])', [channel, ids]);
      await db.query('DELETE FROM channels WHERE id=$1 AND name=$2 AND creator_id=$3', [channel, mark, accounts[0].id]);
    }
    for (const table of ['revoked_tokens', 'auth_sessions', 'user_details']) await db.query('DELETE FROM ' + table + ' WHERE user_id = ANY($1::bigint[])', [ids]);
    const removed = await db.query('DELETE FROM users WHERE id=ANY($1::bigint[]) AND username=ANY($2::text[])', [ids, accounts.map(account => account.username)]);
    assert.equal(removed.rowCount, ids.length);
    await db.query('COMMIT');
    report.checks.push('Removed generated staging fixture accounts, channel, rooms and sessions');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

try {
  await mkdir(output, { recursive: true });
  await db.connect();
  dbConnected = true;
  assert.equal((await request('/status')).status, 'ready');
  stage = 'fixtures';
  for (const account of accounts) {
    assert.equal((await request('/auth/register', 'POST', account)).username, account.username);
    const login = await request('/auth/login', 'POST', { username: account.username, password: account.password });
    account.session = login;
    account.id = (await request('/users/me', 'GET', null, login.access_token)).user_id;
  }
  const owner = accounts[0].session.access_token;
  channel = (await request('/channels', 'POST', { channel_name: mark }, owner)).channel.channel_id;
  await db.query('INSERT INTO channel_members (channel_id,user_id,role_id) VALUES ($1,$2,3)', [channel, accounts[1].id]);
  textRoom = (await request('/channels/' + channel + '/rooms', 'POST', { room_name: 'Nội dung thử', type: 'TEXT', is_private: false }, owner)).room_id;
  voiceRoom = (await request('/channels/' + channel + '/rooms', 'POST', { room_name: 'Studio', type: 'VOICE', is_private: true, member_ids: [accounts[1].id] }, owner)).room_id;
  alternateVoiceRoom = (await request('/channels/' + channel + '/rooms', 'POST', { room_name: 'Sảnh', type: 'VOICE', is_private: true, member_ids: [accounts[1].id] }, owner)).room_id;

  stage = 'connect';
  server = await preview({ build: { outDir: resolve(process.env.SPACELESS_STAGING_QA_DIST || 'dist') }, preview: { host: '127.0.0.1', port: 0 } });
  browser = await chromium.launch({ executablePath: process.env.SPACELESS_QA_CHROMIUM_EXE });
  const an = await client(accounts[0]);
  await checkVoiceCues(an, 1);
  const binh = await client(accounts[1]);
  assert.equal(grantPermissions.length, 2);
  assert(grantPermissions[0] && grantPermissions[0] === grantPermissions[1]);
  await an.getByText('2 thành viên', { exact: true }).last().waitFor();
  await binh.getByText('2 thành viên', { exact: true }).last().waitFor();
  report.checks.push('Two actual staging accounts connected through LiveKit to the same private room with room-scoped data grants');
  await checkVoiceCues(an, 2);
  await checkVoiceCues(binh, 1);
  report.checks.push('One-click entry scheduled one native chime for the entrant and one for the account already in the room');

  stage = 'voice_chat';
  await Promise.all([an, binh].map(page => button(page, 'Hiện trò chuyện').click()));
  for (const [index, page] of [an, binh].entries()) {
    const other = index === 0 ? binh : an;
    const message = 'Tin nhắn phòng thoại ' + mark + ' ' + index;
    await page.getByRole('textbox', { name: 'Tin nhắn phòng thoại', exact: true }).fill(message);
    await button(page, 'Gửi tin nhắn phòng thoại').click();
    await chat(other).getByText(message, { exact: true }).waitFor();
    const history = await request('/rooms/' + textRoom + '/messages', 'GET', null, owner);
    assert(!JSON.stringify(history).includes(message));
  }
  report.checks.push('Voice chat sent both ways and stayed out of the text room history');
  await binh.screenshot({ path: join(output, 'voice-chat.png') });

  stage = 'board';
  await button(an, 'Mở bảng trắng').click();
  await board(an).waitFor();
  await notice(binh).getByText('QA An mời bạn vào bảng trắng', { exact: true }).waitFor();
  assert.equal(await board(binh).count(), 0);
  await button(binh, 'Tham gia bảng trắng').click();
  await board(binh).waitFor();
  await board(an).locator('[data-excalidraw-board], [data-voice-board]').first().waitFor();
  await board(binh).locator('[data-excalidraw-board], [data-voice-board]').first().waitFor();
  const excalidraw = (await an.locator('[data-excalidraw-board]').count()) > 0;
  report.editor = excalidraw ? 'Excalidraw' : 'native SVG';
  if (excalidraw) {
    const tool = an.getByRole('radio', { name: /Vẽ|Draw/ });
    if (await tool.count()) await tool.first().waitFor();
  } else await board(an).locator('[data-voice-board]').waitFor();
  stage = 'two_way_drawing';
  await Promise.all([draw(an, 0, excalidraw), draw(binh, 0.15, excalidraw)]);
  if (excalidraw) {
    for (const page of [an, binh]) await page.waitForFunction(() => Number(document.querySelector('[data-excalidraw-board]')?.getAttribute('data-scene-count')) === 2);
  } else {
    for (const page of [an, binh]) await page.waitForFunction(() => document.querySelectorAll('[data-board-stroke]').length === 2);
    const ink = page => board(page).locator('[data-board-stroke]').evaluateAll(nodes => nodes.map(node => node.getAttribute('d')).sort());
    assert.deepEqual(await ink(an), await ink(binh));
  }
  report.checks.push('Board invite required acceptance, then simultaneous ink from both participants synchronized');
  await an.screenshot({ path: join(output, 'board.png') });

  stage = 'image_picker';
  assert(excalidraw, 'Image verification requires Excalidraw');
  await an.bringToFront();
  const anCanvas = board(an).locator('canvas.interactive');
  const imageTool = board(an).locator('label:has([data-testid="toolbar-image"])');
  const [chooser] = await Promise.all([an.waitForEvent('filechooser'), imageTool.click()]);
  await chooser.setFiles({ name: 'inserted.png', mimeType: 'image/png', buffer: Buffer.from(await testImage(an, '#ed1c24'), 'base64') });
  await an.waitForFunction(() => document.querySelector('[data-excalidraw-board] canvas.interactive')?.style.cursor.startsWith('url('));
  assert.equal(await an.locator('[data-excalidraw-board]').getAttribute('data-scene-count'), '2', 'Image preview stays local until placed');
  const canvas = await anCanvas.boundingBox();
  assert(canvas);
  await an.mouse.click(canvas.x + canvas.width * 0.4, canvas.y + canvas.height * 0.48);
  const red = [237, 28, 36];
  const green = [27, 196, 102];
  await Promise.all([an, binh].map(page => waitForImage(page, red)));
  report.checks.push('File-picker PNG rendered on both staging accounts');

  stage = 'image_clipboard';
  await binh.bringToFront();
  await board(binh).locator('.excalidraw').focus();
  const binhCanvas = await board(binh).locator('canvas.interactive').boundingBox();
  assert(binhCanvas);
  await binh.mouse.move(binhCanvas.x + binhCanvas.width * 0.72, binhCanvas.y + binhCanvas.height * 0.48);
  await testImage(binh, '#1bc466', true);
  await binh.keyboard.press('Control+v');
  await Promise.all([an, binh].map(page => waitForImage(page, green)));
  report.checks.push('Clipboard PNG rendered on the sender and the other staging account');
  await binh.screenshot({ path: join(output, 'board-images.png') });

  stage = 'image_rejoin';
  await button(binh, 'Rời phòng thoại').click();
  await button(binh, 'Vào phòng thoại Studio').click();
  await button(binh, 'Tham gia bảng trắng').click();
  try {
    await Promise.all([waitForImage(binh, red), waitForImage(binh, green)]);
  } catch (error) {
    await binh.screenshot({ path: join(output, 'board-rejoin-failure.png') });
    const sceneCount = await binh.locator('[data-excalidraw-board]').getAttribute('data-scene-count');
    throw new Error(`Rejoined scene has ${sceneCount} elements. ${error.message}`);
  }
  assert.equal(grantPermissions.length, 3);
  assert.equal(grantPermissions[0], grantPermissions[2]);
  await checkVoiceCues(an, 3);
  await checkVoiceCues(binh, 2);
  report.checks.push('Both images rendered again after the second account left and rejoined');

  stage = 'voice_switch';
  const switchDialog = binh.getByRole('alertdialog', { name: 'Bạn chắc chứ?', exact: true });
  await button(binh, 'Vào phòng thoại Sảnh').click();
  await switchDialog.getByText('Sảnh', { exact: true }).waitFor();
  await switchDialog.screenshot({ path: join(output, 'voice-switch-confirmation.png') });
  await switchDialog.getByRole('button', { name: 'Hủy bỏ', exact: true }).click();
  await board(binh).waitFor();
  assert.equal(grantPermissions.length, 3);
  await button(binh, 'Vào phòng thoại Sảnh').click();
  await switchDialog.getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await button(binh, 'Hiện trò chuyện').waitFor();
  assert.equal(grantPermissions.length, 4);
  assert.notEqual(grantPermissions[0], grantPermissions[3]);
  await checkVoiceCues(binh, 3);
  await an.getByText('1 thành viên', { exact: true }).last().waitFor();
  await checkVoiceCues(an, 3);
  report.checks.push('Cancel kept the live call, confirm switched rooms, and the original room received no chime from that entry');
  await Promise.all([an, binh].map(page => button(page, 'Rời phòng thoại').click()));
} catch (error) {
  report.failure = { stage, error: error.message };
  console.error(JSON.stringify(report.failure));
  process.exitCode = 1;
} finally {
  try { await cleanup(); }
  catch (error) { report.cleanupFailure = error.code || error.name; console.error('Fixture cleanup failed: ' + report.cleanupFailure); process.exitCode = 1; }
  await db.end().catch(() => {});
  await writeFile(join(output, 'result.json'), JSON.stringify(report, null, 2));
}
process.stdout.write(JSON.stringify(report, null, 2) + '\n', () => process.exit(process.exitCode ?? 0));
