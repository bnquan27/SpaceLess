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
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${origin}/preview`);
  const openSettings = () => page.getByRole('button', { name: /^Cài đặt người dùng / }).click();
  const section = name => page.getByRole('button', { name, exact: true }).click();
  await openSettings();
  await page.getByRole('heading', { name: 'Thông tin tài khoản', exact: true }).waitFor();
  await section('Hiển thị');
  await page.getByRole('checkbox', { name: 'Tin nhắn gọn hơn', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Chữ trò chuyện lớn', exact: true }).check();
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-chat-condensed') && document.documentElement.hasAttribute('data-chat-large'));
  const preview = page.locator('[aria-label="Xem trước tin nhắn"] .workspace-message-text').first();
  assert.equal(await preview.evaluate(node => getComputedStyle(node).fontSize), '17px');
  assert.equal(await preview.evaluate(node => getComputedStyle(node).paddingTop), '10px');
  await page.screenshot({ path: `${evidence}display-desktop.png` });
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
  assert(await page.getByRole('checkbox', { name: 'Tin nhắn gọn hơn', exact: true }).isChecked());
  assert(await page.getByRole('checkbox', { name: 'Chữ trò chuyện lớn', exact: true }).isChecked());
  await section('Trợ năng');
  assert(await page.getByRole('checkbox', { name: 'Giảm chuyển động', exact: true }).isChecked());
  assert(await page.getByRole('checkbox', { name: 'Tăng tương phản', exact: true }).isChecked());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('combobox', { name: 'Danh mục cài đặt', exact: true }).selectOption('Hiển thị');
  await page.getByRole('heading', { name: 'Bố cục tin nhắn', exact: true }).waitFor();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Settings must fit the mobile viewport.');
  await page.screenshot({ path: `${evidence}display-mobile.png` });
  assert.deepEqual(errors, []);
  await context.close();
  console.log('Personal settings passed. Display CSS, accessibility, reload persistence, unavailable capabilities, shared spellcheck, Escape, and mobile navigation verified.');
} finally { await browser.close(); }
