import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { chromium } = createRequire(import.meta.url)(process.env.SPACELESS_PLAYWRIGHT || join(root, '.tools/qa/node_modules/playwright'));
const output = join(root, 'docs/qa/workspace-shell');
await mkdir(output, { recursive: true });
const reservation = createServer();
const port = await new Promise(resolve => reservation.listen(0, '127.0.0.1', () => resolve(reservation.address().port)));
await new Promise(resolve => reservation.close(resolve));
const origin = process.env.SPACELESS_QA_ORIGIN || `http://127.0.0.1:${port}`;
const server = process.env.SPACELESS_QA_ORIGIN ? null : spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: root, windowsHide: true, stdio: 'ignore' });
if (server) await new Promise((resolve, reject) => {
  const until = Date.now() + 15000;
  const probe = async () => {
    try { if ((await fetch(origin)).ok) { resolve(); return; } } catch {}
    if (Date.now() > until) { reject(new Error('Vite did not start')); return; }
    setTimeout(probe, 100);
  };
  void probe();
});
const browser = await chromium.launch({ executablePath: process.env.SPACELESS_QA_CHROMIUM_EXE });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const checks = [];
const dock = () => page.getByRole('navigation', { name: 'Điều hướng kênh và tin nhắn', exact: true });
const channelNav = (target = page) => target.getByRole('navigation', { name: 'Điều hướng trong kênh', exact: true });
const memberSidebar = (target = page) => target.getByRole('complementary', { name: 'Thành viên kênh', exact: true });
const roomGroups = [
  { title: 'Phòng Chat', button: 'Tạo phòng chat', room: 'Vào phòng chat chung' },
  { title: 'Phòng Thoại', button: 'Tạo phòng thoại', room: 'Vào phòng thoại Sảnh Chill & Âm nhạc' },
];
const adminActions = ['Cài đặt kênh', 'Quản lý phòng', 'Thành viên & phân quyền'];
const channelAction = (target, name) => target.getByRole('main').getByRole('button', { name, exact: true });
try {
  await page.goto(`${origin}/preview`);
  await page.getByRole('heading', { name: 'Tổng quan', exact: true }).waitFor();
  await page.screenshot({ path: join(output, 'home-desktop.png') });
  const demoVoiceChannel = dock().getByRole('button', { name: /^Kênh: Nhóm Đồ Án/ });
  await demoVoiceChannel.locator('[data-channel-activity="voice"]').waitFor();
  assert.equal(await dock().getByRole('button', { name: /SpaceLess DEV/ }).locator('[data-channel-activity]').count(), 0);
  await demoVoiceChannel.hover();
  await page.getByRole('tooltip').getByRole('list', { name: 'Đang trong phòng thoại' }).getByRole('listitem', { name: 'Thu Hà' }).waitFor();
  await page.screenshot({ path: join(output, 'channel-voice-tooltip.png') });
  for (const width of [1440, 900, 760, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const homeButton = dock().getByRole('button', { name: 'Sảnh chờ', exact: true });
    await dock().getByRole('button', { name: 'Tin nhắn trực tiếp', exact: true }).focus();
    await homeButton.focus();
    await page.getByRole('tooltip').filter({ hasText: 'Tổng quan' }).waitFor();
    const geometry = await page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label="Điều hướng kênh và tin nhắn"]');
      const tip = document.querySelector('[role="tooltip"]');
      const rect = nav.getBoundingClientRect();
      return { bodyWidth: document.documentElement.scrollWidth, width: innerWidth, navBottom: rect.bottom, navTop: rect.top, tipBottom: tip.getBoundingClientRect().bottom };
    });
    assert(geometry.bodyWidth <= geometry.width, `Page overflow at ${width}`);
    assert(geometry.tipBottom <= geometry.navTop, `Tooltip must open above dock at ${width}`);
    assert(geometry.navBottom <= 900 && geometry.navBottom >= 850, `Dock must stay at viewport bottom at ${width}`);
    await dock().getByRole('button', { name: /^Kênh: Nhóm Đồ Án/ }).click();
    await page.getByRole('heading', { name: 'Hồ sơ kênh', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Tùy chọn kênh: Nhóm Đồ Án - UI/UX', exact: true }).click();
    for (const name of ['Mời vào Kênh', 'Cài đặt thông báo', 'Cài đặt bảo mật', 'Rời khỏi kênh', 'Sao chép ID Kênh']) {
      await page.getByRole('button', { name, exact: true }).last().waitFor();
    }
    await page.getByRole('button', { name: 'Tùy chọn kênh: Nhóm Đồ Án - UI/UX', exact: true }).click();
    for (const name of adminActions) {
      await channelAction(page, name).waitFor();
      assert.equal(await channelNav().getByRole('button', { name, exact: true }).count(), 0);
    }
    const profileBounds = await page.getByRole('main').boundingBox();
    const sidebarBounds = await memberSidebar().boundingBox();
    assert(sidebarBounds && sidebarBounds.x >= profileBounds.x + profileBounds.width && sidebarBounds.x + sidebarBounds.width <= width, `Members must stay to the right at ${width}px`);
    await memberSidebar().getByRole('button', { name: 'Nhắn tin với Thu Hà', exact: true }).waitFor();
    const profileOverflow = await page.getByRole('main').evaluate(main => main.scrollWidth > main.clientWidth);
    assert(!profileOverflow, `Channel profile must fit beside the sidebar at ${width}px`);
    await page.screenshot({ path: join(output, `profile-${width}.png`) });
    const profile = channelNav().getByRole('button', { name: 'Hồ sơ kênh', exact: true });
    const textRoom = channelNav().getByRole('button', { name: 'Vào phòng chat thiet-ke-ui-ux', exact: true });
    await textRoom.click();
    const chat = page.getByRole('region', { name: 'Phòng chat', exact: true });
    await chat.getByRole('textbox', { name: 'Nhắn tin tới #thiet-ke-ui-ux', exact: true }).waitFor();
    assert.equal(await textRoom.getAttribute('aria-current'), 'page');
    for (const name of ['Về hồ sơ kênh', 'Mở phòng thoại', 'Danh sách thành viên']) {
      assert.equal(await chat.getByRole('button', { name, exact: true }).count(), 0);
    }
    assert.equal(await chat.getByRole('combobox', { name: 'Phòng chat', exact: true }).count(), 0);
    const leftEdge = await channelNav().evaluate(nav => nav.getBoundingClientRect().right);
    assert(leftEdge <= (await chat.boundingBox()).x, `Channel navigation must remain to the left at ${width}px`);
    const chatBounds = await chat.boundingBox();
    assert((await memberSidebar().boundingBox()).x >= chatBounds.x + chatBounds.width);
    await page.screenshot({ path: join(output, `chat-${width}.png`) });
    await profile.click();
    await page.getByRole('heading', { name: 'Hồ sơ kênh', exact: true }).waitFor();
    await homeButton.click();
    assert.equal(await memberSidebar().count(), 0);
    checks.push(`Dock, channel dropdown, left navigation, right member sidebar and viewport fit at ${width}px`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'Tham gia Phòng Họp Nhóm', exact: true }).click();
  await page.getByRole('heading', { name: 'Phòng Họp Nhóm', exact: true }).waitFor();
  assert.equal(await channelNav().getByRole('button', { name: 'Vào phòng thoại Phòng Họp Nhóm', exact: true }).getAttribute('aria-current'), 'page');
  await page.setViewportSize({ width: 1440, height: 450 });
  await dock().getByRole('button', { name: /^Kênh: Nhóm Đồ Án/ }).click();
  const scrolling = await page.evaluate(() => {
    const rooms = document.querySelector('[data-profile-room-list]');
    const members = document.querySelector('[data-channel-member-list]');
    const roomOverflow = rooms.scrollHeight > rooms.clientHeight;
    const memberOverflow = members.scrollHeight > members.clientHeight;
    rooms.scrollTop = 40;
    return { roomOverflow, memberOverflow, roomScroll: rooms.scrollTop, memberScroll: members.scrollTop };
  });
  assert(scrolling.roomOverflow && scrolling.memberOverflow, 'Both profile lists must scroll on short windows');
  assert(scrolling.roomScroll > 0 && scrolling.memberScroll === 0, 'Room scroll must not move members');
  checks.push('Profile room and member lists scroll independently on a short window');
  await page.setViewportSize({ width: 1440, height: 900 });
  const voiceRoom = channelNav().getByRole('button', { name: 'Vào phòng thoại Sảnh Chill & Âm nhạc', exact: true });
  await voiceRoom.click();
  const switchDialog = page.getByRole('alertdialog', { name: 'Bạn chắc chứ?', exact: true });
  await switchDialog.getByText('Sảnh Chill & Âm nhạc', { exact: true }).waitFor();
  await page.screenshot({ path: join(output, 'voice-switch-confirmation.png') });
  await page.setViewportSize({ width: 390, height: 600 });
  const switchBounds = await switchDialog.boundingBox();
  assert(switchBounds.x >= 0 && switchBounds.x + switchBounds.width <= 390, 'Voice switch dialog fits the narrow viewport');
  await switchDialog.getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 900 });
  checks.push('Voice room switch requests confirmation and fits the narrow viewport');
  assert.equal(await voiceRoom.getAttribute('aria-current'), 'page');
  const voiceStage = page.getByRole('region', { name: 'Phòng đàm thoại', exact: true });
  const chatStage = page.getByRole('region', { name: 'Phòng chat', exact: true });
  const voiceRoster = channelNav().getByRole('list', { name: 'Người trong phòng Sảnh Chill & Âm nhạc', exact: true });
  await voiceStage.waitFor();
  assert.equal(await chatStage.count(), 0);
  assert.equal(await memberSidebar().count(), 0, 'Voice view hides the channel member rail');
  const voiceInvite = voiceStage.getByRole('button', { name: 'Mời vào kênh', exact: true });
  assert.equal((await voiceInvite.innerText()).trim(), '', 'Voice invite action displays only its icon');
  assert.equal(await voiceInvite.locator('svg').count(), 1);
  await voiceStage.getByRole('button', { name: 'Hiện trò chuyện', exact: true }).click();
  const voiceChat = voiceStage.getByRole('complementary', { name: 'Trò chuyện phòng thoại', exact: true });
  const voiceComposer = voiceChat.getByRole('textbox', { name: 'Tin nhắn phòng thoại', exact: true });
  await voiceComposer.fill('Nội dung riêng của phòng thoại');
  await voiceComposer.press('Enter');
  await voiceChat.getByText('Nội dung riêng của phòng thoại', { exact: true }).waitFor();
  assert.deepEqual(await voiceRoster.locator('li > span:last-child').allTextContents(), ['Bot Âm Nhạc', 'Người xem thử (Bạn)', 'Thu Hà']);
  await voiceStage.getByRole('button', { name: 'Tắt mic', exact: true }).click();
  await channelNav().getByRole('button', { name: 'Vào phòng chat chung', exact: true }).click();
  await chatStage.waitFor();
  await memberSidebar().getByRole('button', { name: 'Nhắn tin với Thu Hà', exact: true }).waitFor();
  assert.equal(await chatStage.getByText('Nội dung riêng của phòng thoại', { exact: true }).count(), 0, 'Voice chat does not enter the selected text room');
  assert.equal(await voiceStage.count(), 0);
  assert(await voiceRoom.getAttribute('aria-describedby'));
  await voiceRoster.getByText('Người xem thử (Bạn)', { exact: true }).waitFor();
  await page.screenshot({ path: join(output, 'chat-during-call.png') });
  await voiceRoom.click();
  await voiceStage.waitFor();
  await voiceChat.getByText('Nội dung riêng của phòng thoại', { exact: true }).waitFor();
  await voiceStage.getByRole('button', { name: 'Mở bảng trắng', exact: true }).click();
  const board = voiceStage.getByRole('region', { name: 'Bảng trắng dùng chung', exact: true });
  const draftStroke = async (y = 0.32, height = 0.16) => {
    const canvas = board.locator('canvas.interactive');
    await canvas.waitFor();
    await board.locator('label:has([data-testid="toolbar-freedraw"])').click();
    const bounds = await canvas.boundingBox();
    assert(bounds.width > 100 && bounds.height > 100, 'Shared board has a usable drawing surface');
    const start = { x: bounds.x + bounds.width * 0.5, y: bounds.y + bounds.height * y };
    assert(await canvas.evaluate((node, point) => document.elementFromPoint(point.x, point.y) === node, start),
      'The drawing starts on an unobstructed canvas point');
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width * 0.82, bounds.y + bounds.height * (y + height), { steps: 12 });
    await page.mouse.up();
  };
  await draftStroke();
  await page.waitForFunction(() => document.querySelector('[data-excalidraw-board]')?.getAttribute('data-scene-count') === '1');
  await page.screenshot({ path: join(output, 'voice-whiteboard-desktop.png') });
  for (const viewport of [{ width: 760, height: 500 }, { width: 390, height: 600 }]) {
    await page.setViewportSize(viewport);
    await board.locator('.main-menu-trigger').click();
    const menu = board.locator('.dropdown-menu > .dropdown-menu-container');
    await menu.waitFor();
    const menuBounds = await menu.boundingBox();
    const boardBounds = await board.boundingBox();
    assert(menuBounds.y >= boardBounds.y && menuBounds.y + menuBounds.height <= boardBounds.y + boardBounds.height,
      `Whiteboard menu stays inside the board at ${viewport.width}x${viewport.height}`);
    const items = menu.locator('.dropdown-menu-item-base');
    assert(await items.count() > 1, 'Whiteboard menu exposes its actions');
    const receivesPointer = item => item.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    });
    assert(await receivesPointer(items.first()), 'First whiteboard menu action receives pointer input');
    await page.mouse.move(menuBounds.x + menuBounds.width / 2, menuBounds.y + menuBounds.height / 2);
    await page.mouse.wheel(0, 2000);
    await page.waitForFunction(() => {
      const menu = document.querySelector('[data-excalidraw-board] .dropdown-menu-container');
      return menu.scrollTop >= menu.scrollHeight - menu.clientHeight - 1;
    });
    assert(await receivesPointer(menu.locator('button').last()), 'Last whiteboard menu control receives pointer input after wheel scrolling');
    await page.mouse.wheel(0, -2000);
    await page.waitForFunction(() => document.querySelector('[data-excalidraw-board] .dropdown-menu-container').scrollTop === 0);
    assert(await receivesPointer(items.first()), 'First whiteboard menu action remains reachable after scrolling back');
    await page.screenshot({ path: join(output, `voice-whiteboard-menu-${viewport.width}x${viewport.height}.png`) });
    await board.locator('.main-menu-trigger').click();
    checks.push(`Whiteboard menu fits its panel and wheel scrolling reaches both ends at ${viewport.width}x${viewport.height}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await voiceStage.getByRole('button', { name: 'Mở trò chuyện phòng thoại', exact: true }).click();
  await voiceChat.getByText('Nội dung riêng của phòng thoại', { exact: true }).waitFor();
  assert.equal(await voiceStage.getByRole('button', { name: 'Tắt mic', exact: true }).getAttribute('aria-pressed'), 'true');
  await page.screenshot({ path: join(output, 'voice-chat-desktop.png') });
  checks.push('Voice chat stays separate from text rooms, embedded Excalidraw accepts drawing, member rail hides and mic state persists across navigation');
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 600 }, { width: 390, height: 600 }, { width: 320, height: 450 }]) {
    await page.setViewportSize(viewport);
    const controlGeometry = await page.getByRole('group', { name: 'Điều khiển cuộc gọi', exact: true }).evaluate(group => {
      const bounds = group.getBoundingClientRect();
      const dock = document.querySelector('nav[aria-label="Điều hướng kênh và tin nhắn"]').getBoundingClientRect();
      return { top: bounds.top, bottom: bounds.bottom, dockTop: dock.top };
    });
    assert(controlGeometry.top >= 0 && controlGeometry.bottom <= controlGeometry.dockTop, `Voice controls visible above dock at ${viewport.width}x${viewport.height}`);
    for (const label of ['Tắt mic', 'Chia sẻ màn hình', 'Rời phòng thoại']) {
      assert(await page.getByRole('button', { name: label, exact: true }).evaluate(button => {
        const rect = button.getBoundingClientRect();
        const point = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return rect.width > 0 && rect.height > 0 && button.contains(point);
      }), `${label} must receive pointer input at ${viewport.width}x${viewport.height}`);
    }
    if (viewport.width === 390) {
      await voiceStage.getByRole('button', { name: 'Mở bảng trắng', exact: true }).click();
      await board.waitFor();
      const mobileBoard = await board.boundingBox();
      assert(mobileBoard.x >= 0 && mobileBoard.x + mobileBoard.width <= viewport.width, 'Mobile board fits the voice panel width');
      await draftStroke(0.61, 0.07);
      await page.waitForFunction(() => document.querySelector('[data-excalidraw-board]')?.getAttribute('data-scene-count') === '2');
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Mobile board does not create page overflow');
      await page.screenshot({ path: join(output, 'voice-whiteboard-mobile.png') });
      await voiceStage.getByRole('button', { name: 'Mở trò chuyện phòng thoại', exact: true }).click();
      checks.push('Mobile voice board fits the panel and accepts pointer drawing');
    }
    await page.screenshot({ path: join(output, `voice-controls-${viewport.width}x${viewport.height}.png`) });
    checks.push(`Mic, share and leave controls receive pointer input above dock at ${viewport.width}x${viewport.height}`);
  }
  await dock().getByRole('button', { name: /^Cài đặt người dùng/ }).click();
  await page.getByRole('button', { name: 'Đóng cài đặt', exact: true }).waitFor();
  checks.push('Dock avatar opens existing user settings');
  await page.getByRole('button', { name: 'Đóng cài đặt', exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await channelNav().getByRole('button', { name: 'Hồ sơ kênh', exact: true }).click();

  for (const [index, group] of roomGroups.entries()) {
    const toggle = channelNav().getByRole('button', { name: group.title, exact: true });
    const room = channelNav().getByRole('button', { name: group.room, exact: true });
    const otherRoom = channelNav().getByRole('button', { name: roomGroups[1 - index].room, exact: true });
    await toggle.focus();
    await toggle.press('Enter');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await room.count(), 0);
    await otherRoom.waitFor();
    await channelNav().getByRole('button', { name: group.button, exact: true }).waitFor();
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    await room.waitFor();
  }
  checks.push('Both room groups collapse and reopen independently by keyboard and pointer');

  const createPreviewRoom = async (type, name) => {
    await channelNav().getByRole('button', { name: type, exact: true }).click();
    await page.getByPlaceholder('Nhập tên...', { exact: true }).fill(name);
    await page.getByRole('button', { name: 'Tạo ngay', exact: true }).click();
  };
  await channelNav().getByRole('button', { name: 'Phòng Chat', exact: true }).click();
  await createPreviewRoom('Tạo phòng chat', 'constructor');
  await channelNav().getByRole('button', { name: 'Vào phòng chat constructor', exact: true }).click();
  const newRoomComposer = page.getByRole('textbox', { name: 'Nhắn tin tới #constructor', exact: true });
  await newRoomComposer.fill('Tin trong phòng vừa tạo');
  await newRoomComposer.press('Enter');
  await page.getByText('Tin trong phòng vừa tạo', { exact: true }).waitFor();
  await channelNav().getByRole('button', { name: 'Hồ sơ kênh', exact: true }).click();
  await channelNav().getByRole('button', { name: 'Phòng Thoại', exact: true }).click();
  await createPreviewRoom('Tạo phòng thoại', 'constructor');
  await channelNav().getByRole('button', { name: 'Vào phòng thoại constructor', exact: true }).click();
  await switchDialog.getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await page.getByRole('heading', { name: 'constructor', exact: true }).waitFor();
  checks.push('New preview text and voice rooms open from the sidebar with their own name');

  await channelNav().getByRole('button', { name: 'Hồ sơ kênh', exact: true }).click();
  await memberSidebar().getByRole('button', { name: 'Nhắn tin với Thu Hà', exact: true }).click();
  await page.getByRole('textbox', { name: 'Nhắn tin riêng cho Thu Hà', exact: true }).waitFor();
  assert.equal(await memberSidebar().count(), 0);
  checks.push('Member row opens a DM and the channel sidebar exits with the channel');

  const livePage = await browser.newPage({ userAgent: 'SpaceLess workspace QA', viewport: { width: 900, height: 700 } });
  livePage.on('pageerror', error => errors.push(error.message));
  await livePage.addInitScript(() => {
    const profile = { user_id: '1', username: 'qa', full_name: 'QA', avatar_url: null, email: 'qa@example.test' };
    const member = (id, name) => ({ user_id: id, full_name: name, username: id, avatar_url: null, role: 'MEMBER' });
    const channel = (id, name, role, members = []) => ({ channel_id: id, channel_name: name, role, members });
    const voiceRoom = (id, channelId) => ({ room_id: id, channel_id: channelId, room_name: id, type: 'VOICE', last_message_sequence: '0', last_read_sequence: '0', unread_count: 0 });
    const state = (room_id, user_id, screen_video_sid = null, state = 'CONNECTED') => ({ room_id, user_id, voice_session_id: `${room_id}${user_id}`, screen_video_sid, state });
    const data = { profile, channels: [channel('10', 'Thiết kế', 'CREATOR', [member('2', 'Thu Hà'), member('3', 'Quốc Bảo')]), channel('20', 'Yên tĩnh', 'MODERATOR', [member('2', 'Thu Hà')]), channel('30', 'Tham gia', 'MEMBER')],
      rooms: [voiceRoom('11', '10'), voiceRoom('12', '10'), voiceRoom('21', '20')], voice_states: [state('11', '2')],
      dms: [], friends: [], friend_requests: [], invitations: [], revisions: {} };
    const callbacks = [];
    let socket;
    let index = 0;
    const push = message => callbacks[socket]({ index: index++, message });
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
        if (command === 'workspace_socket_open') { socket = args.events.id; index = 0; push({ kind: 'open' }); return; }
        if (command === 'plugin:event|listen') return 1;
        if (['workspace_socket_close', 'pending_channel_invite', 'plugin:event|unlisten'].includes(command)) return null;
        if (command === 'workspace_request' && args.path === '/bootstrap') return structuredClone(data);
        if (command === 'workspace_request' && args.path === '/notifications') return { items: [], unread_count: 0, through: null };
        if (command === 'workspace_request' && args.method === 'POST' && args.path === '/channels/10/rooms') {
          const { room_name, type, is_private } = args.body;
          if (!room_name || !['TEXT', 'VOICE'].includes(type) || is_private !== false) throw new Error('Invalid room creation payload');
          data.rooms.push({ ...voiceRoom(String(100 + data.rooms.length), '10'), room_name, type });
          return null;
        }
        if (command === 'workspace_request' && args.method === 'PATCH') {
          if (args.path === '/channels/10') Object.assign(data.channels[0], args.body);
          else if (args.path === '/channels/10/rooms/11') Object.assign(data.rooms[0], args.body);
          else if (args.path === '/channels/10/members/2/role') Object.assign(data.channels[0].members[0], args.body);
          else throw new Error(`Unexpected QA PATCH ${args.path}`);
          return null;
        }
        throw new Error(`Unexpected QA command ${command}`);
      },
    };
    window.changeVoiceFixture = mode => {
      data.voice_states = mode === 'alone' ? [state('11', '2')]
        : mode === 'screen' ? [state('11', '2'), state('12', '2'), state('12', '3', 'screen-track'), state('12', '2'), state('12', '1', null, 'PENDING')]
          : [state('11', '2', null, 'PENDING')];
      const room_id = mode === 'empty' ? '11' : '12';
      const type = mode === 'screen' ? 'SCREEN_SHARE_START' : mode === 'alone' ? 'SCREEN_SHARE_STOP' : 'VOICE_STATE_UPDATE';
      const stream = `room:${room_id}`;
      const revision = String(Number(data.revisions[stream] ?? 0) + 1);
      data.revisions[stream] = revision;
      push({ kind: 'event', data: { type, stream, revision, data: { room_id } } });
    };
  });
  await livePage.goto(origin);
  await livePage.getByLabel('Tên đăng nhập', { exact: true }).fill('qa');
  await livePage.getByLabel('Mật khẩu', { exact: true }).fill('local-fixture-password');
  await livePage.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  const active = livePage.getByRole('button', { name: 'Kênh: Thiết kế', exact: true });
  await active.locator('[data-channel-activity="voice"]').waitFor();
  const idle = livePage.getByRole('button', { name: 'Kênh: Yên tĩnh', exact: true });
  assert.equal(await idle.locator('[data-channel-activity]').count(), 0);
  await active.hover();
  const tip = livePage.getByRole('tooltip');
  await tip.getByRole('listitem', { name: 'Thu Hà' }).waitFor();
  await livePage.evaluate(() => changeVoiceFixture('screen'));
  await active.locator('[data-channel-activity="screen"]').waitFor();
  await tip.getByRole('listitem', { name: 'Quốc Bảo' }).waitFor();
  assert.equal(await tip.getByRole('listitem').count(), 2, 'Each connected user appears once across rooms');
  await livePage.screenshot({ path: join(output, 'channel-sharing-tooltip.png') });
  await livePage.evaluate(() => changeVoiceFixture('alone'));
  await active.locator('[data-channel-activity="voice"]').waitFor();
  await tip.getByRole('listitem', { name: 'Quốc Bảo' }).waitFor({ state: 'detached' });
  await livePage.evaluate(() => changeVoiceFixture('empty'));
  await active.locator('[data-channel-activity]').waitFor({ state: 'detached' });
  await tip.getByRole('list').waitFor({ state: 'detached' });
  await tip.getByText('Thiết kế', { exact: true }).waitFor();
  checks.push('Realtime voice badges, screen-share priority, deduplicated avatars and empty-channel tooltip');
  const openAdmin = async name => {
    await channelAction(livePage, name).click();
    await livePage.getByRole('heading', { name, exact: true }).waitFor();
  };
  const closeAdmin = () => livePage.getByRole('button', { name: 'Đóng', exact: true }).click();

  await active.click();
  await livePage.evaluate(() => changeVoiceFixture('screen'));
  const connectedRoster = channelNav(livePage).getByRole('list', { name: 'Người trong phòng 12', exact: true });
  await connectedRoster.waitFor();
  assert.deepEqual(await connectedRoster.locator('li > span:last-child').allTextContents(), ['Quốc Bảo', 'Thu Hà']);
  await livePage.evaluate(() => changeVoiceFixture('alone'));
  await connectedRoster.waitFor({ state: 'detached' });
  await memberSidebar(livePage).getByRole('button', { name: 'Nhắn tin với Quốc Bảo', exact: true }).waitFor();
  for (const group of roomGroups) await channelNav(livePage).getByRole('button', { name: group.button, exact: true }).waitFor();
  for (const name of adminActions) await channelAction(livePage, name).waitFor();
  await openAdmin(adminActions[0]);
  await livePage.getByLabel('Tên kênh', { exact: true }).fill('Nhóm thiết kế');
  await livePage.getByRole('button', { name: 'Lưu cài đặt', exact: true }).click();
  await livePage.getByText('Đã lưu thay đổi.', { exact: true }).waitFor();
  await closeAdmin();
  await livePage.getByRole('heading', { name: 'Nhóm thiết kế', exact: true }).waitFor();

  await openAdmin(adminActions[1]);
  await livePage.getByLabel('Tên phòng 11', { exact: true }).fill('Studio thiết kế');
  await livePage.getByRole('button', { name: 'Lưu tên', exact: true }).first().click();
  await livePage.getByLabel('Tên phòng Studio thiết kế', { exact: true }).waitFor();
  await closeAdmin();
  await channelNav(livePage).getByRole('button', { name: 'Vào phòng thoại Studio thiết kế', exact: true }).waitFor();

  await openAdmin(adminActions[2]);
  const memberRole = livePage.getByLabel('Vai trò của Thu Hà', { exact: true });
  await memberRole.selectOption('MODERATOR');
  await livePage.getByRole('button', { name: 'Lưu vai trò', exact: true }).first().click();
  await livePage.getByText('Đã lưu thay đổi.', { exact: true }).waitFor();
  await closeAdmin();
  await openAdmin(adminActions[2]);
  assert.equal(await memberRole.inputValue(), 'MODERATOR');
  await closeAdmin();

  for (const { button, roomLabel, instanceName } of [
    { button: 'Tạo phòng chat', roomLabel: 'Vào phòng chat', instanceName: 'Thảo luận mới' },
    { button: 'Tạo phòng thoại', roomLabel: 'Vào phòng thoại', instanceName: 'Studio mới' },
  ]) {
    await channelNav(livePage).getByRole('button', { name: button, exact: true }).click();
    const dialog = livePage.getByRole('dialog', { name: button, exact: true });
    await dialog.getByPlaceholder('Nhập tên...', { exact: true }).fill(instanceName);
    await dialog.getByRole('button', { name: 'Tạo ngay', exact: true }).click();
    await channelNav(livePage).getByRole('button', { name: roomLabel + ' ' + instanceName, exact: true }).waitFor();
  }
  checks.push('Sidebar creates text and voice rooms with the existing channel API and refreshes the room lists');

  await idle.click();
  await memberSidebar(livePage).getByRole('button', { name: 'Nhắn tin với Thu Hà', exact: true }).waitFor();
  assert.equal(await memberSidebar(livePage).getByRole('button', { name: 'Nhắn tin với Quốc Bảo', exact: true }).count(), 0);
  for (const group of roomGroups) await channelNav(livePage).getByRole('button', { name: group.button, exact: true }).waitFor();
  for (const name of adminActions) await channelAction(livePage, name).waitFor();
  await openAdmin(adminActions[2]);
  await livePage.getByText('Thu Hà', { exact: true }).last().waitFor();
  assert.equal(await livePage.getByLabel('Vai trò của Thu Hà', { exact: true }).count(), 0);
  await closeAdmin();

  await livePage.getByRole('button', { name: 'Kênh: Tham gia', exact: true }).click();
  await livePage.getByRole('heading', { name: 'Tham gia', exact: true }).waitFor();
  for (const name of adminActions) assert.equal(await channelAction(livePage, name).count(), 0);
  for (const group of roomGroups) {
    assert.equal(await channelNav(livePage).getByRole('button', { name: group.button, exact: true }).count(), 0);
    await channelNav(livePage).getByRole('button', { name: group.title, exact: true }).waitFor();
  }
  await channelNav(livePage).getByRole('button', { name: 'Hồ sơ kênh', exact: true }).waitFor();
  checks.push('Owner and moderator see overview administration, only owner can change roles, and member sees no admin actions');
  checks.push('Backend-mode settings, room rename and role changes refresh the real channel views through the IPC contract');
  await livePage.close();

  assert.deepEqual(errors, []);
  await writeFile(join(output, 'result.json'), JSON.stringify({ checks, pageErrors: errors }, null, 2));
  console.log(JSON.stringify({ checks, output }, null, 2));
} catch (error) {
  await page.screenshot({ path: join(output, 'failure.png') });
  console.error(JSON.stringify({ errors, text: await page.locator('body').innerText() }, null, 2));
  throw error;
} finally { await browser.close(); server?.kill(); }
