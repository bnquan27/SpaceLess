import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { attachDesktop, desktopEnvironment, isSpaceLessPage } from './desktop-target.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const [surface, feature, width = '1280'] = process.argv.slice(2);
const routes = { 'sign-in': '/', 'sign-up': '/', recovery: '/', workspace: '/preview', design: '/design', live: '/' };
assert(['desktop', 'web'].includes(surface) && Object.hasOwn(routes, feature),
  'Usage: node verify-ui.mjs <desktop|web> <sign-in|sign-up|recovery|workspace|design|live> [web width]');
assert(feature !== 'live' || surface === 'desktop', 'Live workspace requires Tauri and an isolated native API');
assert(surface !== 'desktop' || (feature !== 'design' && width === '1280'), 'Design and custom viewports use web mode');
assert(/^\d+$/.test(width) && Number(width) >= 320 && Number(width) <= 2400, 'Web width must be 320 to 2400 pixels');

const { chromium } = createRequire(import.meta.url)(process.env.SPACELESS_PLAYWRIGHT || 'playwright');
const executable = surface === 'desktop' && process.env.SPACELESS_VERIFY_EXE
  ? process.env.SPACELESS_VERIFY_EXE : join(root, surface === 'desktop' ? 'src-tauri/target/release/spaceless-app.exe' : 'node_modules/vite/bin/vite.js');
const liveApi = process.env.SPACELESS_VERIFY_API_URL;
if (feature === 'live') assert(/^http:\/\/127\.0\.0\.1:(?!55440\/)\d+\/api\/v1$/.test(liveApi || ''), 'Set SPACELESS_VERIFY_API_URL to a dedicated loopback QA API (not port 55440)');
const desktopVersion = surface === 'desktop' ? JSON.parse(await readFile(join(root, 'src-tauri/tauri.conf.json'), 'utf8')).version : null;
await access(executable);
if (surface === 'web') await access(join(root, 'dist/index.html'));
const evidence = join(root, 'docs/qa', `${surface}-${feature}-${new Date().toISOString().replaceAll(':', '-')}`);
await mkdir(evidence, { recursive: true });

const reservePort = createServer();
const port = await new Promise((resolve, reject) => {
  reservePort.once('error', reject).listen(0, '127.0.0.1', () => resolve(reservePort.address().port));
});
await new Promise((resolve, reject) => reservePort.close(error => error ? reject(error) : resolve()));
const origin = `http://127.0.0.1:${port}`;
const probe = surface === 'desktop' ? '/json/version' : '/';
const scratch = surface === 'desktop' ? await mkdtemp(join(await realpath(tmpdir()), 'spaceless-verify-')) : null;
const result = { surface, feature, port, steps: [], network: [], pageErrors: [] };
const log = createWriteStream(join(evidence, 'process.log'));
let browser;
let page;
let child;
let exited;
let failure;

const button = name => page.getByRole('button', { name, exact: true });
const field = name => page.getByLabel(name, { exact: true });
const textVisible = text => page.getByText(text, { exact: true }).waitFor({ state: 'visible' });
const headingVisible = name => page.getByRole('heading', { name, exact: true }).waitFor({ state: 'visible' });
const breadcrumb = () => page.getByRole('navigation', { name: 'Đường dẫn hiện tại' });
const assertDmHeader = async () => {
  const header = page.getByRole('banner');
  assert.equal(await header.getByRole('button', { name: 'Kênh & Phòng', exact: true }).count(), 0, 'DM must not show a channel breadcrumb');
  await breadcrumb().getByRole('button', { name: 'Tổng quan', exact: true }).waitFor();
  assert.equal(await breadcrumb().locator('[aria-current="page"]').innerText(), 'Tin nhắn trực tiếp');
  assert.equal(await header.getByRole('button', { name: /^Tùy chọn kênh:/ }).count(), 0);
  assert.equal(await header.getByText(/^(Chủ kênh|Thành viên)$/).count(), 0);
  assert.equal(await header.locator('button[title^="Kênh:"][aria-current]').count(), 0);
};
const capture = async name => {
  await page.screenshot({ path: join(evidence, `${name}.png`), animations: 'disabled', fullPage: surface === 'web' });
  await writeFile(join(evidence, `${name}.aria.txt`), await page.locator('body').ariaSnapshot());
};

async function sendFormattedDm(recipient) {
  const draft = field(`Nhắn tin riêng cho ${recipient}`);
  const tip = label => page.getByRole('tooltip').filter({ hasText: label });
  await page.mouse.move(0, 0);
  await button('Thông tin hội thoại').hover();
  await tip('Thông tin hội thoại').waitFor();
  const bounds = await tip('Thông tin hội thoại').boundingBox();
  assert(bounds.x >= 0 && bounds.x + bounds.width <= await page.evaluate(() => innerWidth));
  await page.mouse.move(0, 0);
  await draft.focus();
  await draft.press('Shift+Tab');
  await tip('Chèn emoji vào tin nhắn').waitFor();
  await capture('dm-tooltip-keyboard');
  await page.keyboard.press('Escape');
  await tip('Chèn emoji vào tin nhắn').waitFor({ state: 'hidden' });
  assert(await button('Chèn emoji vào tin nhắn').evaluate(node => node === document.activeElement));
  await draft.fill('');
  await draft.fill('🎉'.repeat(4001));
  assert(await button('Gửi').isDisabled());
  assert.equal(await draft.getAttribute('aria-invalid'), 'true');
  await draft.fill('🎉'.repeat(4000));
  assert(!(await button('Gửi').isDisabled()));
  await draft.fill('');
  await draft.evaluate(node => {
    const data = new DataTransfer();
    data.setData('text/plain', '2 * 3'); data.setData('text/html', '<b>2 * 3</b>');
    node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  assert.equal(await draft.textContent(), '2 * 3');
  assert.equal(await draft.locator('b, strong').count(), 0);
  await draft.fill('');
  await draft.focus();
  await button('In đậm').click();
  await page.keyboard.insertText('Tiếng Việt');
  assert.equal(await draft.locator('strong').innerText(), 'Tiếng Việt');
  await button('In đậm').click();
  await page.keyboard.insertText(' 2 * 3');
  assert.equal(await draft.textContent(), 'Tiếng Việt 2 * 3');
  assert.equal(await draft.locator('strong').innerText(), 'Tiếng Việt');
  await draft.fill('');
  await draft.fill('Đậm Nghiêng Mã Trang');
  const select = fragment => draft.evaluate((node, value) => {
    node.focus();
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const start = walker.currentNode.textContent.indexOf(value);
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(walker.currentNode, start); range.setEnd(walker.currentNode, start + value.length);
      getSelection().removeAllRanges(); getSelection().addRange(range); return;
    }
    throw new Error('Could not select fixture text');
  }, fragment);
  for (const [fragment, label] of [['Đậm', 'In đậm'], ['Nghiêng', 'In nghiêng'], ['Mã', 'Mã nội dòng']]) {
    await select(fragment); await button(label).click();
    assert(await draft.evaluate(node => node === document.activeElement));
  }
  await select('Đậm');
  await button('In đậm').click();
  assert.equal(await draft.locator('strong').count(), 0, await draft.evaluate(node => node.innerHTML));
  await select('Đậm');
  await button('In đậm').click();
  assert.equal(await button('Chèn liên kết').count(), 0);
  await draft.press('End');
  await page.keyboard.insertText(' https://example.com/ ');
  assert(await draft.evaluate(() => [...CSS.highlights.get('dm-auto-link')].some(range => range.toString() === 'https://example.com/')));
  await page.getByRole('complementary', { name: 'Xem trước liên kết' }).first().waitFor();
  if (surface === 'web') await page.getByText('Bản xem trước mẫu', { exact: true }).first().waitFor();
  await button('Chèn emoji vào tin nhắn').click();
  const picker = page.getByRole('dialog', { name: 'Chọn emoji' });
  await picker.getByRole('button', { name: '🎉', exact: true }).click();
  await picker.waitFor({ state: 'hidden' });
  assert.equal(await draft.textContent(), 'Đậm Nghiêng Mã Trang https://example.com/ 🎉');
  assert.equal(await draft.locator('strong').innerText(), 'Đậm');
  assert.equal(await draft.locator('em').innerText(), 'Nghiêng');
  assert.equal(await draft.locator('code').innerText(), 'Mã');
  assert.equal(await draft.locator('a[href]').count(), 0);
  await capture('dm-format-before-send');
  const ime = await page.context().newCDPSession(page);
  await ime.send('Input.imeSetComposition', { text: 'tiế', selectionStart: 3, selectionEnd: 3 });
  await draft.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true });
  await ime.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
  await ime.detach();
  assert.match(await draft.innerText(), /🎉$/);
  await draft.press('Enter');
  const message = page.locator('[data-message-frame]').filter({ has: page.getByRole('link', { name: 'https://example.com/', exact: true }) }).first();
  await message.locator('strong').filter({ hasText: /^Đậm$/ }).waitFor();
  await message.scrollIntoViewIfNeeded();
  assert.equal(await message.locator('em').innerText(), 'Nghiêng');
  assert.equal(await message.locator('code').innerText(), 'Mã');
  assert.match(await message.innerText(), /🎉/);
  return message;
}

async function doctor() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    assert(child.exitCode === null && child.signalCode === null, 'App exited before becoming ready. Read process.log.');
    const response = await fetch(origin + probe, { signal: AbortSignal.timeout(500) }).catch(() => null);
    if (response?.ok) return;
    await sleep(250);
  }
  throw new Error(`No response from ${origin}${probe}. Read process.log.`);
}

