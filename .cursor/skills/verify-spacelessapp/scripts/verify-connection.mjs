import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const executable = resolve(process.argv[2] ?? join(root, 'src-tauri/target/release/spaceless-app.exe'));
const fixturePort = 55441;
const binary = await readFile(executable);
const localDown = process.argv[3] === '--local-down';
if (localDown) {
  assert(binary.includes('http://127.0.0.1:55440/api/v1'));
  assert(!binary.includes(`http://127.0.0.1:${fixturePort}/api/v1`));
} else {
  assert(binary.includes(`http://127.0.0.1:${fixturePort}/api/v1`), 'Supply a QA-only executable built for port 55441');
  assert(!binary.includes('http://127.0.0.1:55440/api/v1'), 'Do not run fixture tests against the user API');
}
const { chromium } = createRequire(import.meta.url)(process.env.SPACELESS_PLAYWRIGHT || 'playwright');
const profile = { user_id: '1', username: 'fixture', full_name: 'Connection QA', avatar_url: null };
const room = { room_id: '3', channel_id: '2', room_name: 'fixture-chat', type: 'TEXT', is_read_only: false, last_message_sequence: '0', last_read_sequence: '0', unread_count: 0 };
const peer = { user_id: '6', username: 'fixture-peer', full_name: 'Bạn QA', avatar_url: null };
const dm = { room_id: '7', channel_id: null, room_name: 'Tin nhắn riêng', type: 'DM', member_ids: ['1', '6'], is_read_only: false, last_read_sequence: '0', last_message_sequence: '2', unread_count: 1 };
const dmMessage = (id, sequence, content) => ({ message_id: id, room_id: dm.room_id, sender_id: peer.user_id, client_id: id, room_sequence: sequence, content, time_created: new Date().toISOString(), attachments: [], reaction_counts: {}, my_reaction: null });
let dmLast = dmMessage('9', '2', 'Tin đã có trước khi đăng nhập');
const dmOlder = dmMessage('8', '1', 'Tin cũ không được ghi đè tin mới');
let dmRevision = '2';
let dmReads = 0;
let releaseDmPreview;
let servedStale = false;
let mode = 'slow';
let historyMode = 'empty';
let writes = 0;
const sockets = new Set();
const tcp = new Set();
const api = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const path = url.pathname;
  const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const error = (status, code) => json(status, { error: { code, message: code } });
  if (mode === 'down') return req.socket.destroy();
  if (mode === 'maintenance') return error(503, 'MAINTENANCE');
  if (mode === 'unavailable') return error(503, 'SERVICE_UNAVAILABLE');
  if (path === '/api/v1/status') {
    if (mode === 'slow') await sleep(3300);
    if (mode === 'legacy') return error(404, 'NOT_FOUND');
    return json(200, { status: 'ready' });
  }
  if (path === '/api/v1/auth/login') return json(200, { access_token: 'fixture-only', expires_at: new Date(Date.now() + 3600000).toISOString() });
  if (path === '/api/v1/users/me') return req.headers.authorization ? json(200, profile) : error(401, 'UNAUTHORIZED');
  if (path === '/api/v1/bootstrap') return json(200, { profile, rooms: [room], channels: [{ channel_id: '2', channel_name: 'Connection QA', role: 'CREATOR', members: [] }], dms: [dm], friends: [peer], friend_requests: [], invitations: [], voice_states: [], revisions: { 'room:7': dmRevision } });
  if (path === '/api/v1/rooms/7/read-state') { dmReads++; res.writeHead(204); return res.end(); }
  if (path === '/api/v1/rooms/7/messages' && req.method === 'GET') {
    if (url.searchParams.get('limit') !== '1') return error(400, 'EXPECTED_SINGLE_MESSAGE');
    const body = { items: [dmLast], revision: dmRevision, last_message_sequence: dm.last_message_sequence, has_more: true, next_cursor: dmLast.room_sequence };
    if (dmRevision === '3') {
      await new Promise(done => { releaseDmPreview = done; });
      servedStale = true;
    }
    return json(200, body);
  }
  if (path === '/api/v1/rooms/3/messages' && req.method === 'GET') {
    if (historyMode === 'slow') await sleep(2500);
    if (historyMode === 'error') return error(500, 'FIXTURE_HISTORY_ERROR');
    const items = historyMode === 'empty' ? [] : [{ message_id: '5', room_id: '3', sender_id: '1', client_id: 'fixture-only', room_sequence: '1', content: 'Tin nhắn được đồng bộ sau khi nối lại', time_created: new Date().toISOString(), attachments: [], reaction_counts: {}, my_reaction: null }];
    return json(200, { items, revision: '0', last_message_sequence: items.length ? '1' : '0', has_more: false, next_cursor: null });
  }
  if (path === '/api/v1/rooms/3/read-state' && req.method === 'PUT') return json(200, { last_read_sequence: '1' });
  if (path === '/api/v1/rooms/3/messages') writes++;
  res.writeHead(204); res.end();
});
api.on('connection', socket => { tcp.add(socket); socket.on('error', () => socket.destroy()); socket.on('close', () => tcp.delete(socket)); });
api.on('upgrade', (req, socket) => {
  if (mode === 'down' || mode === 'maintenance' || mode === 'unavailable') return socket.destroy();
  const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  sockets.add(socket); socket.on('close', () => sockets.delete(socket));
  // Fixture only: acknowledge the native client's fixed-length heartbeat frames.
  let buffer = Buffer.alloc(0);
  socket.on('data', data => {
    buffer = Buffer.concat([buffer, data]);
    while (buffer.length >= 6) {
      const size = buffer[1] & 127;
      if (size >= 126) return socket.destroy();
      if (buffer.length < 6 + size) return;
      if ((buffer[0] & 15) === 9) {
        const payload = buffer.subarray(6, 6 + size).map((byte, i) => byte ^ buffer[2 + i % 4]);
        socket.write(Buffer.concat([Buffer.from([0x8a, size]), payload]));
      }
      buffer = buffer.subarray(6 + size);
    }
  });
});
const listen = (server, port) => new Promise((done, fail) => {
  server.once('error', fail).listen(port, '127.0.0.1', () => done(server.address().port));
});
const dmEvent = (type, data) => {
  const payload = Buffer.from(JSON.stringify({ type, stream: 'room:7', revision: dmRevision, data }));
  const frame = Buffer.from([0x81, 126, payload.length >> 8, payload.length & 255]);
  for (const socket of sockets) socket.write(Buffer.concat([frame, payload]));
};
if (!localDown) await listen(api, fixturePort);
const reserve = createServer();
const port = await listen(reserve, 0);
await new Promise(done => reserve.close(done));
const evidence = join(root, 'docs/qa', `desktop-connection-${new Date().toISOString().replaceAll(':', '-')}`);
const scratch = await mkdtemp(join(tmpdir(), 'spaceless-connection-'));
await mkdir(evidence, { recursive: true });
const result = { buildSha256: createHash('sha256').update(binary).digest('hex'), steps: [], errors: [] };
const env = { ...process.env, WEBVIEW2_USER_DATA_FOLDER: scratch, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1` };
delete env.SPACELESS_DESKTOP_STAGING;
delete env.SPACELESS_DESKTOP_STAGING_TOKEN;
const child = spawn(executable, [], { cwd: root, env });
const closed = new Promise((done, fail) => { child.once('close', done); child.once('error', fail); });
let browser;
try {
  const origin = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    if ((await fetch(`${origin}/json/version`, { signal: AbortSignal.timeout(250) }).catch(() => null))?.ok) break;
    await sleep(100);
  }
  browser = await chromium.connectOverCDP(origin, { timeout: 5000 });
  const [context] = browser.contexts();
  const page = context.pages()[0] ?? await context.waitForEvent('page');
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => result.errors.push(error.message));
  const heading = name => page.getByRole('heading', { name, exact: true });
  const button = name => page.getByRole('button', { name, exact: true });
  const capture = async name => { await page.screenshot({ path: join(evidence, `${name}.png`), animations: 'disabled' }); result.steps.push(name); };
  if (localDown) {
    await heading('Không thể kết nối tới máy chủ').waitFor();
    assert.equal(await page.locator('input[name=username]').count(), 0);
    await capture('local-api-unreachable');
    await button('Thoát ứng dụng').click();
    assert.equal(await Promise.race([closed, sleep(7000).then(() => 'timeout')]), 0);
    assert.deepEqual(result.errors, []);
  } else {
  await heading('Đang kết nối tới máy chủ…').waitFor();
  assert.equal(await page.locator('input[name=username]').count(), 0);
  await capture('01-startup-loading');
  await heading('Kết nối lại nhé.').waitFor();
  const reopen = async (status, message, name) => {
    mode = status;
    await page.reload();
    await heading(message).waitFor();
    assert.equal(await page.locator('input[name=username]').count(), 0);
    await capture(name);
  };
  await reopen('down', 'Không thể kết nối tới máy chủ', '02-startup-unreachable');
  await reopen('unavailable', 'Máy chủ đang gặp sự cố', '03-startup-server-error');
  await reopen('maintenance', 'Máy chủ đang bảo trì', '04-startup-maintenance');
  mode = 'legacy';
  await button('Thử lại').click();
  await heading('Kết nối lại nhé.').waitFor();
  mode = 'ready';
  await page.locator('input[name=username]').fill('fixture');
  await page.locator('input[name=password]').fill('fixture-only-password');
  await button('Đăng nhập').click();
  await heading('Sảnh chờ').waitFor();
  const dmCard = page.getByRole('complementary', { name: 'TIN NHẮN GẦN ĐÂY' }).getByRole('button', { name: /Bạn QA/ });
  const dmPreview = dmCard.locator('[data-dm-preview]');
  await dmPreview.filter({ hasText: 'Tin đã có trước khi đăng nhập' }).waitFor();
  await dmCard.getByText('Có tin mới', { exact: true }).waitFor();
  await capture('legacy-dm-unread-preview');
  dmRevision = '3'; dmLast = dmOlder;
  dmEvent('MESSAGE_DELETE', { room_id: dm.room_id, message_id: '9', room_sequence: '2' });
  for (let i = 0; i < 60 && !releaseDmPreview; i++) await sleep(100);
  assert(releaseDmPreview, 'Deleting the latest DM must request its legacy replacement');
  dmRevision = '4'; dm.last_message_sequence = '3';
  dmLast = dmMessage('10', '3', 'Tin mới tới khi preview cũ đang tải');
  dmEvent('MESSAGE_CREATE', dmLast);
  await dmPreview.filter({ hasText: dmLast.content }).waitFor();
  releaseDmPreview();
  await sleep(500);
  assert(servedStale);
  assert.match(await dmPreview.textContent(), /Tin mới tới khi preview cũ đang tải/);
  assert.equal(dmReads, 0, 'A Lobby preview must not send a read mark');
  result.steps.push('Legacy bootstrap preview loads one message without marking it read, and a stale deletion fallback cannot replace a live DM.');
  await page.getByRole('button', { name: 'Kênh: Connection QA' }).click();
  await button('Mở phòng fixture-chat').click();
  await page.getByText('Chưa có tin nhắn.', { exact: true }).waitFor();
  await capture('05-confirmed-empty');
  const draft = page.getByPlaceholder(/Nhắn tin tới #/);
  await draft.fill('Bản nháp QA được giữ lại');
  mode = 'down';
  await page.evaluate(() => { Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false }); window.dispatchEvent(new Event('offline')); });
  for (const socket of sockets) socket.destroy();
  await page.getByText(/Thiết bị đang mất kết nối mạng. Không gian/).waitFor();
  assert.equal(await page.locator('[data-workspace-content]').evaluate(el => el.inert), true);
  await capture('06-offline-overlay');
  historyMode = 'slow'; mode = 'ready';
  await page.evaluate(() => { Reflect.deleteProperty(navigator, 'onLine'); window.dispatchEvent(new Event('online')); });
  await heading('Đang đồng bộ tin nhắn…').waitFor();
  await capture('07-sync-overlay');
  await page.getByText('Tin nhắn được đồng bộ sau khi nối lại', { exact: true }).waitFor();
  await page.locator('[data-workspace-content]:not([inert])').waitFor();
  assert.equal(await draft.inputValue(), 'Bản nháp QA được giữ lại');
  assert.equal(writes, 0);
  mode = 'maintenance';
  for (const socket of sockets) socket.destroy();
  await heading('Máy chủ đang bảo trì').waitFor();
  await capture('08-workspace-maintenance');
  await button('Thoát ứng dụng').click();
  assert.equal(await Promise.race([closed, sleep(7000).then(() => 'timeout')]), 0);
  assert.deepEqual(result.errors, []);
  result.steps.push('Windows process exited; no message was written');
  }
} catch (error) {
  result.failure = String(error);
  const page = browser?.contexts()[0]?.pages()[0];
  await page?.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  if (page) await writeFile(join(evidence, 'failure.aria.txt'), await page.locator('body').ariaSnapshot().catch(() => ''));
  throw error;
} finally {
  releaseDmPreview?.();
  await browser?.close().catch(() => {});
  if (child.exitCode === null) child.kill();
  await closed.catch(() => {});
  for (const socket of tcp) socket.destroy();
  if (!localDown) await new Promise(done => api.close(done));
  await rm(scratch, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 }).catch(() => { result.cleanup = 'WebView2 profile not removed'; });
  await writeFile(join(evidence, 'result.json'), JSON.stringify(result, null, 2));
  console.log(evidence);
}