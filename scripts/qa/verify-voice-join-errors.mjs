import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.SPACELESS_PLAYWRIGHT || join(root, '.tools/qa/node_modules/playwright'));
const fixture = {
  name: 'voice-join-error-fixture',
  enforce: 'pre',
  configureServer(server) {
    server.middlewares.use('/voice-join-qa', (request, response) => {
      response.setHeader('Content-Type', 'text/html');
      response.end('<!doctype html><html><body><div></div></body></html>');
    });
  },
  resolveId(id, importer) {
    if (id === '/voice-join-qa-imports.js') return '\0voice-join-qa-imports';
    if (id === 'livekit-client' && importer?.replaceAll('\\', '/').endsWith('/src/lib/use-backend-voice.ts')) return '\0voice-join-error-fixture';
  },
  load(id) {
    if (id === '\0voice-join-qa-imports') return "export {default as React} from 'react'; export {createRoot} from 'react-dom/client'; export {ConnectionError} from 'livekit-client';";
    if (id !== '\0voice-join-error-fixture') return;
    return `
      export const RoomEvent = new Proxy({}, { get: (_, event) => event });
      export const ParticipantEvent = { IsSpeakingChanged: 'speaking' };
      export const Track = { Source: { Microphone: 'microphone', Camera: 'camera', ScreenShare: 'screen' } };
      export { ConnectionError, ConnectionErrorReason } from 'livekit-client';
      export class Room {
        callbacks = new Map();
        remoteParticipants = new Map();
        localParticipant = {
          identity: 'local', permissions: { canPublishData: false },
          isMicrophoneEnabled: false, isCameraEnabled: false,
          getTrackPublication() {}, on() {}, off() {},
        };
        constructor() { window.voiceQa.rooms.push(this); }
        on(event, callback) { this.callbacks.set(event, [...(this.callbacks.get(event) || []), callback]); }
        emit(event) { for (const callback of this.callbacks.get(event) || []) callback(); }
        registerTextStreamHandler() {}
        connect() {
          this.state = 'connecting';
          return new Promise((resolve, reject) => {
            this.accept = () => { this.state = 'connected'; resolve(); };
            this.reject = error => { this.state = 'disconnected'; this.emit('Disconnected'); reject(error); };
          });
        }
        async disconnect() {
          this.disconnects = (this.disconnects || 0) + 1;
          this.state = 'disconnected'; this.emit('Disconnected');
          if (window.voiceQa.holdDisconnect) await new Promise(resolve => { this.finishDisconnect = resolve; });
        }
      }
    `;
  },
};
const server = await createServer({
  configFile: join(root, 'vite.config.ts'),
  plugins: [fixture],
  server: { host: '127.0.0.1', port: 0, strictPort: false },
});
await server.listen();
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.SPACELESS_QA_CHROMIUM_EXE });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/voice-join-qa`);
  await page.evaluate(async () => {
    const refresh = await import('/@react-refresh'); refresh.default.injectIntoGlobalHook(window);
    window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type; window.__vite_plugin_react_preamble_installed__ = true;
    const { React, createRoot, ConnectionError } = await import('/voice-join-qa-imports.js');
    const { ApiError } = await import('/lib/api.ts');
    const { useBackendVoice } = await import('/lib/use-backend-voice.ts');
    window.voiceQa = { rooms: [], requests: [], reports: [], details: [], serverSessions: [], ConnectionError, ApiError };
    const api = { request: async (path, method) => {
      voiceQa.requests.push({ path, method });
      if (method === 'POST') {
        if (voiceQa.grantError) throw voiceQa.grantError;
        const grant = { voice_session_id: 'session-' + voiceQa.requests.length, livekit_url: 'wss://private.invalid', livekit_token: 'private-token' };
        voiceQa.serverSessions = [grant.voice_session_id];
        if (voiceQa.grantResponseError) throw voiceQa.grantResponseError;
        if (voiceQa.holdGrant) await new Promise(resolve => { voiceQa.finishGrant = resolve; });
        return grant;
      }
      if (voiceQa.holdDelete) await new Promise(resolve => { voiceQa.finishDelete = resolve; });
      const sessionId = new URL(path, 'https://qa.invalid').searchParams.get('voice_session_id');
      voiceQa.serverSessions = voiceQa.serverSessions.filter(session => session !== sessionId);
    } };
    const subscribe = () => () => {};
    const data = { profile: { full_name: 'QA' }, friends: [], channels: [], voice_states: [] };
    function Client() {
      const voice = useBackendVoice(api, data, subscribe, error => { voiceQa.reports.push(error.message); voiceQa.details.push(error.cause); });
      voiceQa.voice = voice;
      return React.createElement('output', null, voice.connection.kind + ':' + voice.roomId);
    }
    document.body.replaceChildren(document.createElement('div'));
    voiceQa.root = createRoot(document.body.firstChild);
    voiceQa.root.render(React.createElement(Client));
  });
  await page.waitForFunction(() => voiceQa.voice);
  const start = async roomId => {
    const count = await page.evaluate(roomId => {
      voiceQa.pending = voiceQa.voice.join(roomId);
      return voiceQa.rooms.length;
    }, roomId);
    await page.waitForFunction(count => voiceQa.rooms.length > count, count);
  };
  const finishCleanup = async () => {
    await page.evaluate(() => { voiceQa.holdDisconnect = false; voiceQa.holdDelete = false; voiceQa.rooms.forEach(room => room.finishDisconnect?.()); voiceQa.finishDelete?.(); });
    await page.evaluate(() => voiceQa.pending);
  };

  await page.evaluate(() => { voiceQa.holdDisconnect = true; });
  await start('timeout');
  await page.evaluate(() => voiceQa.rooms.at(-1).reject(voiceQa.ConnectionError.timeout('private-token wss://private.invalid?access_token=secret')));
  await page.waitForFunction(() => voiceQa.reports.length === 1);
  assert.match(await page.evaluate(() => voiceQa.reports[0]), /hết thời gian/i, 'Initial connection timeout must retain its actionable cause');
  await page.waitForFunction(() => voiceQa.voice.connection.kind === 'idle');
  assert.equal(await page.evaluate(() => voiceQa.requests.filter(request => request.method === 'DELETE').length), 0, 'The error must be visible before disconnect cleanup completes');
  assert.doesNotMatch(await page.evaluate(() => voiceQa.reports[0]), /private|secret|access_token|wss:/);
  assert.deepEqual(await page.evaluate(() => voiceQa.details[0]), { code: 'LIVEKIT_CONNECT', reason: 'Timeout' }, 'Diagnostics must retain a safe connection reason');
  await finishCleanup();
  assert.equal(await page.evaluate(() => voiceQa.requests.filter(request => request.method === 'DELETE').length), 1);
  assert.equal(await page.evaluate(() => voiceQa.rooms[0].disconnects), 1);
  assert.equal(await page.evaluate(() => voiceQa.reports.length), 1);

  await page.evaluate(() => { voiceQa.reports = []; voiceQa.holdDelete = true; });
  await start('permission');
  await page.evaluate(() => voiceQa.rooms.at(-1).reject(voiceQa.ConnectionError.notAllowed('private-token', 401)));
  await page.waitForFunction(() => voiceQa.reports.length === 1 && voiceQa.voice.connection.kind === 'idle' && voiceQa.finishDelete);
  assert.match(await page.evaluate(() => voiceQa.reports[0]), /quyền|từ chối/i);
  await finishCleanup();

  await page.evaluate(() => { voiceQa.reports = []; });
  await start('stale');
  await page.evaluate(() => {
    voiceQa.holdDisconnect = true;
    voiceQa.pending = voiceQa.voice.join('latest');
    voiceQa.rooms.at(-1).reject(new Error('private-token stale failure'));
  });
  await page.waitForFunction(() => voiceQa.rooms.at(-1).finishDisconnect);
  assert.deepEqual(await page.evaluate(() => ({ connection: voiceQa.voice.connection, reports: voiceQa.reports })), { connection: { kind: 'joining', roomId: 'latest' }, reports: [] });
  assert.equal(await page.evaluate(() => voiceQa.requests.some(request => request.path === '/rooms/latest/voice/join')), false, 'A replacement join must wait for previous grant cleanup');
  await page.evaluate(() => { voiceQa.holdDisconnect = false; voiceQa.rooms.at(-1).finishDisconnect(); });
  await page.waitForFunction(() => voiceQa.rooms.length === 4);
  assert.deepEqual(await page.evaluate(() => ({ connection: voiceQa.voice.connection, reports: voiceQa.reports })), { connection: { kind: 'joining', roomId: 'latest' }, reports: [] });
  assert.deepEqual(await page.evaluate(() => voiceQa.requests.slice(-2).map(request => request.method)), ['DELETE', 'POST']);
  await page.evaluate(() => voiceQa.rooms.at(-1).accept());
  await page.waitForFunction(() => voiceQa.voice.connected);
  assert.equal(await page.evaluate(() => voiceQa.voice.roomId), 'latest');
  await page.evaluate(() => voiceQa.rooms.at(-1).emit('Disconnected'));
  await page.waitForFunction(() => voiceQa.voice.connection.kind === 'idle' && voiceQa.reports.length === 1);
  assert.match(await page.evaluate(() => voiceQa.reports[0]), /ngắt kết nối/i, 'An established connection loss keeps its separate message');
  await page.evaluate(() => voiceQa.voice.leave());

  await page.evaluate(() => { voiceQa.reports = []; });
  await start('cancelled');
  await page.evaluate(() => {
    voiceQa.pending = voiceQa.voice.leave();
    voiceQa.rooms.at(-1).reject(new Error('private-token cancelled failure'));
  });
  await finishCleanup();
  assert.deepEqual(await page.evaluate(() => ({ connection: voiceQa.voice.connection, reports: voiceQa.reports })), { connection: { kind: 'idle' }, reports: [] });

  await page.evaluate(() => { voiceQa.grantError = new voiceQa.ApiError('raw unavailable', 503, 'UNAVAILABLE'); voiceQa.pending = voiceQa.voice.join('unavailable'); });
  await page.evaluate(() => voiceQa.pending);
  assert.match(await page.evaluate(() => voiceQa.reports[0]), /Dịch vụ.*yêu cầu tham gia phòng thoại/);
  assert.doesNotMatch(await page.evaluate(() => voiceQa.reports[0]), /LiveKit|media|cấu hình/);
  assert.deepEqual(await page.evaluate(() => voiceQa.details.at(-1)), { code: 'UNAVAILABLE', status: 503 });

  const connect = async target => {
    await start(target);
    await page.evaluate(() => voiceQa.rooms.at(-1).accept());
    await page.evaluate(() => voiceQa.pending);
    await page.waitForFunction(() => voiceQa.voice.connected);
  };
  await page.evaluate(() => { voiceQa.grantError = undefined; voiceQa.reports = []; });
  await connect('switch-a');
  const switching = await page.evaluate(() => {
    const room = voiceQa.rooms.at(-1);
    room.localParticipant.isMicrophoneEnabled = true;
    room.localParticipant.isCameraEnabled = true;
    room.emit('LocalTrackPublished');
    voiceQa.switchRoom = room;
    voiceQa.holdDisconnect = true;
    voiceQa.holdGrant = true;
    voiceQa.finishGrant = undefined;
    voiceQa.finishDelete = undefined;
    voiceQa.switchRequestStart = voiceQa.requests.length;
    voiceQa.pending = voiceQa.voice.join('switch-b');
    return { count: voiceQa.rooms.length, priorSession: voiceQa.serverSessions[0] };
  });
  await page.waitForFunction(() => voiceQa.finishGrant);
  assert.deepEqual(await page.evaluate(() => ({
    connection: voiceQa.voice.connection,
    participants: voiceQa.voice.participants,
    shares: voiceQa.voice.shares,
    collaboration: Boolean(voiceQa.voice.collaboration),
    micMuted: voiceQa.voice.micMuted,
    cameraOn: voiceQa.voice.cameraOn,
    disconnects: voiceQa.switchRoom.disconnects,
    requests: voiceQa.requests.slice(voiceQa.switchRequestStart).map(request => request.method),
  })), { connection: { kind: 'joining', roomId: 'switch-b' }, participants: [], shares: [], collaboration: false, micMuted: true, cameraOn: false, disconnects: 1, requests: ['POST'] }, 'Switching releases the old local lifecycle and clears media while its disconnect and replacement grant are pending');
  const staleSession = await page.evaluate(() => {
    voiceQa.holdDelete = true;
    voiceQa.pending = voiceQa.voice.join('switch-c');
    voiceQa.holdGrant = false;
    voiceQa.finishGrant();
    return voiceQa.serverSessions[0];
  });
  await page.waitForFunction(() => voiceQa.finishDelete);
  assert.equal(await page.evaluate(() => voiceQa.requests.at(-1).path), `/rooms/switch-b/voice/leave?voice_session_id=${staleSession}`, 'A superseded grant is revoked by its exact identity');
  assert.equal(await page.evaluate(() => voiceQa.requests.some(request => request.path === '/rooms/switch-c/voice/join')), false, 'C waits until the stale B grant is cleaned up');
  assert.equal(await page.evaluate(() => voiceQa.rooms.length), switching.count, 'B must never connect after C owns the intent');
  await page.evaluate(() => { voiceQa.holdDelete = false; voiceQa.finishDelete(); });
  await page.waitForFunction(count => voiceQa.rooms.length === count + 1, switching.count);
  await page.evaluate(() => voiceQa.rooms.at(-1).accept());
  await page.evaluate(() => voiceQa.pending);
  await page.waitForFunction(() => voiceQa.voice.roomId === 'switch-c' && voiceQa.voice.connected);
  assert.deepEqual(await page.evaluate(() => voiceQa.requests.slice(voiceQa.switchRequestStart).map(request => request.method)), ['POST', 'DELETE', 'POST']);
  assert.equal(await page.evaluate(session => voiceQa.requests.some(request => request.method === 'DELETE' && request.path.endsWith('voice_session_id=' + session)), switching.priorSession), false, 'The server-owned successful replacement does not send an old-session DELETE');
  assert.deepEqual(await page.evaluate(() => voiceQa.reports), []);
  await page.evaluate(() => { voiceQa.holdDisconnect = false; voiceQa.switchRoom.finishDisconnect(); });
  await page.evaluate(() => voiceQa.voice.leave());
  assert.deepEqual(await page.evaluate(() => voiceQa.serverSessions), []);

  await connect('failed-a');
  const failedSession = await page.evaluate(() => {
    voiceQa.reports = [];
    voiceQa.holdDisconnect = true;
    voiceQa.grantError = new voiceQa.ApiError('replacement unavailable', 503, 'UNAVAILABLE');
    voiceQa.failedRoom = voiceQa.rooms.at(-1);
    voiceQa.failedRequestStart = voiceQa.requests.length;
    voiceQa.pending = voiceQa.voice.join('failed-b');
    return voiceQa.serverSessions[0];
  });
  await page.waitForFunction(() => voiceQa.voice.connection.kind === 'idle' && voiceQa.reports.length === 1 && voiceQa.failedRoom.finishDisconnect);
  assert.deepEqual(await page.evaluate(() => ({ participants: voiceQa.voice.participants, shares: voiceQa.voice.shares, collaboration: Boolean(voiceQa.voice.collaboration), micMuted: voiceQa.voice.micMuted, cameraOn: voiceQa.voice.cameraOn, requests: voiceQa.requests.slice(voiceQa.failedRequestStart).map(request => request.method) })), { participants: [], shares: [], collaboration: false, micMuted: true, cameraOn: false, requests: ['POST'] }, 'A failed replacement reports promptly and clears the UI before fallback cleanup finishes');
  await page.evaluate(() => { voiceQa.holdDisconnect = false; voiceQa.failedRoom.finishDisconnect(); });
  await page.evaluate(() => voiceQa.pending);
  assert.equal(await page.evaluate(() => voiceQa.requests.at(-1).path), `/rooms/failed-a/voice/leave?voice_session_id=${failedSession}`);
  assert.deepEqual(await page.evaluate(() => voiceQa.serverSessions), []);
  assert.equal(await page.evaluate(() => voiceQa.failedRoom.disconnects), 1);

  await page.evaluate(() => { voiceQa.grantError = undefined; voiceQa.reports = []; });
  await connect('lost-a');
  const lost = await page.evaluate(async () => {
    const priorSession = voiceQa.serverSessions[0];
    const count = voiceQa.requests.length;
    voiceQa.grantResponseError = new TypeError('Failed to fetch');
    await voiceQa.voice.join('lost-b');
    return { priorSession, count, unknownSession: voiceQa.serverSessions[0] };
  });
  await page.waitForFunction(() => voiceQa.voice.connection.kind === 'idle');
  assert.notEqual(lost.unknownSession, lost.priorSession);
  assert.deepEqual(await page.evaluate(count => voiceQa.requests.slice(count), lost.count), [
    { path: '/rooms/lost-b/voice/join', method: 'POST' },
    { path: `/rooms/lost-a/voice/leave?voice_session_id=${lost.priorSession}`, method: 'DELETE' },
  ], 'A lost response cleans the known old identity without retrying or guessing the newly issued identity');
  await page.evaluate(() => voiceQa.voice.leave());
  assert.deepEqual(await page.evaluate(() => voiceQa.serverSessions), [lost.unknownSession], 'Unknown issued grants remain for the existing server expiry or subsequent replacement mechanism');
  assert.equal(await page.evaluate(() => voiceQa.reports.length), 1);
  assert.deepEqual(errors, []);
  await page.evaluate(() => voiceQa.root.unmount());
  console.log('Passed voice join and switch regression. Errors stay actionable, local media clears promptly, successful replacements skip old DELETE, A-to-B-to-C retains ownership, failed and lost responses clean exact known identities without retry.');
} finally {
  await browser?.close();
  await server.close();
}