try {
  if (surface === 'desktop') {
    child = spawn(executable, [], { cwd: root, windowsHide: true, env: desktopEnvironment(scratch, port) });
  } else {
    child = spawn(process.execPath, [executable, ...(process.env.SPACELESS_VERIFY_VITE_DEV === '1' ? [] : ['preview']), '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
      { cwd: root, windowsHide: true });
  }
  exited = new Promise(resolve => child.once('close', resolve));
  child.on('error', error => log.write(`${error.message}\n`));
  child.stdout?.pipe(log, { end: false });
  child.stderr?.pipe(log, { end: false });
  result.pid = child.pid;
  if (surface === 'desktop') {
    result.buildSha256 = createHash('sha256').update(await readFile(executable)).digest('hex');
    const attached = await attachDesktop({ chromium, child, port, profile: scratch });
    ({ browser, page } = attached);
    result.desktopTarget = attached.target;
  } else {
    await doctor();
    browser = await chromium.launch(process.env.SPACELESS_QA_CHROMIUM_EXE ? { executablePath: process.env.SPACELESS_QA_CHROMIUM_EXE } : {});
    page = await browser.newPage({ viewport: { width: Number(width), height: 820 }, reducedMotion: 'reduce' });
    await page.goto(origin + routes[feature], { waitUntil: 'domcontentloaded', timeout: 12_000 });
  }
  page.setDefaultTimeout(8_000);
  page.on('pageerror', error => result.pageErrors.push(error.stack || error.message));
  if (surface === 'desktop') assert(isSpaceLessPage(page));
  else assert.equal(await page.getByRole('group', { name: 'Điều khiển cửa sổ' }).count(), 0);
  const noSampleLink = async () => assert.equal(await page.getByRole('link', { name: 'Mở không gian mẫu' }).count(), 0);
  if (feature === 'design') {
    await headingVisible('Chọn một cách kết nối.');
  } else if (feature === 'live') {
    await headingVisible('Đăng nhập không gian trò chuyện nhóm');
    await noSampleLink();
    const editMenu = page.getByRole('menu', { name: 'Chỉnh sửa văn bản' });
    const usernameInput = field('Tên đăng nhập');
    await usernameInput.fill('orbit_probe');
    await usernameInput.click({ button: 'right' });
    await editMenu.waitFor();
    await editMenu.getByRole('menuitem', { name: /Chọn tất cả/ }).click();
    assert(await usernameInput.evaluate(node => node === document.activeElement && node.selectionEnd === node.value.length));
    await field('Mật khẩu').click({ button: 'right' });
    await editMenu.waitFor();
    assert.deepEqual(await editMenu.getByRole('menuitem').allTextContents(), ['DánCtrl+V', 'Chọn tất cảCtrl+A']);
    await page.keyboard.press('Escape');
    await editMenu.waitFor({ state: 'hidden' });
    assert(await field('Mật khẩu').evaluate(node => node === document.activeElement));
    await usernameInput.fill('');
    const titlebar = page.getByRole('group', { name: 'Điều khiển cửa sổ' });
    const checkTitle = async () => {
      const title = titlebar.getByText('SpaceLessApp', { exact: true });
      assert.equal(await titlebar.locator('.desktop-drag svg').count(), 0);
      assert(await title.evaluate(element => {
        const range = document.createRange(); range.selectNodeContents(element);
        const text = range.getBoundingClientRect();
        return Math.abs(text.left + text.width / 2 - innerWidth / 2) < 1;
      }), 'Title text should be centered across the whole window');
    };
    await checkTitle();
    await titlebar.getByRole('button', { name: 'Phóng to', exact: true }).click();
    await titlebar.getByRole('button', { name: 'Khôi phục kích thước', exact: true }).waitFor();
    await checkTitle();
    await titlebar.getByRole('button', { name: 'Khôi phục kích thước', exact: true }).click();
    await titlebar.getByRole('button', { name: 'Phóng to', exact: true }).waitFor();
    await capture('before');
    const api = liveApi;
    assert(/^http:\/\/127\.0\.0\.1:\d+\/api\/v1$/.test(api), 'Use an isolated loopback test API');
    const password = `local test password ${crypto.randomUUID()}`;
    async function request(path, method, body, token, status = 200) {
      const response = await fetch(api + path, { method, headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10_000) });
      assert.equal(response.status, status, `${method} ${path} returned unexpected status`);
      if (status !== 204) return response.json();
    }
    async function account(full_name) {
      const username = `desk${crypto.randomUUID().slice(0, 8)}`;
      const registration = await request('/auth/register', 'POST', {
        username, password, full_name, email: `${username}@example.test`, phone: '+84900000000', date_of_birth: '1990-01-01',
      }, undefined, 201);
      return { username, id: registration.user_id };
    }
    const username = `desk${crypto.randomUUID().slice(0, 8)}`;
    const fillSignup = async () => {
      await button('Tạo tài khoản').click();
      for (const [label, value] of Object.entries({ 'Tên đăng nhập': username, 'Họ và tên': 'Desktop QA',
        Email: `${username}@example.test`, 'Số điện thoại': '+84900000000', 'Ngày sinh': '1990-01-01', 'Mật khẩu': password })) await field(label).fill(value);
    };
    await fillSignup();
    const cdp = await page.context().newCDPSession(page);
    const { windowId, bounds } = await cdp.send('Browser.getWindowForTarget');
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { height: 700 } });
    await page.waitForFunction(() => innerHeight <= 710);
    assert(await page.locator('.login-form-area').evaluate(form => {
      const scene = document.querySelector('.app-login-scene');
      const shell = document.querySelector('.desktop-content');
      const top = scene.getBoundingClientRect().top;
      form.scrollTop = form.scrollHeight;
      const button = form.querySelector('button[type="submit"]').getBoundingClientRect();
      const result = form.scrollTop > 0 && button.bottom <= form.getBoundingClientRect().bottom &&
        shell.scrollTop === 0 && shell.scrollHeight === shell.clientHeight && scene.getBoundingClientRect().top === top;
      form.scrollTop = 0;
      return result;
    }), 'Only the form should scroll at minimum window height');
    await capture('signup-short-window');
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { height: bounds.height } });
    await cdp.detach();
    await field('Xác nhận mật khẩu').fill('different fixture password');
    await button('Tạo tài khoản').click();
    await textVisible('Mật khẩu xác nhận không khớp.');
    await request('/auth/login', 'POST', { username, password }, undefined, 401);
    await field('Xác nhận mật khẩu').fill(password);
    await button('Tạo tài khoản').click();
    await textVisible('Đã tạo tài khoản. Bạn có thể đăng nhập.');
    await capture('signup-notice');
    await button('Đã hiểu').click();
    await page.waitForFunction(() => document.activeElement?.getAttribute('name') === 'username');
    assert.equal(await field('Tên đăng nhập').inputValue(), username);
    assert.equal(await field('Mật khẩu').inputValue(), '');
    await fillSignup();
    await field('Xác nhận mật khẩu').fill(password);
    await button('Tạo tài khoản').click();
    await textVisible('Tên đăng nhập hoặc email đã được sử dụng.');
    await button('Quay lại đăng nhập').click();
    const peer = await account('Desktop Peer');
    const peerToken = (await request('/auth/login', 'POST', { username: peer.username, password })).access_token;
    const viewerToken = (await request('/auth/login', 'POST', { username, password })).access_token;
    await field('Tên đăng nhập').fill(username);
    await field('Mật khẩu').fill('invalid fixture password');
    await button('Đăng nhập SpaceLessApp').click();
    const authNotice = page.getByRole('dialog', { name: 'Chưa thể đăng nhập' });
    await authNotice.waitFor();
    assert(await button('Đã hiểu').evaluate(node => node === document.activeElement));
    await page.keyboard.press('Escape');
    await authNotice.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === 'Đăng nhập SpaceLessApp');
    assert.equal(await field('Mật khẩu').inputValue(), 'invalid fixture password');
    await field('Mật khẩu').fill(password);
    await button('Đăng nhập SpaceLessApp').click();
    await headingVisible('Tổng quan');
    await textVisible('Chưa có bạn bè trong phòng thoại.');
    assert.equal(await page.getByText(/Trạng thái từ API|Dữ liệu mẫu/).count(), 0);
    await page.getByRole('contentinfo').getByText(/^\d+ ms$/).waitFor();
    await page.getByRole('contentinfo').getByText(`v${desktopVersion}`, { exact: true }).waitFor();
    assert.equal(await page.getByText(/Kết nối API|Đã kết nối thời gian thực|v2\.4\.0/).count(), 0);
    await button('Tin nhắn trực tiếp').click();
    const empty = page.getByRole('region', { name: 'Bạn chưa có bạn bè' });
    await empty.waitFor();
    assert.equal(await page.getByRole('textbox', { name: /Nhắn tin riêng/ }).count(), 0);
    assert.equal(await button('Thông tin hội thoại').count(), 0);
    await capture('dm-empty');
    const add = page.getByRole('dialog', { name: 'Thêm bạn' });
    const sidebarAdd = page.getByRole('complementary', { name: 'Danh bạ' }).getByRole('button', { name: 'Thêm bạn' });
    await sidebarAdd.click();
    await add.waitFor();
    const friendInput = add.getByRole('textbox');
    assert(await friendInput.evaluate(input => input === document.activeElement));
    for (let index = 0; index < 5; index++) {
      await page.keyboard.press('Tab');
      assert(await add.evaluate(dialog => dialog.contains(document.activeElement) || document.activeElement === document.body));
    }
    await page.keyboard.press('Escape');
    await add.waitFor({ state: 'hidden' });
    assert(await sidebarAdd.evaluate(button => button === document.activeElement));
    const emptyAdd = empty.getByRole('button', { name: 'Thêm bạn' });
    await emptyAdd.click();
    await add.getByRole('button', { name: 'Đóng', exact: true }).click();
    assert(await emptyAdd.evaluate(button => button === document.activeElement));
    await emptyAdd.click();
    const missingUsername = `missing${crypto.randomUUID().slice(0, 8)}`;
    await friendInput.fill(missingUsername);
    await add.getByRole('button', { name: 'Kết bạn' }).click();
    await add.getByRole('alert').getByText(/Không tìm thấy tên đăng nhập/).waitFor();
    assert.equal(await friendInput.inputValue(), missingUsername);
    await capture('add-friend-error');
    await friendInput.fill(peer.username);
    await add.getByRole('button', { name: 'Kết bạn' }).click();
    await add.waitFor({ state: 'hidden' });
    assert.equal(await page.getByRole('button', { name: /^Chờ phản hồi/ }).getAttribute('aria-pressed'), 'true');
    await textVisible('Đã gửi · đang chờ phản hồi');
    await button('Hủy lời mời').click();
    await button('Hủy lời mời').waitFor({ state: 'hidden' });
    assert.deepEqual((await request('/bootstrap', 'GET', undefined, peerToken)).friend_requests, []);
    const { profile } = await request('/bootstrap', 'GET', undefined, viewerToken);
    const incoming = () => request('/friends/requests', 'POST', { target_user_id: profile.user_id }, peerToken, 201);
    await incoming();
    await headingVisible('Đã nhận');
    const liveNotifications = page.getByTitle('Thông báo', { exact: true });
    const liveInvitations = page.getByRole('region', { name: 'Lời mời đang chờ' });
    await liveNotifications.click();
    await liveInvitations.getByRole('button', { name: 'Từ chối', exact: true }).click();
    await liveInvitations.waitFor({ state: 'hidden' });
    await liveNotifications.click();
    assert.deepEqual((await request('/bootstrap', 'GET', undefined, peerToken)).friend_requests, []);
    await incoming();
    await liveNotifications.click();
    await liveInvitations.getByRole('button', { name: 'Chấp nhận', exact: true }).click();
    await liveInvitations.waitFor({ state: 'hidden' });
    await liveNotifications.click();
    await page.getByRole('button', { name: /^Tất cả/ }).click();
    await page.getByRole('complementary', { name: 'Danh bạ' }).getByRole('button', { name: /Desktop Peer/ }).click();
    await field('Nhắn tin riêng cho Desktop Peer').waitFor({ state: 'visible' });
    assert.equal(await page.getByText('• Bạn bè', { exact: true }).count(), 0);
    assert.equal(await field('Nhắn tin riêng cho Desktop Peer').evaluate(node => getComputedStyle(node).borderRadius), '6px');
    const snapshot = await request('/bootstrap', 'GET', undefined, peerToken);
    assert(snapshot.friends.some(friend => friend.username === username));
    const dots = state => page.locator(`[data-presence="${state}"]`);
    await dots('offline').first().waitFor();
    const connectPeer = async () => {
      const socket = new WebSocket(api.replace('http:', 'ws:') + '/ws', { headers: { authorization: `Bearer ${peerToken}` } });
      await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
      return socket;
    };
    const firstPeer = await connectPeer();
    let secondPeer;
    try {
      await dots('online').first().waitFor();
      secondPeer = await connectPeer();
      const closed = new Promise(resolve => firstPeer.addEventListener('close', resolve, { once: true }));
      firstPeer.close(); await closed;
      await dots('online').first().waitFor();
      await capture('dm-presence-online');
      const cut = process.env.SPACELESS_VERIFY_CUT_URL;
      if (cut) {
        assert(/^http:\/\/127\.0\.0\.1:\d+\/cut$/.test(cut), 'Use a loopback TCP fault fixture');
        assert.equal((await fetch(cut, { method: 'POST', signal: AbortSignal.timeout(3000) })).status, 204);
        await dots('unknown').first().waitFor({ state: 'attached' });
        await dots('online').first().waitFor({ timeout: 20_000 });
        await field('Nhắn tin riêng cho Desktop Peer').waitFor({ state: 'visible' });
        result.steps.push('Dropped the desktop transport through a loopback fixture: presence became unknown and recovered from the reconnected snapshot.');
      }
      secondPeer.close();
      await dots('offline').first().waitFor();
    } finally { firstPeer.close(); secondPeer?.close(); }
    await breadcrumb().getByRole('button', { name: 'Tổng quan', exact: true }).click();
    const { channel: invitationChannel } = await request('/channels', 'POST', { channel_name: 'QA Notification Invitations' }, peerToken, 201);
    const sendChannelInvitation = () => request(`/channels/${invitationChannel.channel_id}/invitations`, 'POST', { target_user_id: profile.user_id }, peerToken, 201);
    for (const decision of ['Từ chối', 'Chấp nhận']) {
      await sendChannelInvitation();
      await liveNotifications.click();
      await liveInvitations.getByRole('listitem').filter({ hasText: 'QA Notification Invitations' }).getByRole('button', { name: decision, exact: true }).click();
      await liveInvitations.waitFor({ state: 'hidden' });
      assert.equal((await request('/bootstrap', 'GET', undefined, viewerToken)).channels.some(channel => channel.channel_id === invitationChannel.channel_id), decision === 'Chấp nhận');
      await liveNotifications.click();
    }
    await request(`/channels/${invitationChannel.channel_id}`, 'DELETE', undefined, peerToken, 204);
    result.steps.push('Real friend and channel invitation notifications accepted and declined through the backend, with authoritative friend and channel membership checks.');
    const { channel } = await request('/channels', 'POST', { channel_name: 'QA Desktop' }, peerToken, 201);
    const { invite_code } = await request(`/channels/${channel.channel_id}`, 'PATCH', { join_mode: 'PUBLIC_LINK' }, peerToken);
    const { room_id: room } = await request(`/channels/${channel.channel_id}/rooms`, 'POST', { room_name: 'qa-chat', type: 'TEXT', is_private: false }, peerToken, 201);
    await button('Tham gia kênh bằng mã mời').click();
    const recent = page.locator('[data-recent-channels]');
    const inviteField = field('Mã hoặc liên kết mời');
    await inviteField.fill('invalid-lobby-qa-code');
    await button('Vào ngay').click();
    await page.getByRole('dialog').getByRole('alert').waitFor();
    assert.equal(await inviteField.inputValue(), 'invalid-lobby-qa-code');
    await inviteField.fill(`https://example.com/invite/${invite_code}`);
    await button('Vào ngay').click();
    await textVisible('Đã tham gia kênh. Bạn có thể mở kênh từ thanh dock.');
    await button('Đóng').click();
    assert.equal(await recent.getByRole('article').count(), 0, 'Joining alone must not add to recents');
    await button('Tạo kênh').click();
    await field('Tên kênh').fill('Lobby QA B');
    await button('Lưu kênh').click();
    await button('Kênh: QA Desktop').click();
    await button('Kênh: Lobby QA B').click();
    await button('Kênh: QA Desktop').click();
    await page.getByTitle('Quay lại một cấp').click();
    await recent.getByRole('heading', { name: 'Lobby QA B' }).waitFor();
    assert.deepEqual(await recent.getByRole('heading').allTextContents(), ['QA Desktop', 'Lobby QA B']);
    await button('Cài đặt người dùng Desktop QA').click();
    await button('Đăng xuất').click();
    await headingVisible('Đăng nhập không gian trò chuyện nhóm');
    await page.reload();
    await field('Tên đăng nhập').fill(username);
    await field('Mật khẩu').fill(password);
    await button('Đăng nhập SpaceLessApp').click();
    await headingVisible('Tổng quan');
    assert.deepEqual(await recent.getByRole('heading').allTextContents(), ['QA Desktop', 'Lobby QA B']);
    await button('Kênh: QA Desktop').click();
    assert.equal(await page.getByText('Kết nối API', { exact: true }).count(), 0);
    const bell = page.getByTitle('Thông báo', { exact: true });
    assert.equal(await bell.getAttribute('aria-label'), 'Thông báo');
    for (let index = 1; index <= 52; index++) {
      await request(`/rooms/${room}/messages`, 'POST', { client_id: crypto.randomUUID(), content: `Lịch sử TEXT QA ${index}` }, viewerToken, 201);
    }
    await request(`/rooms/${room}/messages`, 'POST', { client_id: crypto.randomUUID(), content: 'Thông báo QA chưa đọc' }, peerToken, 201);
    await page.getByRole('button', { name: 'Thông báo (1 chưa đọc)', exact: true }).waitFor();
    await button('Mở phòng qa-chat').click();
    await textVisible('Thông báo QA chưa đọc');
    await page.getByRole('button', { name: 'Thông báo', exact: true }).waitFor();
    const history = page.locator('[data-chat-history]');
    const waitAtEnd = () => page.waitForFunction(() => {
      const node = document.querySelector('[data-chat-history]');
      return node.scrollTop > 0 && node.scrollHeight - node.clientHeight - node.scrollTop <= 2;
    });
    await waitAtEnd();
    assert.equal(await history.locator('[data-history-message]').count(), 50);
    await history.evaluate(node => { node.scrollTop = 16; });
    await history.getByText('Lịch sử TEXT QA 1', { exact: true }).waitFor({ state: 'attached' });
    assert.equal(await history.locator('[data-history-message]').count(), 53);
    assert(await history.evaluate(node => node.scrollTop > 16), 'Prepending older history must preserve the visible rows');
    await page.getByRole('button', { name: /^Về tin nhắn mới nhất/ }).click();
    await waitAtEnd();
    const prepareScroll = async () => history.evaluate(node => {
      const spacer = document.createElement('div');
      spacer.dataset.qaHistorySpacer = '';
      spacer.style.height = '2000px';
      node.prepend(spacer);
      node.scrollTop = 0;
    });
    const checkScroll = async () => {
      await page.waitForFunction(() => {
        const node = document.querySelector('[data-chat-history]');
        return node.scrollTop > 0 && node.scrollHeight - node.clientHeight - node.scrollTop <= 2 &&
          !document.scrollingElement.scrollTop && !document.querySelector('.desktop-content').scrollTop;
      });
      await history.locator('[data-qa-history-spacer]').evaluate(node => node.remove());
    };
    await prepareScroll();
    await field('Nhắn tin tới #qa-chat').fill('Gửi từ desktop QA');
    await button('Gửi').click();
    await textVisible('Gửi từ desktop QA');
    await checkScroll();
    const { items } = await request(`/rooms/${room}/messages`, 'GET', undefined, peerToken);
    assert.equal(items[0]?.content, 'Gửi từ desktop QA');
    await history.evaluate(node => { node.scrollTop = 300; });
    await page.getByRole('button', { name: 'Về tin nhắn mới nhất', exact: true }).waitFor();
    const readBefore = (await request(`/rooms/${room}/messages?limit=1`, 'GET', undefined, viewerToken)).read_state.find(state => state.user_id === profile.user_id)?.last_read_sequence;
    const newText = await request(`/rooms/${room}/messages`, 'POST', { client_id: crypto.randomUUID(), content: 'Phản hồi qua WebSocket', reply_to: items[0].message_id }, peerToken, 201);
    await textVisible('Phản hồi qua WebSocket');
    const newButton = page.getByRole('button', { name: /Về tin nhắn mới nhất.*Có tin mới/ });
    await newButton.waitFor();
    assert.equal(await history.evaluate(node => node.scrollTop), 300, 'Incoming messages must not jump history to the end');
    assert.equal((await request(`/rooms/${room}/messages?limit=1`, 'GET', undefined, viewerToken)).read_state.find(state => state.user_id === profile.user_id)?.last_read_sequence, readBefore);
    await capture('connected-chat');
    await page.getByTitle('Quay lại một cấp').click();
    await headingVisible('QA Desktop');
    await page.getByTitle('Quay lại một cấp').click();
    await headingVisible('Tổng quan');
    await page.getByTitle('Thông báo', { exact: true }).click();
    await page.getByRole('region', { name: 'Thông báo mới nhất' }).getByRole('button', { name: /Phản hồi qua WebSocket/ }).click();
    await field('Nhắn tin tới #qa-chat').waitFor();
    await waitAtEnd();
    await page.getByRole('button', { name: 'Thông báo', exact: true }).waitFor();
    assert.equal((await request(`/rooms/${room}/messages?limit=1`, 'GET', undefined, viewerToken)).read_state.find(state => state.user_id === profile.user_id)?.last_read_sequence, newText.room_sequence);
    await button('Tin nhắn trực tiếp').click();
    await assertDmHeader();
    const { dms } = await request('/bootstrap', 'GET', undefined, peerToken);
    const paginationDm = dms.find(dm => dm.member_ids.includes(profile.user_id))?.room_id;
    assert(paginationDm, 'The earlier presence check must have opened the DM');
    for (let index = 1; index <= 51; index++) {
      await request(`/rooms/${paginationDm}/messages`, 'POST', { client_id: crypto.randomUUID(), content: `Lịch sử DM QA ${index}` }, viewerToken, 201);
    }
    await page.getByRole('button', { name: /Desktop Peer/ }).first().click();
    await page.locator('button[aria-label="In nghiêng"] svg').waitFor();
    await history.getByText('Lịch sử DM QA 51', { exact: true }).waitFor();
    await waitAtEnd();
    assert.equal(await history.locator('[data-history-message]').count(), 50);
    await history.evaluate(node => { node.scrollTop = 300; });
    await page.getByRole('button', { name: 'Về tin nhắn mới nhất', exact: true }).waitFor();
    await request(`/rooms/${paginationDm}/messages`, 'POST', { client_id: crypto.randomUUID(), content: 'Tin mới khi đọc DM cũ' }, peerToken, 201);
    await newButton.click();
    await waitAtEnd();
    await newButton.waitFor({ state: 'hidden' });
    await prepareScroll();
    await field('Nhắn tin riêng cho Desktop Peer').fill('DM từ desktop QA');
    await button('Gửi').click();
    await textVisible('DM từ desktop QA');
    await checkScroll();
    await capture('direct-message');
    const draft = field('Nhắn tin riêng cho Desktop Peer');
    await draft.fill('Bản nháp QA');
    await draft.click({ button: 'right' });
    await editMenu.waitFor();
    await capture('desktop-edit-menu');
    await page.keyboard.press('Escape');
    await draft.evaluate(node => {
      const range = document.createRange(); range.setStart(node.firstChild, 0); range.setEnd(node.firstChild, 3);
      getSelection().removeAllRanges(); getSelection().addRange(range);
    });
    await draft.press('Shift+F10');
    await editMenu.getByRole('menuitem', { name: /^Cắt/ }).click();
    await page.waitForFunction(() => document.activeElement?.textContent === ' nháp QA');
    await draft.press('Home');
    await draft.press('Shift+F10');
    await editMenu.getByRole('menuitem', { name: /^Dán/ }).click();
    await page.waitForFunction(() => document.activeElement?.textContent === 'Bản nháp QA');
    await draft.press('Control+z');
    assert.equal(await draft.textContent(), ' nháp QA');
    await draft.fill('Bản nháp QA');
    const message = page.locator('[data-message-frame]').filter({ hasText: 'DM từ desktop QA' });
    await message.click({ button: 'right' });
    await page.getByRole('menu', { name: 'Thao tác tin nhắn' }).waitFor();
    assert.equal(await editMenu.count(), 0);
    await page.keyboard.press('Escape');
    const start = await page.evaluate(() => performance.timeOrigin);
    // CDP keyboard input alone does not exercise the host's Windows accelerators.
    for (const onDraft of [true, false]) {
      if (onDraft) await draft.focus();
      else await draft.evaluate(node => node.blur());
      const keyboard = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `$ErrorActionPreference='Stop'; $shell=New-Object -ComObject WScript.Shell; if (-not $shell.AppActivate(${child.pid})) { throw 'Could not activate the QA window' }; Start-Sleep -Milliseconds 200; foreach ($key in '^r','{F5}','^+r','^{F5}','^f','^p','%{LEFT}','%{RIGHT}') { $shell.SendKeys($key); Start-Sleep -Milliseconds 180 }`],
      { windowsHide: true });
      assert.equal(await new Promise((resolve, reject) => { keyboard.once('error', reject); keyboard.once('close', resolve); }), 0);
      assert.equal(await page.evaluate(() => performance.timeOrigin), start, 'Native shortcut reloaded the document');
      assert.equal(await draft.textContent(), 'Bản nháp QA');
    }
    await draft.fill('');
    result.steps.push('Checked custom text and message menus, password exclusions, focus restore and cut/paste/undo; sent Windows reload shortcuts with and without composer focus and retained the DM draft.');
    const formatted = await sendFormattedDm('Desktop Peer');
    const peerDm = (await request('/bootstrap', 'GET', undefined, peerToken)).dms[0].room_id;
    const dmPath = `/rooms/${peerDm}/messages`;
    const stored = (await request(dmPath, 'GET', undefined, peerToken)).items.find(item => item.content.startsWith('**Đậm**'));
    assert(stored?.content.endsWith('🎉'));
    await request(`/rooms/${peerDm}/read-state`, 'PUT', { last_read_sequence: stored.room_sequence }, peerToken);
    await formatted.getByText('✓ Đã xem', { exact: true }).waitFor();
    await request(`${dmPath}/${stored.message_id}/reactions/me`, 'PUT', { reaction_type: '👍' }, peerToken, 204);
    await formatted.getByRole('button', { name: '👍 1', exact: true }).waitFor();
    const menu = page.getByRole('menu', { name: 'Thao tác tin nhắn' });
    const openFormatted = async () => { await formatted.click({ button: 'right' }); await menu.waitFor(); };
    await openFormatted();
    assert.equal(await menu.getByRole('menuitem', { name: 'Ghim tin nhắn' }).count(), 0);
    await menu.getByRole('menuitem', { name: 'Xem biểu cảm' }).click();
    const reactions = page.getByRole('dialog', { name: 'Biểu cảm tin nhắn' });
    await reactions.getByText('Desktop Peer', { exact: false }).waitFor();
    await reactions.getByRole('button', { name: 'Đóng', exact: true }).click();
    await openFormatted();
    await menu.getByRole('menuitem', { name: 'Trả lời', exact: true }).click();
    await draft.fill('Phản hồi DM QA');
    await draft.press('Enter');
    const replied = page.locator('[data-message-frame]').filter({ hasText: 'Phản hồi DM QA' });
    await replied.locator('em').filter({ hasText: 'Nghiêng' }).waitFor();
    await openFormatted();
    await menu.getByRole('menuitem', { name: 'Chuyển tiếp', exact: true }).click();
    const forward = page.getByRole('dialog', { name: 'Chuyển tiếp tới' });
    await forward.locator('code').filter({ hasText: 'Mã' }).waitFor();
    await forward.getByRole('checkbox', { name: 'Chuyển tiếp tới Desktop Peer' }).check();
    await forward.getByRole('button', { name: 'Gửi (1)', exact: true }).click();
    await forward.waitFor({ state: 'hidden' });
    const forwarded = page.locator('[data-message-frame]').filter({ hasText: 'Đã chuyển tiếp' });
    await forwarded.locator('em').filter({ hasText: 'Nghiêng' }).waitFor();
    await draft.fill('Bản nháp độc lập');
    await openFormatted();
    await menu.getByRole('menuitem', { name: 'Sửa tin nhắn' }).click();
    const edit = field('Sửa tin nhắn');
    assert.equal(await edit.locator('strong').innerText(), 'Đậm');
    await edit.click({ button: 'right' });
    await editMenu.waitFor();
    await page.keyboard.press('Escape');
    await edit.press('Shift+F10');
    await editMenu.waitFor();
    await page.keyboard.press('Escape');
    await edit.fill('');
    await edit.fill('Đã sửa DM');
    await edit.evaluate(node => { node.focus(); getSelection().selectAllChildren(node); });
    await page.locator('[data-message-frame]').filter({ has: edit }).getByRole('button', { name: 'In đậm', exact: true }).click();
    assert.equal(await edit.locator('strong').innerText(), 'Đã sửa DM');
    await button('Lưu').click();
    const edited = page.locator('[data-message-frame]').filter({ hasText: 'Đã chỉnh sửa' });
    await edited.locator('strong').filter({ hasText: 'Đã sửa DM' }).waitFor();
    assert.equal(await draft.textContent(), 'Bản nháp độc lập');
    const editedHistory = (await request(dmPath, 'GET', undefined, peerToken)).items.find(item => item.message_id === stored.message_id);
    assert.equal(editedHistory?.content, '**Đã sửa DM**');
    assert.equal(editedHistory?.room_sequence, stored.room_sequence);
    await capture('dm-format-edit');
    await forwarded.click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Xóa tin nhắn' }).click();
    await page.getByRole('alertdialog', { name: 'Xóa tin nhắn?' }).getByRole('button', { name: 'Xóa tin nhắn', exact: true }).click();
    await forwarded.waitFor({ state: 'hidden' });
    await draft.fill('');
    if (process.env.SPACELESS_VERIFY_FILES === '1') {
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMw0Qj4DwAC7AGs0MTr5gAAAABJRU5ErkJggg==', 'base64');
      await field('Đính kèm tệp').setInputFiles([
        { name: 'dm-qa.txt', mimeType: 'text/plain', buffer: Buffer.from('DM QA fixture') },
        { name: 'dm-qa.png', mimeType: 'image/png', buffer: png },
      ]);
      await draft.fill('Tệp DM QA');
      await draft.press('Enter');
      await textVisible('Tệp DM QA');
      const details = button('Thông tin hội thoại');
      await page.waitForFunction(() => !document.querySelector('[data-workspace-content][inert]'));
      await details.click();
      await button('Tệp').waitFor();
      const textFile = page.getByRole('button', { name: /^dm-qa\.txt/ });
      const imageFile = page.getByRole('button', { name: /^dm-qa\.png/ });
      await textFile.nth(1).waitFor();
      await imageFile.nth(1).waitFor();
      assert.equal(await textFile.count(), 2);
      assert.equal(await imageFile.count(), 2);
      await button('Phương tiện').click();
      assert.equal(await textFile.count(), 1);
      assert.equal(await imageFile.count(), 2);
      const download = page.waitForEvent('download');
      await imageFile.first().click();
      assert.equal((await download).suggestedFilename(), 'dm-qa.png');
      await button('Thông tin hội thoại').click();
      result.steps.push('Uploaded two files in one DM, verified Files vs Media and downloaded the image through the authenticated file gateway.');
    }
    result.steps.push('Verified formatting toolbar, URL validation, emoji, rendering/snapshots, read receipt and reaction list using a second account; edited without replacing the draft, forwarded and deleted.');
    await breadcrumb().getByRole('button', { name: 'Tổng quan', exact: true }).click();
    const dmCard = page.getByRole('complementary', { name: 'TIN NHẮN GẦN ĐÂY' }).getByRole('button', { name: /Desktop Peer/ });
    const summary = dmCard.locator('[data-dm-preview]');
    const unread = dmCard.locator('[data-dm-unread]').filter({ hasText: 'Có tin mới' });
    await summary.filter({ hasText: /^Bạn:/ }).waitFor();
    const dmReadSequence = async () => (await request(`${dmPath}?limit=1`, 'GET', undefined, viewerToken)).read_state.find(state => state.user_id === profile.user_id)?.last_read_sequence;
    const notices = () => request('/notifications', 'GET', undefined, viewerToken);
    const unreadBell = count => page.getByRole('button', { name: count ? `Thông báo (${count} chưa đọc)` : 'Thông báo', exact: true });
    const otherNotice = await request(`/rooms/${room}/messages`, 'POST', { client_id: crypto.randomUUID(), content: 'Thông báo TEXT phải giữ nguyên khi đọc DM' }, peerToken, 201);
    const baseline = await notices();
    assert.equal(baseline.items.find(item => item.id === otherNotice.message_id)?.unread, true);
    const beforePreviewRead = await dmReadSequence();
    const fromPeer = await request(dmPath, 'POST', { client_id: crypto.randomUUID(), content: 'Preview nhận khi đang ở Sảnh' }, peerToken, 201);
    await summary.filter({ hasText: 'Desktop Peer: Preview nhận khi đang ở Sảnh' }).waitFor();
    await unread.waitFor();
    await unreadBell(baseline.unread_count + 1).waitFor();
    assert.equal(await dmReadSequence(), beforePreviewRead);
    await capture('lobby-live-dm-unread');
    await request(`${dmPath}/${fromPeer.message_id}`, 'PATCH', { content: 'Preview nhận đã sửa' }, peerToken);
    await summary.filter({ hasText: 'Desktop Peer: Preview nhận đã sửa' }).waitFor();
    await unread.waitFor();
    await dmCard.click();
    await textVisible('Preview nhận đã sửa');
    await waitAtEnd();
    for (let i = 0; i < 40 && (await dmReadSequence()) !== fromPeer.room_sequence; i++) await sleep(100);
    assert.equal(await dmReadSequence(), fromPeer.room_sequence);
    await breadcrumb().getByRole('button', { name: 'Tổng quan', exact: true }).click();
    await summary.filter({ hasText: 'Desktop Peer: Preview nhận đã sửa' }).waitFor();
    await unread.waitFor({ state: 'hidden' });
    await unreadBell(baseline.unread_count).waitFor();
    const readNotices = await notices();
    assert.equal(readNotices.items.find(item => item.id === fromPeer.message_id)?.unread, false);
    assert.equal(readNotices.items.find(item => item.id === otherNotice.message_id)?.unread, true);
    await request(`${dmPath}/${fromPeer.message_id}`, 'DELETE', undefined, peerToken, 204);
    await summary.filter({ hasText: /^Bạn:/ }).waitFor();
    await capture('lobby-live-dm-preview');
    await dmCard.click();
    await draft.waitFor();
    await waitAtEnd();
    result.steps.push('Verified live Lobby preview and bell increment; reading DM clears its badge and bell notice while preserving the unrelated TEXT notice.');
    await request(`/friends/${peer.id}`, 'DELETE', undefined, viewerToken, 204);
    await page.getByText(/DM đang ở chế độ chỉ đọc/).waitFor();
    await textVisible('DM từ desktop QA');
    assert(await field('Nhắn tin riêng cho Desktop Peer').isDisabled());
    assert(await button('In đậm').isDisabled());
    await edited.click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Sao chép nội dung' }).waitFor();
    assert.equal(await menu.getByRole('menuitem', { name: /Sửa tin nhắn|Xóa tin nhắn|Trả lời|Chuyển tiếp/ }).count(), 0);
    await page.keyboard.press('Escape');
    await page.getByTitle('Quay lại một cấp', { exact: true }).click();
    await headingVisible('Bạn bè & Tin nhắn');
    await page.getByRole('button', { name: /Desktop Peer/ }).first().click();
    await textVisible('DM từ desktop QA');
    assert(await field('Nhắn tin riêng cho Desktop Peer').isDisabled());
    await capture('dm-read-only');
    await breadcrumb().getByRole('button', { name: 'Tổng quan', exact: true }).click();
    await headingVisible('Tổng quan');
    assert.deepEqual(await recent.getByRole('heading').allTextContents(), ['QA Desktop', 'Lobby QA B']);
    await button('Cài đặt người dùng Desktop QA').click();
    await button('Đăng xuất').click();
    await headingVisible('Đăng nhập không gian trò chuyện nhóm');
    await field('Tên đăng nhập').fill(peer.username);
    await field('Mật khẩu').fill(password);
    await button('Đăng nhập SpaceLessApp').click();
    await headingVisible('Tổng quan');
    assert.equal(await recent.getByRole('article').count(), 0, 'The second account must not inherit recents');
    await button('Tin nhắn trực tiếp').click();
    await page.getByRole('button', { name: /Desktop QA/ }).first().click();
    const peerEdited = page.locator('[data-message-frame]').filter({ hasText: 'Đã chỉnh sửa' });
    await peerEdited.locator('strong').filter({ hasText: /^Đã sửa DM$/ }).waitFor();
    const peerReply = page.locator('[data-message-frame]').filter({ hasText: 'Phản hồi DM QA' });
    await peerReply.locator('em').filter({ hasText: /^Nghiêng$/ }).waitFor();
    assert.match(await peerReply.innerText(), /🎉/);
    await peerEdited.scrollIntoViewIfNeeded();
    await capture('dm-peer-history');
    await button('Cài đặt người dùng Desktop Peer').click();
    await button('Đăng xuất').click();
    await headingVisible('Đăng nhập không gian trò chuyện nhóm');
    await field('Tên đăng nhập').fill(username);
    await field('Mật khẩu').fill(password);
    await button('Đăng nhập SpaceLessApp').click();
    await headingVisible('Tổng quan');
    await recent.getByRole('heading', { name: 'Lobby QA B' }).waitFor();
    assert.deepEqual(await recent.getByRole('heading').allTextContents(), ['QA Desktop', 'Lobby QA B']);
    await button('Kênh: QA Desktop').click();
    await button('Tùy chọn kênh: QA Desktop').click();
    await button('Rời khỏi kênh').click();
    await button('Rời kênh').click();
    await headingVisible('Tổng quan');
    await button('Kênh: QA Desktop').waitFor({ state: 'hidden' });
    assert.deepEqual(await recent.getByRole('heading').allTextContents(), ['Lobby QA B']);
    const oneDm = page.getByRole('complementary', { name: 'TIN NHẮN GẦN ĐÂY' });
    await oneDm.getByRole('button', { name: /Chỉ đọc$/ }).waitFor();
    assert.equal(await oneDm.getByRole('button').count(), 2, 'Expect one DM and the list action');
    await textVisible('Chưa có bạn bè trong phòng thoại.');
    // Keep the existing named-channel journey, then reproduce the sparse duplicate-name lobby.
    const existing = await page.evaluate(id => JSON.parse(localStorage.getItem(`spaceless.recent-channels.v1:${id}`))[0], profile.user_id);
    await button('Tạo kênh').click();
    await field('Tên kênh').fill('Lobby QA B');
    await button('Lưu kênh').click();
    await headingVisible('Lobby QA B');
    const goBack = page.getByTitle('Quay lại một cấp');
    await goBack.click();
    const cards = recent.getByRole('button', { name: /^Mở kênh Lobby QA B \(#\d+\)$/ });
    const dock = page.locator('[aria-label="Danh sách kênh"]');
    assert.equal(await cards.count(), 2);
    const labels = await cards.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')));
    assert.notEqual(labels[0], labels[1]);
    for (const label of labels) {
      const dockButton = dock.getByRole('button', { name: label.replace('Mở kênh ', 'Kênh: '), exact: true });
      const markColor = mark => mark.locator('span[aria-hidden="true"][style]').first().evaluate(node => getComputedStyle(node).backgroundColor);
      assert.equal(await markColor(dockButton), await markColor(recent.getByRole('button', { name: label, exact: true }).locator('..')));
      await dockButton.click();
      assert.equal(await dockButton.getAttribute('aria-current'), 'location');
      await goBack.click();
      await recent.getByRole('button', { name: label, exact: true }).click();
      assert.equal(await dockButton.getAttribute('aria-current'), 'location');
      await goBack.click();
    }
    assert.equal(await recent.getByText('Mở gần nhất', { exact: true }).count(), 1);
    assert.equal(await recent.getByRole('button').first().getAttribute('aria-label'), labels[1]);
    assert(labels[1].endsWith(`${existing.slice(-6)})`));
    await capture('lobby-orbit-duplicate-names');
    result.steps.push('Verified invite error retains input; joining alone does not add history; A → B → A order, account isolation, restored history and channel removal.');
    result.steps.push('Password login opened the real workspace. The desktop joined a channel, sent a persisted message, received a reply over WebSocket and signed out to Orbit.');
    result.steps.push('Opened and sent a live DM without channel options, returned to the friends list, and used the DM breadcrumb to return to the lobby.');
    result.steps.push('Verified titlebar maximize/restore, live registration, mismatch and duplicate rejection, measured ping and real application version.');
    result.steps.push('Verified centered title, isolated form scrolling, empty DM, shared friend dialog, invitation and retained read-only history.');
    result.steps.push('Verified Orbit notice dismissal and restored focus, lobby copy, cancel/decline/accept, and DM presence on first and last authenticated WebSocket.');
  } else if (feature === 'workspace') {
    if (surface === 'desktop') await page.goto(new URL('/preview', page.url()).href);
    await headingVisible('Tổng quan');
  } else {
    await headingVisible('Đăng nhập không gian trò chuyện nhóm');
  }
  assert(surface === 'web' || new URL(page.url()).hostname === 'tauri.localhost', `Unexpected WebView2 document ${page.url()}`);
  result.steps.push('Doctor saw the expected heading on the owned instance.');
  page.on('request', request => {
    if (['fetch', 'xhr'].includes(request.resourceType()) || !['GET', 'HEAD'].includes(request.method())) {
      const url = new URL(request.url());
      result.network.push({ method: request.method(), path: `${url.origin}${url.pathname}` });
    }
  });
  page.on('websocket', socket => {
    const url = new URL(socket.url());
    result.network.push({ method: 'WebSocket', path: `${url.origin}${url.pathname}` });
  });
  if (['sign-in', 'sign-up', 'recovery'].includes(feature)) {
    await noSampleLink();
    assert(await page.locator('.space-login.app-login-layout').isVisible(), 'The app form should use the redesigned layout');
    result.steps.push('The app opened directly to the redesigned sign-in.');
  }
  if (feature !== 'live') await capture('before');

  if (feature === 'sign-in') {
    assert.equal(await page.locator('.app-login-layout').evaluate(node => getComputedStyle(node).backgroundColor),
      'rgb(30, 30, 46)', 'A fresh profile starts on Catppuccin Mocha');
    if (surface === 'web') {
      const astronaut = page.getByRole('img', { name: /^Phi hành gia SpaceLessApp/ });
      await astronaut.waitFor();
      assert(await astronaut.evaluate(node => node.complete && node.naturalWidth > 0 && new URL(node.src).pathname === '/assets/astronaut.png'));
      const stage = page.locator('.app-login-scene[data-moment-mounted="1"]');
      await stage.waitFor();
      const skip = page.getByRole('link', { name: 'Đến biểu mẫu · Skip to form', exact: true });
      await page.keyboard.press('Tab');
      assert(await skip.evaluate(node => node === document.activeElement));
      await skip.press('Enter');
      await page.waitForFunction(() => document.activeElement?.classList.contains('login-form-inner'));
      await button('Chạy chuyển động').click();
      assert.equal(await page.locator('.login-astronaut').evaluate(node => getComputedStyle(node).animationPlayState), 'running');
      await button('Dừng chuyển động').click();
      assert.equal(await page.locator('.login-astronaut').evaluate(node => getComputedStyle(node).animationName), 'none');
      if (Number(width) >= 1024) {
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await stage.locator('.mo-cs__light').waitFor();
        await page.waitForFunction(() => document.querySelector('.app-login-scene')?.getAttribute('data-motion-playing') === 'true');
        await stage.hover({ position: { x: 40, y: 40 } });
        await page.waitForFunction(() => parseFloat(document.querySelector('.app-login-scene')?.style.getPropertyValue('--mo-x')) < 30);
        await page.emulateMedia({ reducedMotion: 'reduce' });
      }
    }
    if (surface === 'desktop' && process.env.SPACELESS_VERIFY_GOOGLE_AUTH === '1') {
      const availability = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('auth_availability'));
      assert.equal(availability.google, true, 'Release desktop must have a Google Client ID');
      const google = button('Vào SpaceLessApp bằng Google');
      assert(await google.isEnabled(), 'Google sign-in must be enabled');
      result.steps.push('Google auth is available through Tauri and the Google sign-in button is enabled.');
      const googleFrames = new Set();
      for (const [theme, background, googleSurface = 'rgb(19, 19, 20)'] of [
        ['catppuccin', 'rgb(30, 30, 46)'],
        ['rose-pine', 'rgb(25, 23, 36)'],
        ['tokyo-night', 'rgb(26, 27, 38)'],
        ['catppuccin-frappe', 'rgb(48, 52, 70)'],
        ['catppuccin-macchiato', 'rgb(36, 39, 58)'],
        ['catppuccin-latte', 'rgb(239, 241, 245)', 'rgb(255, 255, 255)'],
      ]) {
        await page.evaluate(value => {
          localStorage.setItem('spaceless.personal-preferences.v1', JSON.stringify({ theme: value }));
        }, theme);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => {
          const control = document.querySelector('.google-signin');
          return control && !control.disabled;
        });
        assert.equal(await page.locator('.app-login-layout').evaluate(node => getComputedStyle(node).backgroundColor), background);
        assert.equal(await google.evaluate(node => getComputedStyle(node).backgroundColor), googleSurface, 'Google uses the neutral button surface for the selected color scheme');
        googleFrames.add(await google.evaluate(node => getComputedStyle(node).boxShadow));
        await capture(`theme-${theme}`);
      }
      assert.equal(googleFrames.size, 6, 'The enabled Google button frame follows the saved palette');
      await page.evaluate(() => localStorage.removeItem('spaceless.personal-preferences.v1'));
      result.steps.push('All four Catppuccin palettes, Rosé Pine and Tokyo Night persisted across WebView reloads and styled the enabled Google button.');
    }
    await button('Đăng nhập SpaceLessApp').click();
    await textVisible('Vui lòng nhập tên đăng nhập.');
    await textVisible('Vui lòng nhập mật khẩu.');
    assert(await field('Tên đăng nhập').evaluate(input => input === document.activeElement), 'Username should take focus after empty submit');
    await capture('validation');
    await field('Tên đăng nhập').fill('orbit_probe');
    await field('Mật khẩu').fill('synthetic-password');
    await button('Hiện mật khẩu').click();
    assert.equal(await field('Mật khẩu').getAttribute('type'), 'text');
    await button('Ẩn mật khẩu').click();
    assert.equal(await field('Mật khẩu').getAttribute('type'), 'password');
    if (surface === 'web') {
      await page.getByRole('checkbox', { name: 'Ghi nhớ đăng nhập' }).check();
      await field('Mật khẩu').press('Enter');
      await textVisible('Thông tin đã hợp lệ. Đây là bản xem thử giao diện, chưa kết nối đăng nhập.');
      const dialog = page.getByRole('dialog', { name: 'Thông báo' });
      assert(await button('Đã hiểu').evaluate(node => node === document.activeElement));
      await capture('login-notice');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      await page.waitForFunction(() => document.activeElement?.getAttribute('name') === 'password');
      assert.equal(await field('Mật khẩu').inputValue(), 'synthetic-password');
    }
    result.steps.push('Empty submit focused username, the password toggle worked, and web preview did not pretend to sign in.');
  } else if (feature === 'sign-up') {
    await button('Tạo tài khoản').click();
    await button('Tạo tài khoản').click();
    await textVisible('Vui lòng nhập họ và tên.');
    for (const [label, value] of Object.entries({ 'Tên đăng nhập': 'orbit_probe', 'Họ và tên': 'Orbit Probe',
      Email: 'invalid', 'Số điện thoại': '+84900000000', 'Ngày sinh': '9999-12-31', 'Mật khẩu': 'short' })) {
      await field(label).fill(value);
    }
    await button('Tạo tài khoản').click();
    await textVisible('Vui lòng nhập email hợp lệ, ví dụ ban@example.com.');
    await textVisible('Ngày sinh không thể ở tương lai.');
    await page.getByRole('alert').filter({ hasText: 'Mật khẩu cần có từ 12 đến 128 ký tự.' }).waitFor();
    assert(await field('Email').evaluate(input => input === document.activeElement), 'Email should take focus after invalid submit');
    await capture('validation');
    await field('Email').fill('orbit@example.test');
    await field('Ngày sinh').fill('1990-01-01');
    await field('Mật khẩu').fill('synthetic-password');
    await button('Tạo tài khoản').click();
    await textVisible('Vui lòng xác nhận mật khẩu.');
    await field('Xác nhận mật khẩu').fill('different-password');
    await button('Tạo tài khoản').click();
    await textVisible('Mật khẩu xác nhận không khớp.');
    assert(await field('Xác nhận mật khẩu').evaluate(input => input === document.activeElement));
    if (surface === 'web') {
      await field('Xác nhận mật khẩu').fill('synthetic-password');
      await button('Tạo tài khoản').click();
      await textVisible('Thông tin đã hợp lệ. Đây là bản xem thử, tài khoản chưa được tạo.');
    }
    result.steps.push('Sign-up checked required name, email format, birth date, password length and confirmation. Browser preview did not register.');
  } else if (feature === 'recovery') {
    await button('Quên mật khẩu?').click();
    await field('Email').fill('invalid');
    await button('Gửi yêu cầu khôi phục').click();
    await textVisible('Vui lòng nhập email hợp lệ, ví dụ ban@example.com.');
    await capture('validation');
    await field('Email').fill('orbit@example.test');
    await button('Gửi yêu cầu khôi phục').click();
    await textVisible('Bản xem thử: yêu cầu khôi phục chưa được gửi. Khi kết nối máy chủ, bạn sẽ nhận được email nếu đã đăng ký.');
    await capture('preview');
    await button('Đã hiểu').click();
    await button('Quay lại đăng nhập').click();
    await headingVisible('Đăng nhập không gian trò chuyện nhóm');
    result.steps.push('Recovery rejected invalid email, displayed its unsent status, and returned to sign-in.');
  } else if (feature === 'workspace') {
    await page.getByRole('status').filter({ hasText: 'Không gian mẫu.' }).waitFor();
    const back = page.getByTitle('Quay lại một cấp', { exact: true });
    const joinTrigger = button('Tham gia kênh bằng mã mời');
    const recent = page.locator('[data-recent-channels]');
    assert.equal(await back.count(), 0);
    assert.equal(await recent.getByRole('article').count(), 0);
    assert.equal(await page.getByText(/Chào mừng trở lại/).count(), 0);
    await joinTrigger.click();
    for (const invalid of ['spacelessapp://invite/qa-invite?join=true', `${origin}/not-an-invite`, `${origin}/invite/qa-invite/extra`]) {
      await field('Mã hoặc liên kết mời').fill(invalid);
      await button('Vào ngay').click();
      await textVisible('Mã hoặc liên kết mời chưa hợp lệ. Hãy sao chép mã hoặc liên kết từ người đã mời bạn.');
      const invite = field('Mã hoặc liên kết mời');
      assert.equal(await invite.getAttribute('aria-invalid'), 'true');
      assert(await invite.evaluate(node => document.activeElement === node));
    }
    await field('Mã hoặc liên kết mời').fill(`${origin}/invite/qa-invite`);
    await button('Vào ngay').click();
    await textVisible('Đây là bản xem thử. Không có kênh thật nào được tham gia.');
    await capture('join-channel');
    await page.keyboard.press('Escape');
    assert(await joinTrigger.evaluate(node => document.activeElement === node));
    const dmPanel = page.getByRole('region', { name: 'Tin nhắn trực tiếp', exact: true });
    const viewport = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth }));
    const panel = await dmPanel.boundingBox();
    assert(viewport.scrollWidth <= viewport.width && panel.x >= 0 && panel.x + panel.width <= viewport.width);
    const activityPanel = await page.getByRole('heading', { name: 'Hoạt động bạn bè', exact: true }).boundingBox();
    assert(viewport.width < 1024 ? activityPanel.y > panel.y : activityPanel.x > panel.x + panel.width);
    const channelStrip = page.locator('[aria-label="Danh sách kênh"]');
    if (viewport.width < 768) {
      await channelStrip.evaluate(strip => {
        const spacer = document.createElement('span');
        spacer.style.cssText = 'width: 600px; flex: none';
        strip.append(spacer);
      });
      const before = await joinTrigger.boundingBox();
      const scroll = await channelStrip.evaluate(strip => { strip.scrollLeft = 300; return strip.scrollLeft; });
      assert(scroll > 0);
      const after = await joinTrigger.boundingBox();
      assert(after.x >= 0 && after.x + after.width <= viewport.width && Math.abs(before.x - after.x) < 30);
      await channelStrip.evaluate(strip => { strip.lastElementChild.remove(); strip.scrollLeft = 0; });
    }
    await button('Tin nhắn trực tiếp').click();
    await assertDmHeader();
    await headingVisible('Bạn bè & Tin nhắn');
    await page.getByRole('button', { name: /^Hoàng Đạt/ }).first().click();
    const composer = field('Nhắn tin riêng cho Hoàng Đạt');
    assert.equal(await composer.evaluate(node => node.spellcheck), true);
    const openUserSettings = async () => {
      await button('Cài đặt người dùng Người xem thử').click();
      if (await page.getByRole('button', { name: 'Ngôn ngữ và thời gian', exact: true }).isVisible()) await button('Ngôn ngữ và thời gian').click();
      else await page.getByRole('combobox', { name: 'Danh mục cài đặt', exact: true }).selectOption({ label: 'Ngôn ngữ và thời gian' });
    };
    await openUserSettings();
    await page.getByRole('checkbox', { name: 'Kiểm tra chính tả' }).uncheck();
    await capture('spellcheck-disabled');
    await button('Đóng cài đặt').click();
    assert.equal(await composer.evaluate(node => node.spellcheck), false);
    await openUserSettings();
    assert.equal(await page.getByRole('checkbox', { name: 'Kiểm tra chính tả' }).isChecked(), false);
    await button('Đóng cài đặt').click();
    await page.reload();
    await headingVisible('Tổng quan');
    await button('Tin nhắn trực tiếp').click();
    await page.getByRole('button', { name: /^Hoàng Đạt/ }).first().click();
    assert.equal(await composer.evaluate(node => node.spellcheck), false);
    await openUserSettings();
    await page.getByRole('checkbox', { name: 'Kiểm tra chính tả' }).check();
    await button('Đóng cài đặt').click();
    assert.equal(await composer.evaluate(node => node.spellcheck), true);
    result.steps.push('Spellcheck toggled the real composer immediately and persisted after settings reopen and document reload.');
    await sendFormattedDm('Hoàng Đạt');
    await capture('dm-format-preview');
    await breadcrumb().getByRole('button', { name: 'Tổng quan', exact: true }).click();
    await headingVisible('Tổng quan');
    const notifications = page.getByTitle('Thông báo', { exact: true });
    await notifications.click();
    await textVisible('Thông báo mới nhất');
    const inbox = page.getByRole('region', { name: 'Thông báo mới nhất' });
    const invitations = inbox.getByRole('region', { name: 'Lời mời đang chờ' });
    await capture('notifications-invitations');
    await invitations.getByRole('listitem').filter({ hasText: 'Ngọc Anh' }).getByRole('button', { name: 'Chấp nhận', exact: true }).click();
    await invitations.getByRole('listitem').filter({ hasText: 'Câu lạc bộ thiết kế' }).getByRole('button', { name: 'Từ chối', exact: true }).click();
    assert.equal(await invitations.count(), 0);
    await inbox.getByRole('button', { name: /Hoàng Đạt.*Tin nhắn trực tiếp/ }).click();
    await field('Nhắn tin riêng cho Hoàng Đạt').waitFor();
    await back.click();
    await headingVisible('Bạn bè & Tin nhắn');
    await back.click();
    await headingVisible('Tổng quan');
    await notifications.click();
    await inbox.getByRole('button', { name: /Minh Anh.*#chung/ }).click();
    await field('Nhắn tin tới #chung').waitFor();
    await back.click();
    await headingVisible('Nhóm Đồ Án - UI/UX');
    await back.click();
    await headingVisible('Tổng quan');
    await notifications.click();
    assert.equal(await page.getByText('Thử nhận tin mới', { exact: false }).count(), 0);
    assert.equal(await notifications.getAttribute('aria-label'), 'Thông báo');
    const first = inbox.getByRole('checkbox', { name: /^Chọn thông báo/ }).first();
    await first.focus(); await first.press('Space');
    assert(await first.isChecked());
    await capture('notifications-selected');
    await button('Xóa mục đã chọn (1)').click();
    await inbox.getByRole('checkbox', { name: 'Chọn tất cả' }).check();
    await button('Xóa mục đã chọn (1)').click();
    await textVisible('Tin nhắn và lời mời mới nhất sẽ xuất hiện ở đây.');
    await capture('notifications-empty');
    await notifications.click();
    await button('Kênh: Nhóm Đồ Án - UI/UX').click();
    await headingVisible('Nhóm Đồ Án - UI/UX');
    const channelOptions = button('Tùy chọn kênh: Nhóm Đồ Án - UI/UX');
    await channelOptions.click();
    await button('Mời vào Kênh').click();
    const sharedInvite = await field('Đường dẫn mời vào kênh').inputValue();
    assert.equal(sharedInvite, `${surface === 'web' ? origin : 'https://spaceless.whgaming200.workers.dev'}/invite/ui-ux-k21-992a`);
    if (surface === 'web') {
      const landing = await browser.newPage({ viewport: { width: Number(width), height: 900 } });
      await landing.goto(sharedInvite);
      await landing.getByRole('heading', { name: 'Bạn được mời tham gia kênh' }).waitFor();
      assert.equal(await landing.getByRole('link', { name: 'Mở SpaceLessApp' }).getAttribute('href'), 'spacelessapp://invite/ui-ux-k21-992a');
      const inviteAction = landing.getByRole('link', { name: 'Mở SpaceLessApp' });
      const contrast = await inviteAction.evaluate(node => {
        const style = getComputedStyle(node);
        const luminance = color => color.match(/\d+(?:\.\d+)?/g).slice(0, 3).map(channel => {
          const value = Number(channel) / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        }).reduce((total, channel, index) => total + channel * [0.2126, 0.7152, 0.0722][index], 0);
        const [dark, light] = [luminance(style.color), luminance(style.backgroundColor)].sort((a, b) => a - b);
        return (light + 0.05) / (dark + 0.05);
      });
      assert(contrast >= 4.5, 'Invitation action text meets WCAG AA contrast');
      await landing.screenshot({ path: join(evidence, 'invite-landing.png'), fullPage: true });
      await landing.goto(`${origin}/invite/invalid/extra`);
      await landing.getByRole('heading', { name: 'Liên kết mời không hợp lệ' }).waitFor();
      assert.equal(await landing.getByRole('link', { name: 'Mở SpaceLessApp' }).count(), 0);
      await landing.close();
    }
    await button('Đóng lời mời').click();
    result.steps.push('Pending friend and channel invitation demo actions remove their rows. Shared invitation URL opens an unauthenticated landing page with the real app protocol and rejects malformed codes.');
    await button('Cài đặt kênh').click();
    await headingVisible('Cài đặt kênh');
    await page.getByRole('navigation', { name: 'Mục cài đặt kênh', exact: true }).getByRole('button', { name: 'Thành viên & phân quyền', exact: true }).click();
    await headingVisible('Thành viên & phân quyền');
    await capture('roles');
    await button('Đóng').click();
    await channelOptions.click();
    await button('Mở phòng chung').click();
    await field('Nhắn tin tới #chung').fill('Tin nhắn mẫu trong kênh');
    await button('Gửi').click();
    await page.getByText('Tin nhắn mẫu trong kênh', { exact: true }).scrollIntoViewIfNeeded();
    await capture('channel');
    await back.click();
    await button('Vào phòng thoại Sảnh Chill & Âm nhạc').click();
    await button('Tắt mic').click();
    assert.equal(await button('Tắt mic').getAttribute('aria-pressed'), 'true');
    await button('Camera').click();
    assert.equal(await button('Camera').getAttribute('aria-pressed'), 'true');
    await button('Chia sẻ màn hình').click();
    const picker = page.getByRole('dialog', { name: 'Chia sẻ màn hình' });
    await picker.getByRole('button', { name: surface === 'desktop' ? 'Chia sẻ' : 'Chọn bằng trình duyệt', exact: true }).waitFor();
    await capture('share-picker');
    await picker.getByRole('button', { name: 'Hủy' }).click();
    await button('Tin nhắn trực tiếp').click();
    await assertDmHeader();
    const online = page.getByRole('button', { name: /^Trực tuyến \(/ });
    await online.click();
    assert.equal(await online.getAttribute('aria-pressed'), 'true');
    await page.getByRole('button', { name: /^Hoàng Đạt/ }).first().click();
    await field('Nhắn tin riêng cho Hoàng Đạt').fill('Tin nhắn riêng mẫu');
    await button('Gửi').click();
    await page.getByText('Tin nhắn riêng mẫu', { exact: true }).scrollIntoViewIfNeeded();
    await capture('direct-message');
    await back.click();
    await headingVisible('Bạn bè & Tin nhắn');
    await back.click();
    await headingVisible('Tổng quan');
    await button('Tin nhắn trực tiếp').click();
    await assertDmHeader();
    await button('Kênh: SpaceLess DEV & Backend').click();
    const channelMenu = button('Tùy chọn kênh: SpaceLess DEV & Backend');
    assert.equal(await button('Kênh: SpaceLess DEV & Backend').getAttribute('aria-current'), 'location');
    await channelMenu.click();
    await button('Mời vào Kênh').waitFor();
    await button('Tin nhắn trực tiếp').click();
    await assertDmHeader();
    await back.click();
    await headingVisible('Tổng quan');
    await button('Kênh: Nhóm Đồ Án - UI/UX').click();
    await back.click();
    await headingVisible('Tổng quan');
    assert.deepEqual(await recent.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label'))), ['Mở kênh Nhóm Đồ Án - UI/UX', 'Mở kênh SpaceLess DEV & Backend']);
    assert.equal(await recent.getByText('Mở gần nhất', { exact: true }).count(), 0);
    assert.equal(await dmPanel.getByRole('button', { name: 'Mở tất cả', exact: true }).count(), 1);
    assert.equal(await dmPanel.getByRole('button').count(), 5);
    await dmPanel.getByRole('button', { name: /Hoàng Đạt.*Mình xem được rồi.*Có tin mới/ }).waitFor();
    await dmPanel.getByRole('button', { name: /Minh Anh.*Chỉ đọc/ }).waitFor();
    const card = await recent.getByRole('article').first().boundingBox();
    assert(card.width <= viewport.width, 'Recent channels must stay inside the home layout');
    const finalPanel = await dmPanel.boundingBox();
    const recentColumn = await page.getByRole('region', { name: 'Kênh gần đây', exact: true }).boundingBox();
    if (viewport.width < 740) assert(recentColumn.y >= finalPanel.y + finalPanel.height, 'Stacked home sections must not overlap');
    else assert(recentColumn.x > finalPanel.x + finalPanel.width, 'DM list must remain the primary left column');
    await page.getByRole('button', { name: 'Mở thông báo của Hoàng Đạt' }).waitFor({ state: 'hidden' });
    await capture('lobby-recent');
    if (viewport.width < 740) {
      await dmPanel.getByRole('heading').scrollIntoViewIfNeeded();
      await capture('lobby-recent-dms');
    }
    const cardAction = recent.getByRole('button', { name: 'Mở kênh Nhóm Đồ Án - UI/UX' });
    await page.keyboard.press('Tab');
    await cardAction.focus();
    assert(await cardAction.evaluate(node => node.matches(':focus-visible') && getComputedStyle(node).outlineStyle === 'solid' && parseInt(getComputedStyle(node).outlineOffset, 10) < 0));
    await cardAction.press('Enter');
    await headingVisible('Nhóm Đồ Án - UI/UX');
    await back.click();
    await dmPanel.getByRole('button', { name: 'Mở tất cả', exact: true }).click();
    await headingVisible('Bạn bè & Tin nhắn');
    assert.equal(await field('Nhắn tin riêng cho Hoàng Đạt').count(), 0);
    await back.click();
    await dmPanel.getByRole('button', { name: /^Thu Hà/ }).click();
    await field('Nhắn tin riêng cho Thu Hà').waitFor();
    await button('Tin nhắn trực tiếp').click();
    await breadcrumb().getByRole('button', { name: 'Tổng quan', exact: true }).click();
    await headingVisible('Tổng quan');
    result.steps.push('Opened sample notifications and roles, posted local channel and direct messages, toggled sample voice controls, and opened the screen-source dialog without capturing media.');
    result.steps.push('Verified DM breadcrumb from lobby and channel, channel-specific menus, Back, and direct navigation to the lobby.');
  } else if (feature === 'design') {
    await page.getByRole('button', { name: /^Signal/ }).click();
    await button('Xem trên điện thoại').click();
    assert.equal(await button('Xem trên điện thoại').getAttribute('aria-pressed'), 'true');
    await button('Chọn hướng này').click();
    await textVisible('Đã lưu hướng Signal trên thiết bị này.');
    const downloadEvent = page.waitForEvent('download');
    await button('Tải ghi chú').click();
    const download = await downloadEvent;
    assert.equal(download.suggestedFilename(), 'spaceless-signal.md');
    await download.saveAs(join(evidence, download.suggestedFilename()));
    assert.match(await readFile(join(evidence, download.suggestedFilename()), 'utf8'), /Hướng thiết kế Signal/);
    await capture('selection');
    await page.reload();
    await headingVisible('Signal');
    await page.getByRole('button', { name: /^Orbit/ }).click();
    await field('Tên đăng nhập').fill('orbit_probe');
    await field('Mật khẩu').fill('synthetic-password');
    await button('Đăng nhập SpaceLessApp').click();
    await textVisible('Thông tin đã hợp lệ. Đây là bản xem thử giao diện, chưa kết nối đăng nhập.');
    await capture('embedded-sign-in');
    await button('Đã hiểu').click();
    await page.getByRole('link', { name: 'SpaceLessApp — Trang chọn thiết kế' }).click();
    await headingVisible('Đăng nhập không gian trò chuyện nhóm');
    assert(await page.locator('.space-login.app-login-layout').isVisible(), 'Saving a comparison must leave the production layout active');
    result.steps.push('Signal persisted in /design and exported a note. The embedded form reported disconnected sign-in, and the app form still used Orbit.');
  }
  await capture('after');
  if (surface === 'web') assert.deepEqual(result.network, [], 'Preview must not submit network requests');
  assert.deepEqual(result.pageErrors, []);
  if (feature === 'live') {
    const entries = await page.evaluate(() => Object.entries(localStorage));
    assert(entries.length > 0, 'Channel history must persist in local storage');
    for (const [key, value] of entries) {
      assert.match(key, /^spaceless\.recent-channels\.v1:\d+$/);
      const ids = JSON.parse(value);
      assert(Array.isArray(ids) && ids.every(id => typeof id === 'string' && /^\d+$/.test(id)), 'Only channel IDs can be persisted');
    }
  } else if (feature === 'workspace') {
    assert.deepEqual(await page.evaluate(() => Object.entries(localStorage)), [['spaceless.spellcheck.v1', 'true']], 'Sent preview messages must leave no draft text in storage');
  } else if (feature !== 'design') {
    assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)), [], 'Auth preview must not store credentials or tokens');
  }
} catch (error) {
  failure = error;
  if (page && !page.isClosed() && (surface !== 'desktop' || isSpaceLessPage(page))) await capture('failure').catch(() => {});
} finally {
  try {
    await browser?.close();
  } catch (error) { failure ??= error; }
  try {
    if (child?.pid && child.exitCode === null && child.signalCode === null) child.kill();
    if (exited) await exited;
    if (scratch) {
      const resolved = await realpath(scratch);
      assert.equal(dirname(resolved), await realpath(tmpdir()));
      assert(basename(resolved).startsWith('spaceless-verify-'));
      await rm(resolved, { recursive: true, maxRetries: 12, retryDelay: 250 });
    }
    const response = await fetch(origin + probe, { signal: AbortSignal.timeout(500) }).catch(() => null);
    assert.equal(response, null, 'Verification port remains occupied after cleanup');
    result.cleanup = 'Owned process exited and its port closed.';
  } catch (error) { failure ??= error; }
  await new Promise(resolve => log.end(resolve));
}

await writeFile(join(evidence, 'result.json'), JSON.stringify({ ...result, passed: !failure, error: failure?.message }, null, 2));
if (failure) throw new Error(`Verification failed. Evidence: ${evidence}`, { cause: failure });
await access(join(evidence, 'before.png'));
await access(join(evidence, 'after.png'));
console.log(`PASS ${surface} ${feature}. Evidence: ${evidence}`);
