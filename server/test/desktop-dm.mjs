import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { connect as tcp, createServer as listen } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { attachDesktop, desktopEnvironment, isSpaceLessPage } from '../../scripts/qa/desktop-target.mjs';

const apiPort = 55640, proxyPort = 55641;
const origin = `http://127.0.0.1:${apiPort}`;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const button = (p, name) => p.getByRole('button', { name, exact: typeof name === 'string' });
const field = (p, name) => p.getByLabel(name, { exact: true });
const text = (p, value) => p.getByText(value, { exact: typeof value === 'string' });
const messageRoute = '/rooms/{room_id}/messages';
const bubble = (page, value) => page.locator('[data-history-message]').getByText(value, { exact: true });
const exec = promisify(execFile);
const saveDialog = fileURLToPath(new URL('./save-dialog.ps1', import.meta.url));
const foregroundWindow = fileURLToPath(new URL('./foreground-window.ps1', import.meta.url));
const statusSaved = page => page.getByRole('status').getByText(/^Đã lưu:/);

async function nativeAction(page, target, locator, destination, expectedType) {
  assert(isSpaceLessPage(page));
  await locator.click();
  const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', saveDialog,
    '-AppId', String(target.appPid), ...(destination ? ['-Destination', destination] : [])], {
    env: { ...process.env, SPACELESS_QA_SAVE_TITLE: 'Lưu tệp đính kèm', SPACELESS_QA_FILE_TYPE: expectedType ?? '' }, windowsHide: true, timeout: 17_000,
  });
  return expectedType ? JSON.parse(stdout.trim()) : undefined;
}

async function until(probe, label, timeout = 15_000) {
  const end = Date.now() + timeout;
  do {
    if (await probe()) return;
    await delay(100);
  } while (Date.now() < end);
  throw new Error(`Timed out: ${label}`);
}

