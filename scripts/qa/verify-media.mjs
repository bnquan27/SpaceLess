import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'vite';
const root = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.SPACELESS_PLAYWRIGHT || join(root, '.tools/qa/node_modules/playwright'));
const server = await createServer({ configFile: join(root, 'vite.config.ts'), server: { port: 0, strictPort: false, host: '127.0.0.1' }, plugins: [{
  name: 'media-qa-imports',
  configureServer(server) { server.middlewares.use('/media-qa', (req, res, next) => {
    if (req.url !== '/' && req.url !== '') { next(); return; }
    res.setHeader('Content-Type', 'text/html');
    res.end('<!doctype html><html><body><div id="test-root"></div></body></html>');
  }); },
  resolveId(id) { if (id === '/media-qa-imports.js') return '\0media-qa-imports'; },
  load(id) { if (id === '\0media-qa-imports') return "export {default as React} from 'react'; export {createRoot} from 'react-dom/client'; export {LocalVideoTrack,RemoteVideoTrack,Room,RoomEvent,Track} from 'livekit-client';"; },
}] });
await server.listen();
let browser;
try {
  const address = server.httpServer.address();
  browser = await chromium.launch({ executablePath: process.env.SPACELESS_QA_CHROMIUM_EXE, args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1000, height: 760 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${address.port}/media-qa`);
  await page.evaluate(async () => {
    const refresh = await import('/@react-refresh'); refresh.default.injectIntoGlobalHook(window);
    window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type; window.__vite_plugin_react_preamble_installed__ = true;
    const { React, createRoot, LocalVideoTrack, RemoteVideoTrack } = await import('/media-qa-imports.js');
    await import('/index.css');
    const { CameraVideo } = await import('/components/ui/workspace/camera-video.tsx');
    const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 180;
    const ctx = canvas.getContext('2d'); let frame = 0;
    const paint = setInterval(() => { ctx.fillStyle = ++frame % 2 ? 'red' : 'green'; ctx.fillRect(0, 0, 320, 180); }, 30);
    const stream = canvas.captureStream(20);
    const local = new LocalVideoTrack(stream.getVideoTracks()[0]);
    const peer = new RTCPeerConnection();
    const remote = new RemoteVideoTrack(stream.getVideoTracks()[0].clone(), 'remote-camera-test', peer.addTransceiver('video').receiver, { pixelDensity: 1 });
    const root = createRoot(document.querySelector('#test-root'));
    root.render(React.createElement('div', null,
      React.createElement(CameraVideo, { track: local, name: 'Local test camera', isLocal: true }),
      React.createElement(CameraVideo, { track: remote, name: 'Remote test camera', isLocal: false })));
    window.mediaQa = { root, local, remote, peer, paint, stream, React };
  });
  await page.waitForFunction(() => [...document.querySelectorAll('video')].length === 2 && [...document.querySelectorAll('video')].every(video => video.videoWidth === 320 && video.readyState >= 2));
  const rendered = await page.evaluate(() => ({ local: mediaQa.local.attachedElements.length, remote: mediaQa.remote.attachedElements.length, muted: [...document.querySelectorAll('video')].every(video => video.muted), mirror: document.querySelector('video').classList.contains('-scale-x-100') }));
  assert.deepEqual(rendered, { local: 1, remote: 1, muted: true, mirror: true });
  await page.evaluate(() => mediaQa.root.render(null));
  await page.waitForFunction(() => mediaQa.local.attachedElements.length === 0 && mediaQa.remote.attachedElements.length === 0 && !document.querySelector('video'));
  await page.evaluate(async () => {
    const { ShareVideo } = await import('/components/ui/workspace/share-video.tsx');
    mediaQa.root.render(mediaQa.React.createElement(ShareVideo, { share: { owner: 'Remote test screen', stream: new MediaStream([mediaQa.remote.mediaStreamTrack]), isLocal: false, videoTrack: mediaQa.remote } }));
  });
  await page.waitForFunction(() => mediaQa.remote.attachedElements.length === 1 && document.querySelector('video')?.videoWidth === 320);
  await page.evaluate(() => mediaQa.root.render(null));
  await page.waitForFunction(() => mediaQa.remote.attachedElements.length === 0 && !document.querySelector('video'));
  await page.evaluate(() => { mediaQa.local.stop(); mediaQa.remote.stop(); mediaQa.peer.close(); clearInterval(mediaQa.paint); });
  const speech = await page.evaluate(async () => {
    const { observeLocalSpeech } = await import('/lib/local-speaking.ts');
    const audio = new AudioContext(); const oscillator = audio.createOscillator(); const gain = audio.createGain(); const output = audio.createMediaStreamDestination();
    oscillator.connect(gain); gain.connect(output); gain.gain.value = 0; oscillator.start(); await audio.resume();
    const changes = []; const stop = observeLocalSpeech(output.stream.getAudioTracks()[0], value => changes.push(value), () => changes.push('unavailable'));
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    await wait(250); const quiet = changes.length;
    gain.gain.value = 0.2; await wait(250); const speaking = changes.at(-1);
    gain.gain.value = 0; await wait(350); const silent = changes.at(-1);
    stop(); const count = changes.length; gain.gain.value = 0.2; await wait(250);
    oscillator.stop(); output.stream.getTracks().forEach(track => track.stop()); await audio.close();
    return { quiet, speaking, silent, stopped: changes.length === count };
  });
  assert.deepEqual(speech, { quiet: 0, speaking: true, silent: false, stopped: true });
  await page.evaluate(async () => {
    const { SharePicker } = await import('/components/ui/workspace/share-picker.tsx');
    const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 180; const ctx = canvas.getContext('2d'); ctx.fillStyle = 'purple'; ctx.fillRect(0,0,320,180);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg')); const bytes = await blob.arrayBuffer();
    window.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      mediaQa.calls.push({command,args});
      if (command === 'screen_capture_sources') return [{ id: 'window-test', name: 'QA window', kind: 'window' }, { id: 'monitor-test', name: 'QA monitor', kind: 'monitor' }, ...Array.from({ length: mediaQa.extraWindows || 0 }, (_, i) => ({ id: `extra-${i}`, name: `QA extra ${i}`, kind: 'window' }))];
      if (command === 'screen_capture_start') { if (mediaQa.delayStart) await new Promise(resolve => setTimeout(resolve, 200)); return 1; }
      if (command === 'screen_capture_thumbnail' && mediaQa.queuedPreviews) return new Promise(resolve => mediaQa.queuedPreviews.push(() => resolve(bytes)));
      if (command === 'screen_capture_thumbnail' && mediaQa.holdPreview) return new Promise(resolve => { mediaQa.releasePreview = () => resolve(bytes); });
      if (command === 'screen_capture_thumbnail' && mediaQa.failPreview) throw new Error('Preview unavailable');
      if (command === 'screen_capture_frame' && mediaQa.emptyFirstFrame) { mediaQa.emptyFirstFrame = false; return new ArrayBuffer(0); }
      if (command === 'screen_capture_frame' && mediaQa.staticFrame && mediaQa.firstFrameSent) return new ArrayBuffer(0);
      if (command === 'screen_capture_frame') mediaQa.firstFrameSent = true;
      if (command === 'screen_capture_frame' || command === 'screen_capture_thumbnail') return bytes;
      if (command === 'screen_capture_stop') return;
      throw new Error(command);
    } };
    window.__TAURI__ = {};
    window.isTauri = true;
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: window.__TAURI_INTERNALS__, configurable: true });
    navigator.mediaDevices.getDisplayMedia = async () => { throw new Error('Native picker must not call getDisplayMedia'); };
    mediaQa.calls = [];
    mediaQa.showPicker = () => mediaQa.root.render(mediaQa.React.createElement(SharePicker, { onClose: () => mediaQa.root.render(null), onShareStarted: async (stream, signal) => {
      mediaQa.framesBeforeHandoff = mediaQa.calls.filter(call => call.command === 'screen_capture_frame').length;
      if (mediaQa.holdPublish) await new Promise((resolve, reject) => { mediaQa.finishPublish = resolve; mediaQa.denyPublish = () => reject(new Error('Máy chủ media từ chối lượt thử.')); });
      signal.throwIfAborted();
      mediaQa.shared = stream;
    } }));
    mediaQa.showPicker();
  });
  await page.getByRole('button', { name: 'QA window' }).click();
  await mkdir(join(root, 'docs/qa/media'), { recursive: true });
  await page.screenshot({ path: join(root, 'docs/qa/media/native-picker.png') });
  await page.getByRole('button', { name: 'Chia sẻ', exact: true }).click();
  await page.waitForFunction(() => mediaQa.shared?.getVideoTracks()[0]?.readyState === 'live');
  assert.equal(await page.evaluate(() => mediaQa.calls.find(call => call.command === 'screen_capture_start').args.sourceId), 'window-test');
  await page.evaluate(() => mediaQa.shared.getTracks().forEach(track => track.stop()));
  await page.waitForFunction(() => mediaQa.calls.some(call => call.command === 'screen_capture_stop'));
  await page.evaluate(() => { mediaQa.calls = []; mediaQa.shared = null; mediaQa.delayStart = true; mediaQa.showPicker(); });
  await page.getByRole('button', { name: 'QA window' }).click();
  await page.getByRole('button', { name: 'Chia sẻ', exact: true }).click();
  await page.getByRole('button', { name: 'Hủy', exact: true }).click();
  await page.waitForFunction(() => mediaQa.calls.some(call => call.command === 'screen_capture_stop'));
  assert.equal(await page.evaluate(() => mediaQa.shared), null);
  await page.evaluate(() => { Object.assign(mediaQa, { calls: [], holdPreview: true, emptyFirstFrame: true, delayStart: false, firstFrameSent: false, staticFrame: true }); mediaQa.showPicker(); });
  await page.getByRole('button', { name: 'QA window' }).click();
  await page.getByRole('button', { name: 'Chia sẻ', exact: true }).click();
  await page.waitForFunction(() => mediaQa.shared?.getVideoTracks()[0]?.readyState === 'live');
  assert(await page.evaluate(() => mediaQa.framesBeforeHandoff >= 2), 'The picker must hand off only after drawing a real frame even when the thumbnail is pending');
  await page.evaluate(() => { const video = document.createElement('video'); video.muted = true; video.srcObject = mediaQa.shared; document.body.append(video); mediaQa.staticVideo = video; void video.play(); });
  await page.waitForFunction(() => mediaQa.staticVideo.readyState >= 2 && mediaQa.staticVideo.videoWidth === 320);
  assert(await page.evaluate(() => {
    const canvas = document.createElement('canvas'); const ctx = canvas.getContext('2d');
    ctx.drawImage(mediaQa.staticVideo, 0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return r > 90 && b > 90 && g < 35;
  }), 'A window with one static frame is visible in the video track');
  await page.evaluate(() => { mediaQa.releasePreview?.(); mediaQa.shared.getTracks().forEach(track => track.stop()); mediaQa.staticVideo.remove(); });

  await page.evaluate(() => { Object.assign(mediaQa, { calls: [], shared: null, holdPreview: false, staticFrame: false, failPreview: true, holdPublish: true }); mediaQa.showPicker(); });
  await page.getByText('Không có ảnh xem trước').waitFor();
  await page.getByRole('button', { name: 'QA window' }).click();
  await page.getByRole('button', { name: 'Chia sẻ', exact: true }).click();
  await page.getByText('Đang kết nối luồng chia sẻ với phòng thoại…').waitFor();
  assert.equal(await page.evaluate(() => mediaQa.shared), null);
  await page.evaluate(() => mediaQa.denyPublish());
  await page.getByRole('alert').getByText('Máy chủ media từ chối lượt thử.').waitFor();
  await page.waitForFunction(() => mediaQa.calls.some(call => call.command === 'screen_capture_stop'));
  await page.getByRole('button', { name: 'Chia sẻ', exact: true }).click();
  await page.getByText('Đang kết nối luồng chia sẻ với phòng thoại…').waitFor();
  await page.evaluate(() => mediaQa.finishPublish());
  await page.getByRole('dialog', { name: 'Chia sẻ màn hình' }).waitFor({ state: 'hidden' });
  assert(await page.evaluate(() => mediaQa.shared.getVideoTracks()[0].readyState === 'live'));
  await page.evaluate(() => mediaQa.shared.getTracks().forEach(track => track.stop()));

  await page.evaluate(() => { Object.assign(mediaQa, { calls: [], extraWindows: 6, queuedPreviews: [] }); mediaQa.showPicker(); });
  await page.waitForFunction(() => mediaQa.queuedPreviews.length >= 2);
  assert.equal(await page.evaluate(() => mediaQa.queuedPreviews.length), 2);
  await page.getByRole('button', { name: 'Toàn màn hình', exact: true }).click();
  await page.getByRole('button', { name: 'QA monitor' }).waitFor();
  await page.evaluate(() => mediaQa.queuedPreviews.shift()());
  await page.waitForFunction(() => mediaQa.calls.some(call => call.command === 'screen_capture_thumbnail' && call.args.sourceId === 'monitor-test'));
  assert.deepEqual(await page.evaluate(() => mediaQa.calls.filter(call => call.command === 'screen_capture_thumbnail').map(call => call.args.sourceId)), ['window-test', 'extra-0', 'monitor-test']);
  await page.getByRole('button', { name: 'Hủy', exact: true }).click();
  await page.evaluate(() => { mediaQa.queuedPreviews.forEach(release => release()); mediaQa.queuedPreviews = null; mediaQa.extraWindows = 0; });

  let livekit;
  if (process.env.SPACELESS_QA_SCREEN_LIVEKIT === '1') {
    const settings = await readFile(join(root, '.env.staging.local'), 'utf8');
    const setting = name => process.env[name] || settings.match(new RegExp(`^${name}=(.*)$`, 'm'))?.[1].trim().replace(/^(['"])(.*)\1$/, '$2');
    const url = new URL(setting('LIVEKIT_URL'));
    const issuer = setting('LIVEKIT_API_KEY');
    const secret = setting('LIVEKIT_API_SECRET');
    assert(url.protocol === 'wss:' && url.hostname.endsWith('.livekit.cloud') && !url.username && !url.password && !url.search && !url.hash);
    assert(issuer && secret, 'LiveKit QA credentials are missing');
    const room = `spaceless-screen-qa-${randomUUID()}`;
    const sign = (identity, publish) => {
      const now = Math.floor(Date.now() / 1000);
      const claims = { iss: issuer, sub: identity, nbf: now - 10, exp: now + 180, video: { room, roomJoin: true, canPublish: publish, canSubscribe: !publish, canPublishSources: publish ? ['screen_share'] : [] } };
      const signed = [JSON.stringify({ alg: 'HS256', typ: 'JWT' }), JSON.stringify(claims)].map(value => Buffer.from(value).toString('base64url')).join('.');
      return `${signed}.${createHmac('sha256', secret).update(signed).digest('base64url')}`;
    };
    await page.evaluate(async ({ url, publisher, viewer }) => {
      const { Room, RoomEvent, Track, React } = await import('/media-qa-imports.js');
      const { SharePicker } = await import('/components/ui/workspace/share-picker.tsx');
      const { useBackendVoice } = await import('/lib/use-backend-voice.ts');
      const receiving = new Room();
      const video = document.createElement('video'); video.muted = true;
      document.body.append(video);
      mediaQa.remoteVideo = video;
      mediaQa.receiving = receiving;
      mediaQa.remoteTracks = 0;
      mediaQa.remoteStops = 0;
      receiving.on(RoomEvent.TrackSubscribed, (track, publication) => {
        if (publication.source === Track.Source.ScreenShare) { mediaQa.remoteTracks++; track.attach(video); }
      });
      receiving.on(RoomEvent.TrackUnsubscribed, (track, publication) => {
        if (publication.source === Track.Source.ScreenShare) { mediaQa.remoteStops++; track.detach(video); }
      });
      await receiving.connect(url, viewer);
      const api = { request: async (_, method) => method === 'POST' ? { livekit_url: url, livekit_token: publisher, voice_session_id: 'publisher' } : undefined };
      const subscribe = () => () => {};
      const data = { profile: { full_name: 'Publisher QA' }, friends: [], channels: [], voice_states: [] };
      function Publisher() {
        const voice = useBackendVoice(api, data, subscribe, error => { mediaQa.voiceError = String(error); });
        const [open, setOpen] = React.useState(false);
        mediaQa.voice = voice;
        mediaQa.openLiveKitPicker = () => setOpen(true);
        return open ? React.createElement(SharePicker, { onClose: () => setOpen(false), onShareStarted: voice.publishScreen }) : null;
      }
      Object.assign(mediaQa, { holdPreview: false, failPreview: true, holdPublish: false, staticFrame: true });
      mediaQa.root.render(React.createElement(Publisher));
    }, { url: url.href, publisher: sign('publisher', true), viewer: sign('viewer', false) });
    try {
      await page.waitForFunction(() => mediaQa.voice);
      await page.evaluate(() => mediaQa.voice.join('qa-voice'));
      await page.waitForFunction(() => mediaQa.voice.connected || mediaQa.voiceError);
      assert.equal(await page.evaluate(() => mediaQa.voice.connected), true, 'Could not join the isolated LiveKit QA room');
      for (let round = 1; round <= 5; round++) {
        await page.evaluate(() => { mediaQa.firstFrameSent = false; mediaQa.openLiveKitPicker(); });
        await page.getByRole('button', { name: 'QA window' }).click();
        await page.getByRole('button', { name: 'Chia sẻ', exact: true }).click();
        await page.getByRole('dialog', { name: 'Chia sẻ màn hình' }).waitFor({ state: 'hidden' });
        await page.waitForFunction(round => {
          const video = mediaQa.remoteVideo;
          if (mediaQa.remoteTracks !== round || video.videoWidth !== 320 || video.readyState < 2) return false;
          const ctx = document.createElement('canvas').getContext('2d');
          ctx.drawImage(video, 0, 0, 1, 1);
          const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
          return r > 85 && b > 85 && g < 40;
        }, round, { timeout: 10_000 });
        await page.evaluate(() => mediaQa.voice.stopScreen());
        await page.waitForFunction(round => mediaQa.remoteStops === round, round, { timeout: 10_000 });
      }
      livekit = '5 publish/play/stop cycles with two LiveKit clients; remote verified pixels from a static window with no thumbnail';
    } finally {
      await page.evaluate(async () => { await mediaQa.voice?.leave(); await mediaQa.receiving.disconnect(); }).catch(() => {});
    }
  }
  assert.deepEqual(errors, []);
  const report = JSON.stringify({ camera: 'local and remote playback, SDK attach/detach, muted and mirrored local', remoteScreen: 'SDK adaptive-stream attachment, playback and detach', speaking: speech, picker: 'two concurrent thumbnails, stale requests skipped, late or failed preview, empty first response, static-frame pixels, publish rejection/retry, cancellation, stopped-track cleanup, no browser chooser', livekit }, null, 2);
  await writeFile(join(root, 'docs/qa/media/result.json'), `${report}\n`);
  console.log(report);
} finally { await browser?.close(); await server.close(); }
