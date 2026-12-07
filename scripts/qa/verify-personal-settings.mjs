import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)(process.env.SPACELESS_PLAYWRIGHT || '../../.tools/qa/node_modules/playwright');
const origin = process.argv[2];
assert(origin && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin), 'Pass the local Vite origin as the first argument.');
const evidence = fileURLToPath(new URL('../../docs/qa/personal-settings/', import.meta.url));
await mkdir(evidence, { recursive: true });
const browser = await chromium.launch({ headless: true, ...(process.env.SPACELESS_BROWSER ? { executablePath: process.env.SPACELESS_BROWSER } : {}) });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const key = 'spaceless.personal-preferences.v1';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ condensed: true }));
  });
  await page.goto(`${origin}/preview`);
  const settingsButton = page.getByRole('button', { name: /^Cài đặt người dùng / });
  const settingsDialog = page.getByRole('dialog', { name: 'Cài đặt người dùng' });
  const settingsHint = page.getByRole('tooltip').filter({ hasText: /^Cài đặt cá nhân$/ });
  const openSettings = () => settingsButton.click();
  async function checkSettingsClosed() {
    await settingsDialog.waitFor({ state: 'hidden' });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert(await settingsButton.evaluate(node => document.activeElement === node), 'Closing settings returns focus to its button');
    assert(await settingsHint.isHidden(), 'Restoring focus after closing settings must not reopen its tooltip');
  }
  await settingsButton.hover();
  await settingsHint.waitFor();
  await openSettings();
  await settingsDialog.getByRole('button', { name: 'Đóng cài đặt' }).click();
  await checkSettingsClosed();
  await settingsButton.hover();
  await settingsHint.waitFor();
  await openSettings();
  await settingsDialog.waitFor();
  await page.keyboard.press('Escape');
  await checkSettingsClosed();
  await page.mouse.move(0, 0);
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await settingsHint.waitFor();
  await page.keyboard.press('Enter');
  await settingsDialog.waitFor();
  await page.keyboard.press('Escape');
  await checkSettingsClosed();

  const section = name => page.getByRole('button', { name, exact: true }).click();
  await openSettings();
  await page.getByRole('heading', { name: 'Thông tin tài khoản', exact: true }).waitFor();
  await section('Hiển thị');
  const themes = page.getByRole('group', { name: 'Màu nền chủ đề' });
  const theme = name => themes.getByRole('radio', { name, exact: true });
  const themeCard = name => theme(name).locator('..');
  const workspace = page.locator('.space-workspace');
  const canvas = () => workspace.evaluate(node => getComputedStyle(node).backgroundColor);
  const login = await context.newPage();
  login.on('pageerror', error => errors.push(error.message));
  await login.goto(origin);
  const loginCanvas = login.locator('.app-login-layout');
  const loginScene = login.locator('.app-login-scene');
  const google = login.getByRole('button', { name: 'Vào SpaceLessApp bằng Google', exact: true });
  const loginColors = new Set();
  const sceneColors = new Set();
  const googleColors = new Set();
  async function checkLoginColors(expectedCanvas) {
    await login.waitForFunction(color => {
      const layout = document.querySelector('.app-login-layout');
      return layout && getComputedStyle(layout).backgroundColor === color;
    }, expectedCanvas);
    loginColors.add(await loginCanvas.evaluate(node => getComputedStyle(node).backgroundColor));
    sceneColors.add(await loginScene.evaluate(node => getComputedStyle(node).backgroundImage));
    googleColors.add(await google.evaluate(node => getComputedStyle(node).backgroundColor));
  }
  assert(await theme('Mocha').isChecked(), 'Existing preferences without a theme default to Mocha');
  assert(await page.getByRole('checkbox', { name: 'Tin nhắn gọn hơn', exact: true }).isChecked(), 'Existing settings survive the theme migration');
  const defaultCanvas = 'rgb(30, 30, 46)';
  assert.equal(await canvas(), defaultCanvas);
  const canvases = new Set([defaultCanvas]);
  await checkLoginColors(defaultCanvas);
  const popup = page.waitForEvent('popup');
  await page.evaluate(() => { window.preferencesPeer = window.open('/preview'); });
  const peer = await popup;
  const showPeerSettings = async () => {
    await peer.getByRole('button', { name: /^Cài đặt người dùng / }).click();
    await peer.getByRole('button', { name: 'Hiển thị', exact: true }).click();
  };
  await showPeerSettings();
  const peerCondensed = peer.getByRole('checkbox', { name: 'Tin nhắn gọn hơn', exact: true });
  assert(await peerCondensed.isChecked());
  assert(await peer.getByRole('radio', { name: 'Mocha', exact: true }).isChecked());
  await page.evaluate(() => {
    // Both writes happen before the second tab receives the first storage event.
    document.querySelector('input[type="radio"][value="catppuccin-latte"]').click();
    window.preferencesPeer.document.querySelector('input[aria-label="Tin nhắn gọn hơn"]').click();
  });
  await peer.waitForFunction(() => document.documentElement.dataset.workspaceTheme === 'catppuccin-latte');
  assert.equal(await peerCondensed.isChecked(), false);
  await peer.reload();
  await showPeerSettings();
  assert(await peer.getByRole('radio', { name: 'Latte', exact: true }).isChecked());
  assert.equal(await peerCondensed.isChecked(), false, 'An independent write in another tab survives reload');
  await peer.close();
  await page.getByRole('checkbox', { name: 'Tin nhắn gọn hơn', exact: true }).check();

  await themeCard('Rêu đêm').click();
  assert.equal(await canvas(), 'rgb(21, 24, 19)');
  canvases.add(await canvas());
  await login.reload();
  await checkLoginColors(await canvas());
  await theme('Rêu đêm').press('ArrowRight');
  assert(await theme('Lam sâu').isChecked(), 'Radio keys switch the active theme');
  canvases.add(await canvas());
  await checkLoginColors(await canvas());
  for (const [name, expectedCanvas] of [
    ['Đồng hun'],
    ['Than chì'],
    ['Rosé Pine', 'rgb(25, 23, 36)'],
    ['Tokyo Night', 'rgb(26, 27, 38)'],
    ['Latte', 'rgb(239, 241, 245)'],
    ['Frappé', 'rgb(48, 52, 70)'],
    ['Macchiato', 'rgb(36, 39, 58)'],
  ]) {
    await themeCard(name).click();
    assert(await theme(name).isChecked());
    const activeCanvas = await canvas();
    if (expectedCanvas) assert.equal(activeCanvas, expectedCanvas, name);
    canvases.add(activeCanvas);
    await checkLoginColors(activeCanvas);
    if (name === 'Latte') {
      assert.equal(await workspace.evaluate(node => getComputedStyle(node).colorScheme), 'light');
      assert.equal(await loginCanvas.evaluate(node => getComputedStyle(node).colorScheme), 'light');
    }
  }
  assert.equal(canvases.size, 10, 'Each palette renders a distinct workspace background');
  assert.equal(loginColors.size, 10, 'Login uses all ten palettes and follows changes from the workspace');
  assert.equal(sceneColors.size, 10, 'The astronaut scene uses all ten palettes');
  assert.equal(googleColors.size, 10, 'The unavailable Google button uses all ten palettes');
  const astronaut = login.getByRole('img', { name: /^Phi hành gia SpaceLessApp/ });
  assert(await astronaut.isVisible());
  assert(await astronaut.evaluate(image => image.complete && image.naturalWidth > 0));
  await themeCard('Frappé').click();
  const chosenCanvas = await canvas();
  await login.reload();
  await checkLoginColors(chosenCanvas);
  assert.equal(await page.getByRole('status').filter({ hasText: 'Đã lưu chủ đề' }).innerText(), 'Đã lưu chủ đề Frappé trên thiết bị này.');
  await page.screenshot({ path: `${evidence}display-desktop.png` });
  await page.getByRole('checkbox', { name: 'Tin nhắn gọn hơn', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Chữ trò chuyện lớn', exact: true }).check();
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-chat-condensed') && document.documentElement.hasAttribute('data-chat-large'));
  const preview = page.locator('[aria-label="Xem trước tin nhắn"] .workspace-message-text').first();
  assert.equal(await preview.evaluate(node => getComputedStyle(node).fontSize), '17px');
  assert.equal(await preview.evaluate(node => getComputedStyle(node).paddingTop), '10px');
  await section('Trợ năng');
  const muted = page.getByRole('dialog').locator('main .text-ui-muted').first();
  const colorChannels = node => getComputedStyle(node).color.match(/\d+(?:\.\d+)?/g).slice(0, 3).map(Number);
  const standardColor = await muted.evaluate(colorChannels);
  await page.getByRole('checkbox', { name: 'Giảm chuyển động', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Tăng tương phản', exact: true }).check();
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-workspace-reduce-motion') && document.documentElement.hasAttribute('data-workspace-high-contrast'));
  const highContrastColor = await muted.evaluate(colorChannels);
  assert(highContrastColor.every((channel, index) => channel > standardColor[index]), 'Muted labels get lighter against the dark settings surface');
  for (const [name, title] of [
    ['Dữ liệu và bảo mật', 'Khả năng hiển thị'],
    ['Thông báo', 'Cách nhận thông báo'],
    ['Giọng nói và video', 'Thiết bị và đầu vào'],
    ['Hệ thống', 'Hành vi ứng dụng'],
  ]) {
    await section(name);
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
    assert.equal(await page.getByRole('checkbox').count(), 0, `${name} must not offer pretend controls`);
  }
  await section('Quyền hạn tin nhắn');
  await page.getByRole('checkbox', { name: 'Kiểm tra chính tả', exact: true }).uncheck();
  await section('Ngôn ngữ và thời gian');
  assert.equal(await page.getByRole('checkbox').isChecked(), false, 'Spellcheck shares the existing preference.');
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('dialog').count(), 0);
  await page.reload();
  await openSettings();
  await section('Hiển thị');
  assert(await theme('Frappé').isChecked(), 'Theme persists across reload');
  assert.equal(await canvas(), chosenCanvas);
  assert(await page.getByRole('checkbox', { name: 'Tin nhắn gọn hơn', exact: true }).isChecked());
  assert(await page.getByRole('checkbox', { name: 'Chữ trò chuyện lớn', exact: true }).isChecked());
  await section('Trợ năng');
  assert(await page.getByRole('checkbox', { name: 'Giảm chuyển động', exact: true }).isChecked());
  assert(await page.getByRole('checkbox', { name: 'Tăng tương phản', exact: true }).isChecked());
  await section('Hiển thị');
  await themeCard('Latte').click();
  assert(await theme('Latte').isChecked());
  const lightContrastColor = await muted.evaluate(colorChannels);
  assert(lightContrastColor.every(channel => channel < 80), 'High contrast darkens secondary text in Latte');
  await page.getByRole('dialog').locator('main').evaluate(node => { node.scrollTop = 0; });
  await page.screenshot({ path: `${evidence}display-latte-desktop.png` });
  await page.keyboard.press('Escape');
  await page.screenshot({ path: `${evidence}workspace-latte.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await openSettings();
  await page.getByRole('combobox', { name: 'Danh mục cài đặt', exact: true }).selectOption('Hiển thị');
  await themes.waitFor();
  const latteOption = themeCard('Latte');
  await latteOption.scrollIntoViewIfNeeded();
  assert(await theme('Latte').isChecked());
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Settings must fit the mobile viewport.');
  await page.screenshot({ path: `${evidence}display-mobile.png` });
  const signedOutCanvas = await canvas();
  await page.getByRole('dialog').getByRole('button', { name: 'Đăng xuất', exact: true }).filter({ visible: true }).click();
  await page.waitForURL(origin + '/');
  const signedOutLogin = page.locator('.app-login-layout');
  await signedOutLogin.waitFor();
  assert.equal(await signedOutLogin.evaluate(node => getComputedStyle(node).backgroundColor), signedOutCanvas, 'The mobile login keeps the theme after sign-out');
  await page.screenshot({ path: `${evidence}login-mobile.png` });
  assert.deepEqual(errors, []);
  await context.close();
  console.log('Personal settings passed. Concurrent edits in different tabs, ten palettes, migration, reload, mobile sign-out, tooltip dismissal, accessibility and spellcheck verified.');
} finally { await browser.close(); }