// Only forwards to the owned, fixed loopback QA service. Never logs payloads or credentials.
async function faultProxy() {
  const sockets = new Set(), upgrades = new Set(), sends = [];
  let armed, cut = false, failure, presigns = 0, downloadGrants = 0;
  const server = createServer(async (req, res) => {
    try {
      if (cut) return req.socket.destroy();
      assert(req.url.startsWith('/api/v1/'));
      const parts = [];
      for await (const part of req) parts.push(part);
      const body = parts.length ? Buffer.concat(parts) : undefined;
      const hit = req.method === 'POST' && req.url.match(/^\/api\/v1\/rooms\/\d+\/messages$/);
      if (req.method === 'POST' && /^\/api\/v1\/rooms\/\d+\/uploads\/presign$/.test(req.url)) presigns++;
      if (req.method === 'GET' && /^\/api\/v1\/attachments\/\d+\/url$/.test(req.url)) downloadGrants++;
      const row = hit ? { clientId: JSON.parse(body).client_id } : undefined;
      if (row) sends.push(row);
      const mode = hit ? armed : undefined;
      if (mode) armed = undefined;
      const disconnect = () => {
        cut = true;
        for (const socket of upgrades) socket.destroy();
        req.socket.destroy();
      };
      if (mode === 'before') { row.forwarded = false; disconnect(); return; }
      if (mode === 'after') for (const socket of upgrades) socket.destroy();
      const headers = { ...req.headers };
      for (const name of ['host', 'connection', 'transfer-encoding', 'content-length', 'accept-encoding']) delete headers[name];
      const response = await fetch(origin + req.url, { method: req.method, body, headers, redirect: 'error', signal: AbortSignal.timeout(12_000) });
      const bytes = Buffer.from(await response.arrayBuffer());
      if (row) Object.assign(row, { forwarded: true, status: response.status, messageId: response.ok ? JSON.parse(bytes).message_id : undefined });
      if (mode === 'after') { disconnect(); return; }
      const outgoing = Object.fromEntries(response.headers);
      for (const name of ['connection', 'transfer-encoding', 'content-encoding', 'content-length']) delete outgoing[name];
      res.writeHead(response.status, outgoing).end(bytes);
    } catch (error) {
      failure = error.message;
      res.destroy();
    }
  });
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  server.on('upgrade', (req, socket, head) => {
    if (cut || req.url !== '/api/v1/ws') return socket.destroy();
    upgrades.add(socket);
    const upstream = tcp(apiPort, '127.0.0.1');
    socket.once('close', () => { upgrades.delete(socket); upstream.destroy(); });
    upstream.once('close', () => socket.destroy());
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
    upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n${req.rawHeaders.reduce((lines, value, i, items) => i % 2 ? lines : `${lines}${value}: ${items[i + 1]}\r\n`, '')}\r\n`);
    if (head.length) upstream.write(head);
    socket.pipe(upstream).pipe(socket);
  });
  server.listen(proxyPort, '127.0.0.1');
  await once(server, 'listening');
  return { sends, arm(mode) { armed = mode; }, heal() { cut = false; }, get cut() { return cut; }, get connected() { return upgrades.size > 0; }, get failure() { return failure; }, get presigns() { return presigns; }, get downloadGrants() { return downloadGrants; }, async close() {
    const closed = new Promise(resolve => server.close(resolve));
    for (const socket of sockets) socket.destroy();
    await closed;
  } };
}

async function desktop(exe, endpoint, identifier, chromium, owned) {
  const bytes = await readFile(exe);
  assert(bytes.includes(Buffer.from(`${endpoint}/api/v1`)) && bytes.includes(Buffer.from(identifier)));
  assert(!bytes.includes(Buffer.from('http://127.0.0.1:55440/api/v1')));
  const portFinder = listen().listen(0, '127.0.0.1');
  await once(portFinder, 'listening');
  const port = portFinder.address().port;
  await new Promise(resolve => portFinder.close(resolve));
  const profile = await mkdtemp(join(tmpdir(), 'spaceless-dm-'));
  let browser;
  const child = spawn(exe, [], { windowsHide: true, stdio: 'ignore', env: desktopEnvironment(profile, port) });
  const exited = new Promise(resolve => child.once('close', resolve));
  child.on('error', () => {});
  owned.push(async () => {
    try { await browser?.close(); } finally {
      child.kill();
      await exited;
      await rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    }
  });
  const attached = await attachDesktop({ chromium, child, port, profile });
  const { page, target } = attached;
  browser = attached.browser;
  page.setDefaultTimeout(10_000);
  return { page, target, hash: sha(bytes) };
}

export async function desktopDmCases({ run, observe, account, request, connect, store, workDir }) {
  const { chromium } = createRequire(import.meta.url)(process.env.SPACELESS_PLAYWRIGHT || 'playwright');
  const proxy = await faultProxy();
  const capture = (page, name) => page.screenshot({ path: join(workDir, `${name}.png`), timeout: 4_000 });
  const friend = async (a, b) => {
    const { body } = await request('POST', '/friends/requests', { token: a.token, body: { target_user_id: b.id }, status: 201 });
    await request('PATCH', '/friends/requests/{request_id}', { token: b.token, params: { request_id: body.request_id }, body: { decision: 'ACCEPT' } });
  };
  const launch = async (owned, user, a) => {
    const { page, hash, target } = await desktop(process.env[a ? 'SPACELESS_DM_EXE_A' : 'SPACELESS_DM_EXE_B'],
      a ? `http://127.0.0.1:${proxyPort}` : origin,
      a ? 'app.spaceless.desktop.dmqa.a' : 'app.spaceless.desktop.lobbyorbithistoryqa', chromium, owned);
    observe(`desktop${a ? 'A' : 'B'}Sha256`, hash);
    observe(`desktop${a ? 'A' : 'B'}Target`, target);
    await field(page, 'Tên đăng nhập').fill(user.username);
    await field(page, 'Mật khẩu').fill(user.password);
    await button(page, 'Đăng nhập SpaceLessApp').click();
    await page.getByRole('heading', { name: 'Tổng quan', exact: true }).waitFor();
    return { page, target };
  };
  async function scenario(name, check, setup) {
    await run(name, async () => {
      const owned = [], pages = [];
      try {
        const a = await account({ full_name: 'DM QA Alpha' }), b = await account({ full_name: 'DM QA Bravo' });
        await friend(a, b);
        const open = async () => (await request('POST', '/dms', { token: a.token, status: [200, 201], body: { target_user_id: b.id } })).body;
        const { room_id } = await open();
        const params = { room_id };
        const send = async (actor, content) => (await request('POST', messageRoute, { params, token: actor.token, body: { client_id: randomUUID(), content }, status: 201 })).body;
        const history = async actor => (await request('GET', messageRoute, { params, token: (actor ?? b).token })).body.items;
        const seedA = await send(a, 'DM QA Alpha baseline');
        const seedB = await send(b, 'DM QA Bravo baseline');
        await setup?.(a);
        const { page: ap, target: aTarget } = await launch(owned, a, true); pages.push(ap);
        const { page: bp, target: bTarget } = await launch(owned, b, false); pages.push(bp);
        for (const [page, peer] of [[ap, 'DM QA Bravo'], [bp, 'DM QA Alpha']]) {
          const recent = page.getByRole('complementary', { name: 'TIN NHẮN GẦN ĐÂY' });
          await button(recent, new RegExp(peer)).click();
          await text(page, seedA.content).waitFor();
          await text(page, seedB.content).waitFor();
        }
        observe('roomId', room_id);
        await check({ a, b, ap, bp, aTarget, bTarget, params, open, send, history, seedA, seedB,
          composerA: field(ap, 'Nhắn tin riêng cho DM QA Bravo'), composerB: field(bp, 'Nhắn tin riêng cho DM QA Alpha') });
      } catch (error) {
        for (const [i, page] of pages.entries()) if (isSpaceLessPage(page)) await capture(page, `${name}-failure-${i}`).catch(() => {});
        throw error;
      } finally {
        proxy.heal();
        await Promise.all(owned.reverse().map(clean => clean()));
      }
    });
  }

  try {
    await scenario('DM-01 attachments', async ({ a, ap, bp, aTarget, bTarget, params, composerA, history }) => {
      const saveRoot = await mkdtemp(join(tmpdir(), 'spaceless-native-save-'));
      const fileTypes = [];
      const save = async (locator, file, expectedType, inputName = file.name, savedName = file.name) => {
        const result = await nativeAction(bp, bTarget, locator, join(saveRoot, inputName), expectedType);
        fileTypes.push({ ...result, inputName, savedName });
        await bp.getByRole('status').getByText(`Đã lưu: ${file.name}`, { exact: true }).waitFor({ timeout: 45_000 });
        const digest = sha(await readFile(join(saveRoot, savedName)));
        assert.equal(digest, sha(file.buffer));
        return digest;
      };
      let webDownloads = 0;
      bp.on('download', () => { webDownloads++; });
      try {
      const txt = Buffer.from('SpaceLess DM attachment QA');
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMw0Qj4DwAC7AGs0MTr5gAAAABJRU5ErkJggg==', 'base64');
      const fixtures = [{ name: 'qa.txt', mimeType: 'text/plain', buffer: txt }, { name: 'qa.png', mimeType: 'image/png', buffer: png }];
      await field(ap, 'Đính kèm tệp').setInputFiles(fixtures);
      await composerA.fill('DM QA attachment payload');
      await composerA.press('Enter');
      await text(bp, 'DM QA attachment payload').waitFor();
      const matching = (await history()).filter(row => row.content === 'DM QA attachment payload');
      assert.equal(matching.length, 1);
      const attachments = matching[0].attachments;
      assert.deepEqual(attachments.map(f => [f.file_name, f.file_size_bytes]).sort(), fixtures.map(f => [f.name, f.buffer.length]).sort());
      await button(bp, 'Thông tin hội thoại').click();
      const txtButton = button(bp, /^qa\.txt/), pngButton = button(bp, /^qa\.png/);
      await txtButton.nth(1).waitFor();
      await pngButton.nth(1).waitFor();
      await button(bp, 'Phương tiện').click();
      assert.equal(await txtButton.count(), 1);
      assert.equal(await pngButton.count(), 2);
      await capture(bp, '01-media');
      const outsider = await account();
      for (const attachment of attachments) {
        const denied = await request('GET', '/attachments/{attachment_id}/url', { token: outsider.token, params: { attachment_id: attachment.attachment_id }, status: [403, 404] });
        assert(!denied.body?.url);
      }
      await button(bp, 'Tệp').click();
      const inBubble = bp.locator('[data-history-message]').getByRole('button', { name: /^qa\.txt/ });
      const aBubble = ap.locator('[data-history-message]').getByRole('button', { name: /^qa\.txt/ });
      const beforeCancel = proxy.downloadGrants;
      await nativeAction(ap, aTarget, aBubble);
      await until(() => aBubble.isEnabled(), 'cancelled save returned');
      assert.equal(proxy.downloadGrants, beforeCancel, 'Cancel requested a download grant');
      await assert.rejects(readFile(join(saveRoot, 'qa.txt')), { code: 'ENOENT' });
      await save(inBubble, fixtures[0], 'Tệp văn bản (*.txt)');
      await save(pngButton.last(), fixtures[1], 'Ảnh PNG (*.png)', 'qa-renamed', 'qa-renamed.png');
      await nativeAction(bp, bTarget, inBubble, join(saveRoot, 'qa.txt'));
      await bp.getByRole('alert').getByText('Tệp đã tồn tại. Vui lòng chọn tên khác.', { exact: true }).waitFor();
      assert.equal(sha(await readFile(join(saveRoot, 'qa.txt'))), sha(txt));
      await button(bp.getByRole('alert'), 'Ẩn thông báo').click();
      observe('files', fixtures.map(f => ({ name: f.name, bytes: f.buffer.length, sha256: sha(f.buffer) })));
      const oversized = { file_name: 'oversize.txt', mime_type: 'text/plain', file_size_bytes: 25_000_001 };
      await request('POST', '/rooms/{room_id}/uploads/presign', { token: a.token, params, body: oversized, status: 400 });
      const draft = 'DM QA valid after rejection';
      await field(ap, 'Đính kèm tệp').setInputFiles(fixtures[0]);
      await button(ap, 'Bỏ tệp qa.txt').waitFor();
      await composerA.fill(draft);
      const before = { presigns: proxy.presigns, sends: proxy.sends.length };
      await field(ap, 'Đính kèm tệp').setInputFiles({ name: oversized.file_name, mimeType: oversized.mime_type, buffer: Buffer.alloc(oversized.file_size_bytes) });
      const error = ap.getByRole('alert').getByText('Tệp vượt giới hạn 25 MB (25.000.000 byte).', { exact: true });
      await error.waitFor();
      assert.equal(await button(ap, 'Bỏ tệp oversize.txt').count(), 0);
      assert.equal(await button(ap, 'Bỏ tệp qa.txt').count(), 1);
      assert.equal(await composerA.innerText(), draft);
      assert(!(await history()).some(row => row.content === draft));
      assert.deepEqual({ presigns: proxy.presigns, sends: proxy.sends.length }, before);
      await capture(ap, '01-oversize');
      const feedback = await error.innerText();
      const viewport = await ap.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
      await ap.setViewportSize({ width: 760, height: 700 });
      await capture(ap, '01-oversize-narrow');
      await ap.setViewportSize(viewport);
      await button(ap.getByRole('alert'), 'Ẩn thông báo').click();
      await composerA.press('Enter');
      await bubble(bp, draft).waitFor();
      assert.deepEqual((await history()).find(row => row.content === draft)?.attachments.map(file => file.file_name), ['qa.txt']);
      observe('oversize', { bytes: oversized.file_size_bytes, feedback, noPresignOrSendOnSelection: true, draftAndAttachmentRetained: true, validSendReceived: true });

      const boundary = { name: 'exact-limit.txt', mimeType: 'text/plain', buffer: Buffer.alloc(25_000_000, 'a') };
      await field(ap, 'Đính kèm tệp').setInputFiles(boundary);
      await button(ap, `Bỏ tệp ${boundary.name}`).waitFor();
      const boundaryMessage = 'DM QA exact attachment limit';
      await composerA.fill(boundaryMessage);
      await composerA.press('Enter');
      await bubble(bp, boundaryMessage).waitFor({ timeout: 45_000 });
      const persisted = (await history()).filter(row => row.content === boundaryMessage);
      assert.equal(persisted.length, 1);
      assert.deepEqual(persisted[0].attachments.map(file => [file.file_name, file.file_size_bytes]), [[boundary.name, boundary.buffer.length]]);
      const digest = await save(button(bp, /^exact-limit\.txt/).first(), boundary, 'Tệp văn bản (*.txt)');
      assert.equal(webDownloads, 0);
      assert.deepEqual((await readdir(saveRoot)).sort(), ['exact-limit.txt', 'qa-renamed.png', 'qa.txt']);
      observe('nativeSave', { cancelled: true, cancelRequestedGrant: false, noOverwrite: true, webDownloads, fileTypes });
      observe('boundary', { name: boundary.name, bytes: boundary.buffer.length, sha256: digest });
      await capture(bp, '01-exact-limit');

      await ap.getByTitle('Quay lại một cấp').click();
      await button(ap, 'Kênh: DM QA TEXT smoke').click();
      await button(ap, 'Mở phòng qa-clip').click();
      await ap.locator('input[type="file"][aria-label="Đính kèm tệp"]').setInputFiles({ name: oversized.file_name, mimeType: oversized.mime_type, buffer: Buffer.alloc(oversized.file_size_bytes) });
      await error.waitFor();
      assert.equal(await button(ap, 'Bỏ tệp oversize.txt').count(), 0);
      observe('textPickerOversizeRejected', true);
      await capture(ap, '01-text-oversize');
      } finally {
        await rm(saveRoot, { recursive: true, force: true });
      }
    }, async a => {
      const { body } = await request('POST', '/channels', { token: a.token, body: { channel_name: 'DM QA TEXT smoke' }, status: 201 });
      await request('POST', '/channels/{channel_id}/rooms', { token: a.token, params: { channel_id: body.channel.channel_id }, body: { room_name: 'qa-clip', type: 'TEXT', is_private: false }, status: 201 });
    });

    const foregroundMode = process.env.SPACELESS_DM_FOREGROUND;
    if (foregroundMode === '1' || foregroundMode === 'manual') {
      await scenario('Desktop foreground isolation', async ({ ap, bp, bTarget, composerA, composerB }) => {
        const root = await mkdtemp(join(tmpdir(), 'spaceless-foreground-'));
        const browsers = [];
        try {
          for (const [label, executablePath] of [['Edge', process.env.SPACELESS_QA_EDGE_EXE], ['Chromium', process.env.SPACELESS_QA_CHROMIUM_EXE]]) {
            assert(executablePath, `Supply the ${label} executable for interactive QA`);
            const finder = listen().listen(0, '127.0.0.1');
            await once(finder, 'listening');
            const port = finder.address().port;
            await new Promise(resolve => finder.close(resolve));
            const context = await chromium.launchPersistentContext(join(root, label), { executablePath, headless: false,
              args: [`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1'] });
            const title = `SpaceLess-Foreground-${label}-${randomUUID()}`;
            browsers.push({ label, context, title, port });
            const item = browsers.at(-1);
            item.page = context.pages()[0] ?? await context.newPage();
            await item.page.goto(`data:text/html,${encodeURIComponent(`<title>${title}</title><input value="untouched" autofocus>`)}`);
          }
          const manual = foregroundMode === 'manual';
          const foreground = async (item, step) => {
            let actual;
            if (manual) console.log(`FOREGROUND ${step}/3: click the QA window titled ${item.title} (60 seconds)`);
            await until(async () => {
              if (!manual) await item.page.bringToFront();
              const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', foregroundWindow,
                '-Title', item.title, ...(manual ? ['-ObserveOnly'] : [])], { windowsHide: true, timeout: 5_000 });
              actual = JSON.parse(stdout.trim());
              return actual.confirmed;
            }, `foreground setup: ${item.label} QA window not confirmed (step ${step}/3)`, manual ? 60_000 : 12_000);
            if (manual) console.log(`FOREGROUND ${step}/3: confirmed ${item.label}`);
            return { browser: item.label, ...actual };
          };
          const actions = [];
          for (const [i, item] of browsers.entries()) {
            const [composer, peer] = i === 0 ? [composerA, bp] : [composerB, ap];
            const content = `Desktop foreground sentinel ${item.label}`;
            const active = await foreground(item, i + 1);
            await composer.fill(content);
            await composer.press('Enter');
            await bubble(peer, content).waitFor();
            actions.push({ ...active, receiver: i === 0 ? 'B' : 'A' });
            observe('foregroundMessages', [...actions]);
          }
          const bytes = Buffer.from('Foreground QA native save');
          await field(ap, 'Đính kèm tệp').setInputFiles({ name: 'foreground.txt', mimeType: 'text/plain', buffer: bytes });
          await composerA.fill('Foreground QA attachment');
          await composerA.press('Enter');
          const attachment = bp.locator('[data-history-message]').getByRole('button', { name: /^foreground\.txt/ });
          await attachment.waitFor();
          const active = await foreground(browsers[0], 3);
          const destination = join(root, 'foreground.txt');
          await nativeAction(bp, bTarget, attachment, destination, 'Tệp văn bản (*.txt)');
          await statusSaved(bp).waitFor();
          assert.equal(sha(await readFile(destination)), sha(bytes));
          // Confirm this is a live foreign CDP endpoint before testing refusal.
          const foreign = browsers[0];
          assert((await fetch(`http://127.0.0.1:${foreign.port}/json/version`, { signal: AbortSignal.timeout(2_000) })).ok);
          let connects = 0;
          await assert.rejects(attachDesktop({ chromium: { connectOverCDP() { connects++; } },
            child: { pid: bTarget.appPid, exitCode: null, signalCode: null }, port: foreign.port, profile: root }), /Refusing CDP/);
          assert.equal(connects, 0);
          for (const item of browsers) {
            assert(!item.page.isClosed());
            assert.equal(await item.page.locator('input').inputValue(), 'untouched');
          }
          observe('foreground', { actions, nativeSave: active, foreignConnectAttempts: connects, unchangedAndOpen: true });
        } finally {
          await Promise.allSettled(browsers.map(item => item.context.close()));
          await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
        }
      });
    }

    for (const partial of [true, false]) {
      await scenario(partial ? 'Desktop save B1 interrupted transfer' : 'Desktop save B2 unavailable destination', async ({ ap, bp, bTarget, composerA }) => {
        const root = await mkdtemp(join(tmpdir(), 'spaceless-save-fault-'));
        const folder = join(root, 'destination');
        const moved = join(root, 'destination-moved');
        const filename = `fault-${partial ? 'cut' : 'io'}.txt`;
        const destination = join(folder, filename);
        const marker = join(root, 'keep.txt');
        const original = Buffer.from('Keep this existing file');
        const bytes = Buffer.concat([Buffer.from(randomUUID()), Buffer.alloc(512 * 1024, 'x')]);
        let hold, displaced = false;
        try {
          await mkdir(folder);
          await writeFile(marker, original);
          await field(ap, 'Đính kèm tệp').setInputFiles({ name: filename, mimeType: 'text/plain', buffer: bytes });
          await composerA.fill('DM QA save fault payload');
          await composerA.press('Enter');
          const locator = bp.locator('[data-history-message]').getByRole('button', { name: new RegExp(`^${filename}`) });
          await locator.waitFor();
          hold = store.holdGet(bytes, { partial });
          await nativeAction(bp, bTarget, locator, destination);
          let started = false;
          hold.started.then(() => { started = true; });
          await until(() => started, 'fixture received attachment GET', 6_000);
          let partialBytes = 0;
          if (partial) {
            await until(async () => {
              for (const name of await readdir(folder)) {
                assert.notEqual(name, filename, 'Final file published before transfer completed');
                partialBytes = Math.max(partialBytes, (await stat(join(folder, name))).size);
              }
              return partialBytes > 0;
            }, 'partial bytes written to temp file', 6_000);
            hold.cut();
          } else {
            await rename(folder, moved);
            displaced = true;
            hold.resume();
          }
          const alert = bp.getByRole('alert');
          const message = partial ? /kết nối/i : 'Không thể lưu tệp vào vị trí đã chọn.';
          const feedback = alert.getByText(message, { exact: !partial });
          await feedback.waitFor({ timeout: 10_000 });
          assert.equal(await statusSaved(bp).count(), 0);
          assert.deepEqual(await readdir(displaced ? moved : folder), []);
          if (displaced) await assert.rejects(stat(folder), { code: 'ENOENT' });
          assert.equal(sha(await readFile(marker)), sha(original));
          observe('failure', { partialBytes, destinationUnavailable: displaced, feedback: await feedback.innerText(), noLeftovers: true });
          if (displaced) { await rename(moved, folder); displaced = false; }
          await button(alert, 'Ẩn thông báo').click();
          await nativeAction(bp, bTarget, locator, destination);
          await statusSaved(bp).waitFor();
          const digest = sha(await readFile(destination));
          assert.equal(digest, sha(bytes));
          assert.deepEqual(await readdir(folder), [filename]);
          observe('retry', { sha256: digest, bytes: bytes.length });
        } finally {
          hold?.cut();
          await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
        }
      });
    }

    await scenario('DM-02 send during disconnect', async ({ ap, bp, b, send, history, composerA }) => {
      for (const mode of ['before', 'after']) {
        const content = `DM QA fault ${mode}`;
        const offset = proxy.sends.length;
        await composerA.fill(content);
        proxy.arm(mode);
        await composerA.press('Enter');
        await until(() => proxy.cut || proxy.failure, `${mode} proxy cut`);
        assert(!proxy.failure, proxy.failure);
        const first = proxy.sends[offset];
        assert.equal(first.forwarded, mode === 'after');
        const hits = async () => (await history()).filter(row => row.content === content);
        assert.equal((await hits()).length, mode === 'after' ? 1 : 0);
        const missed = [];
        if (mode === 'after') for (const n of [1, 2]) missed.push(await send(b, `DM QA missed ${n}`));
        await capture(ap, `02-${mode}-disconnected`);
        proxy.heal();
        const retry = button(ap, /Thử lại|Kết nối lại/);
        if (await retry.first().isVisible()) await retry.first().click();
        await until(async () => proxy.connected && await composerA.isEnabled() && !(await ap.locator('[data-workspace-content][inert]').count()), `${mode} composer recovery`, 35_000);
        if (mode === 'after') {
          await bubble(ap, content).waitFor();
          for (const item of missed) await bubble(ap, item.content).waitFor();
        }
        if (mode === 'before') assert.equal(await composerA.innerText(), content);
        if ((await composerA.innerText()).trim() === content) await button(ap, 'Gửi').click();
        await bubble(ap, content).waitFor();
        await bubble(bp, content).waitFor();
        const rows = await hits();
        assert.equal(rows.length, 1);
        assert.equal(await bubble(ap, content).count(), 1);
        assert.equal(await bubble(bp, content).count(), 1);
        const attempts = proxy.sends.slice(offset);
        assert(attempts.every(row => row.clientId === first.clientId));
        if (first.messageId) assert.equal(rows[0].message_id, first.messageId);
        for (const item of missed) await text(ap, item.content).waitFor();
        if (missed.length) {
          const actual = await ap.locator('[data-history-message]').allTextContents();
          const indexes = missed.map(item => actual.findIndex(value => value.includes(item.content)));
          assert(indexes[0] >= 0 && indexes[1] > indexes[0]);
        }
        observe(mode, { attempts, messageId: rows[0].message_id, sequence: rows[0].room_sequence, catchUp: missed.map(item => item.message_id) });
        await capture(ap, `02-${mode}-recovered`);
      }
    });

    await scenario('DM-03 block and reopen', async ({ a, b, ap, bp, params, open, history, seedA, seedB, composerA, composerB }) => {
      const observer = await connect(b.token);
      const checkReadOnly = async () => {
        for (const page of [ap, bp]) {
          await text(page, /DM đang ở chế độ chỉ đọc/).waitFor();
          assert(await page.locator('[data-dm-editor]').isDisabled());
          assert(await button(page, 'Gửi').isDisabled());
          for (const seed of [seedA, seedB]) await text(page, seed.content).waitFor();
        }
      };
      const block = (actor, peer) => request('POST', '/blocks', { token: actor.token, body: { target_user_id: peer.id }, status: 204 });
      const unblock = (actor, peer) => request('DELETE', '/blocks/{target_user_id}', { token: actor.token, params: { target_user_id: peer.id }, status: 204 });
      try {
        const baseline = await history();
        await block(a, b);
        await checkReadOnly();
        assert(!observer.has('BLOCK_LIST_UPDATE', () => true));
        assert(!(await request('GET', '/bootstrap', { token: b.token })).body.blocks.includes(a.id));
        await capture(bp, '03-peer-read-only');
        for (const [page, seed] of [[ap, seedA], [bp, seedB]]) {
          await bubble(page, seed.content).click({ button: 'right' });
          const menu = page.getByRole('menu', { name: 'Thao tác tin nhắn' });
          await menu.getByRole('menuitem', { name: 'Sao chép nội dung' }).waitFor();
          assert.equal(await menu.getByRole('menuitem', { name: /Sửa tin nhắn|Xóa tin nhắn|Trả lời|Chuyển tiếp|Biểu cảm/ }).count(), 0);
          await page.keyboard.press('Escape');
        }
        for (const [actor, seed] of [[a, seedA], [b, seedB]]) {
          const myMessage = { token: actor.token, params: { ...params, message_id: seed.message_id }, status: [403, 409] };
          await request('POST', messageRoute, { ...myMessage, body: { client_id: randomUUID(), content: 'Must not persist' } });
          await request('PATCH', `${messageRoute}/{message_id}`, { ...myMessage, body: { content: 'Must not edit' } });
          await request('DELETE', `${messageRoute}/{message_id}`, myMessage);
          await request('PUT', `${messageRoute}/{message_id}/reactions/me`, { ...myMessage, body: { reaction_type: 'LIKE' } });
          await request('PUT', '/rooms/{room_id}/read-state', { token: actor.token, params, body: { last_read_sequence: seedB.room_sequence }, status: [200, 204] });
        }
        assert.deepEqual(await history(), baseline);
        for (const type of ['MESSAGE_CREATE', 'MESSAGE_UPDATE', 'MESSAGE_DELETE', 'MESSAGE_REACTION_UPDATE']) assert(!observer.has(type, data => data.room_id === params.room_id));
        await block(b, a);
        await unblock(a, b);
        await request('POST', '/friends/requests', { token: a.token, body: { target_user_id: b.id }, status: 409 });
        await checkReadOnly();
        await unblock(b, a);
        await checkReadOnly();
        await friend(a, b);
        assert.equal((await open()).room_id, params.room_id);
        await until(async () => await composerA.isEnabled() && await composerB.isEnabled(), 'both composers writable');
        await composerA.fill('DM QA friendship restored');
        await composerA.press('Enter');
        await text(bp, 'DM QA friendship restored').waitFor();
        assert((await history()).some(row => row.content === 'DM QA friendship restored'));
        await capture(bp, '03-restored');
        observe('blockTrigger', 'REST fixture; both Tauri windows observed live');
      } finally { observer.close(); }
    });
  } finally { await proxy.close(); }
}
