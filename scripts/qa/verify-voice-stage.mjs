import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.SPACELESS_PLAYWRIGHT || join(root, '.tools/qa/node_modules/playwright'));
const server = await createServer({ configFile: join(root, 'vite.config.ts'), cacheDir: join(root, 'node_modules/.vite-voice-qa'), server: { port: 0, strictPort: false, host: '127.0.0.1', watch: null, hmr: false }, plugins: [{
  name: 'voice-layout-qa',
  configureServer(server) {
    server.middlewares.use('/voice-layout-qa', (_req, res) => {
      res.setHeader('Content-Type', 'text/html');
      res.end('<!doctype html><html><body style="padding:24px"><div id="test-root"></div></body></html>');
    });
  },
  resolveId(id) { if (id === '/voice-layout-imports.js') return '\0voice-layout-imports'; },
  load(id) { if (id === '\0voice-layout-imports') return "export {default as React} from 'react'; export {createRoot} from 'react-dom/client'; export {LocalVideoTrack} from 'livekit-client';"; },
}] });
await server.listen();
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.SPACELESS_QA_CHROMIUM_EXE, args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/voice-layout-qa`);
  await page.evaluate(async () => {
    const refresh = await import('/@react-refresh'); refresh.default.injectIntoGlobalHook(window);
    window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type; window.__vite_plugin_react_preamble_installed__ = true;
    const { React, createRoot, LocalVideoTrack } = await import('/voice-layout-imports.js');
    await import('/index.css');
    const { VoiceStageMedia } = await import('/components/ui/workspace/voice-stage-view.tsx');
    const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 360;
    const context = canvas.getContext('2d'); let frame = 0;
    const paint = setInterval(() => { context.fillStyle = ++frame % 2 ? '#405b56' : '#544765'; context.fillRect(0, 0, 640, 360); }, 30);
    const stream = canvas.captureStream(20);
    const camera = new LocalVideoTrack(stream.getVideoTracks()[0].clone());
    const tracks = [new LocalVideoTrack(stream.getVideoTracks()[0].clone()), new LocalVideoTrack(stream.getVideoTracks()[0].clone())];
    const people = ['Quốc Bảo', 'Minh Anh', 'Minh Anh', 'Thu Hà'].map((name, index) => ({ id: `person-${index}`, name, init: name.slice(0, 2), speaking: index === 0, badge: index === 0 ? 'Đang nói' : 'Đã tắt mic', sub: '', isLocal: index === 0, cameraTrack: null }));
    const shares = tracks.map((videoTrack, index) => ({ participantId: people[index + 1].id, owner: people[index + 1].name, stream: new MediaStream([videoTrack.mediaStreamTrack]), videoTrack, isLocal: false }));
    const root = createRoot(document.querySelector('#test-root'));
    const render = (count, activeShares = [], withCamera = false) => root.render(React.createElement(VoiceStageMedia, { participants: people.slice(0, count).map((person, index) => ({ ...person, cameraTrack: withCamera && index === 0 ? camera : null })), screenShares: activeShares }));
    window.voiceQa = { render, people, shares, tracks, camera, stream, paint, root };
  });
  await mkdir(join(root, 'docs/qa/voice-stage'), { recursive: true });
  for (const width of [1000, 420]) {
    await page.setViewportSize({ width, height: 900 });
    for (const count of [1, 2, 3, 4]) {
      await page.evaluate(count => voiceQa.render(count), count);
      await page.waitForFunction(count => document.querySelectorAll('[data-voice-participant]').length === count, count);
      const boxes = await page.locator('[data-voice-participant]').evaluateAll(tiles => tiles.map(tile => { const { x, y, width, height } = tile.getBoundingClientRect(); return { x, y, width, height }; }));
      assert(boxes.every(box => box.width > box.height), `${width}px: ${count} participant tiles must be rectangular`);
      if (count >= 2) { assert.equal(boxes[0].y, boxes[1].y); assert(boxes[1].x > boxes[0].x); }
      if (count >= 3) assert(boxes[2].y > boxes[0].y);
      if (count === 4) assert.equal(boxes[2].y, boxes[3].y);
      assert.equal(await page.locator('[data-speaking="true"]').count(), 1);
      await page.screenshot({ path: join(root, `docs/qa/voice-stage/gallery-${count}-${width}.png`) });
    }
  }
  await page.setViewportSize({ width: 1000, height: 900 });
  await page.evaluate(() => voiceQa.render(4, voiceQa.shares, true));
  await page.waitForFunction(() => document.querySelectorAll('video').length === 4 && [...document.querySelectorAll('video')].every(video => video.videoWidth === 640));
  assert.equal(await page.locator('[data-voice-participant="person-1"] button[aria-pressed="true"]').count(), 1);
  assert.equal(await page.locator('[data-voice-participant="person-2"] button[aria-pressed="false"]').count(), 1);
  assert.equal(await page.locator('[data-voice-participant] video').evaluateAll(videos => videos.every(video => video.muted)), true);
  await page.locator('[data-voice-participant="person-2"] button').focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => { const video = document.querySelector('section video'); return video?.srcObject?.getVideoTracks()[0] === voiceQa.shares[1].videoTrack.mediaStreamTrack && video.videoWidth === 640 && video.readyState >= 2 && video.currentTime > 0; });
  assert.deepEqual(await page.evaluate(() => voiceQa.tracks.map(track => track.attachedElements.length)), [1, 2]);
  const geometry = await page.evaluate(() => {
    const screen = document.querySelector('section').getBoundingClientRect();
    const tile = document.querySelector('[data-voice-participant]').getBoundingClientRect();
    return { dominant: screen.width > tile.width * 2, below: tile.top >= screen.bottom };
  });
  assert.deepEqual(geometry, { dominant: true, below: true });
  await page.screenshot({ path: join(root, 'docs/qa/voice-stage/multiple-shares.png') });
  await page.evaluate(() => voiceQa.render(4, voiceQa.shares.slice(0, 1), true));
  await page.waitForFunction(() => document.querySelector('section video')?.srcObject?.getVideoTracks()[0] === voiceQa.shares[0].videoTrack.mediaStreamTrack && voiceQa.tracks[1].attachedElements.length === 0);
  await page.evaluate(() => voiceQa.render(4, voiceQa.shares, true));
  await page.waitForFunction(() => voiceQa.tracks[1].attachedElements.length === 1);
  assert.equal(await page.locator('[data-voice-participant="person-1"] button[aria-pressed="true"]').count(), 1);
  await page.evaluate(() => voiceQa.render(4, [], true));
  await page.waitForFunction(() => !document.querySelector('section') && voiceQa.tracks.every(track => track.attachedElements.length === 0));
  assert.equal(await page.locator('video[aria-label="Camera của Quốc Bảo"]').count(), 1);
  await page.evaluate(() => voiceQa.root.render(null));
  await page.waitForFunction(() => voiceQa.camera.attachedElements.length === 0);
  await page.evaluate(() => { voiceQa.camera.stop(); voiceQa.tracks.forEach(track => track.stop()); voiceQa.stream.getTracks().forEach(track => track.stop()); clearInterval(voiceQa.paint); });
  assert.deepEqual(errors, []);
  console.log('Voice stage passed: rectangular 1 to 4 participant layouts at desktop/mobile widths, speaking indicator, live camera, multiple shares with duplicate display names, keyboard selection, muted thumbnails, fallback, restored share, and track cleanup.');
} finally {
  await browser?.close();
  await server.close();
}
