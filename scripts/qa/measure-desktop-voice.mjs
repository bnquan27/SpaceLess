import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { availableParallelism, cpus, tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { attachDesktop, desktopEnvironment } from './desktop-target.mjs';

const { values } = parseArgs({ options: {
  exe: { type: 'string' }, 'peer-exe': { type: 'string' }, 'candidate-exe': { type: 'string' },
  iterations: { type: 'string', default: '5' }, output: { type: 'string', default: 'docs/qa/native-voice-measurement' },
  network: { type: 'string', default: 'direct' }, help: { type: 'boolean', default: false },
  'preflight-native': { type: 'boolean', default: false },
  'relay-switch-peer': { type: 'boolean', default: false },
  'check-room-isolation': { type: 'boolean', default: false },
} });
if (values.help) {
  console.log('node scripts/qa/measure-desktop-voice.mjs --exe BASELINE.exe --peer-exe PEER.exe [--candidate-exe AFTER.exe] [--iterations 5] [--network direct|tcp-only] [--output DIR]');
  console.log('Uses two native Windows apps with distinct Tauri identifiers, fresh isolated receiver profiles, normal native login/IPC, and synthetic microphone input. Only run against authorized disposable staging fixtures.');
  console.log('--relay-switch-peer verifies microphone republish in the same peer process after a forced-relay room switch.');
  console.log('--preflight-native attaches both owned native apps without creating a staging fixture or logging in.');
  process.exit(0);
}
assert.equal(process.platform, 'win32', 'This benchmark requires Windows WebView2');
assert(values.exe && values['peer-exe'], '--exe and --peer-exe are required');
assert(['direct', 'tcp-only'].includes(values.network), 'Unsupported network condition');
const iterations = Number(values.iterations);
assert(Number.isInteger(iterations) && iterations >= 1 && iterations <= 30, 'Iterations must be 1 through 30');
const variants = [{ label: 'baseline', exe: await realpath(resolve(values.exe)) }];
if (values['candidate-exe']) variants.push({ label: 'candidate', exe: await realpath(resolve(values['candidate-exe'])) });
const peerExe = await realpath(resolve(values['peer-exe']));
const output = resolve(values.output);
const { chromium } = createRequire(import.meta.url)(process.env.SPACELESS_PLAYWRIGHT || '../../.tools/qa/node_modules/playwright');
const { createNativeVoiceFixture } = await import('./native-voice-fixture.mjs');
const { installObserver } = await import('./desktop-voice-observer.mjs');
const report = {
  mode: values['preflight-native'] ? 'native-preflight' : 'benchmark',
  startedAt: new Date().toISOString(), network: values.network, iterations, relaySwitchPeer: values['relay-switch-peer'],
  measurement: 'Actual room click or switch-confirm click to connected UI and advancing decoded remote audio. Fresh receiver process/profile for each first join. Peer already publishes a synthetic microphone tone in the destination room.',
  limitations: ['Audio evidence proves RTP decode and unmuted media playback progression, not physical loudspeaker output.', 'Audio readiness is polled every 50 ms; successful readiness is verified with a second advancing sample.'],
  system: { platform: process.platform, arch: process.arch, logicalCpus: cpus().length, availableParallelism: availableParallelism() },
  builds: await Promise.all([...variants, { label: 'peer', exe: peerExe }].map(async variant => ({ label: variant.label, file: basename(variant.exe), sha256: createHash('sha256').update(await readFile(variant.exe)).digest('hex') }))),
  samples: [], peerMedia: [], failures: [],
};
if (values.network === 'tcp-only') report.limitations.push('The QA observer requires relay ICE and retains only TURN TCP or TLS servers in these two WebViews. Each successful sample must prove a TCP or TLS client first hop. This tests relay connectivity without a machine firewall change.');
await mkdir(output, { recursive: true });
const save = () => writeFile(join(output, 'result.json'), JSON.stringify(report, null, 2) + '\n');
const button = (page, name) => page.getByRole('button', { name, exact: true });
const connected = page => page.getByRole('group', { name: 'Điều khiển cuộc gọi', exact: true });
const liveClients = new Set();
let fixture;
let stage = 'fixture';
const safeError = error => ({
  kind: ['AssertionError', 'TimeoutError', 'TypeError', 'Error'].includes(error?.name) ? error.name : 'ExternalError',
  code: /^(?:E(?:ACCES|PERM|NOENT|CONNREFUSED|CONNRESET|TIMEDOUT)|ERR_ASSERTION|28P01|28000|42501|42P01|42703|23505|23503|23502|23514|53300|57014|XX000|08006|08P01|ENOTFOUND)$/.test(String(error?.code)) ? error.code : undefined,
  message: error instanceof assert.AssertionError ? error.message.split('\n')[0] : undefined,
});

async function launch(exe, account) {
  const launchStage = stage;
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'spaceless-voice-measure-'));
  const socket = createServer();
  await new Promise((ok, fail) => socket.once('error', fail).listen(0, '127.0.0.1', ok));
  const port = socket.address().port;
  await new Promise(ok => socket.close(ok));
  const env = { ...desktopEnvironment(profile, port), ...fixture?.desktopEnv, SPACELESS_DESKTOP_STAGING: '1' };
  if (exe === peerExe) {
    env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS += ' --use-fake-device-for-media-stream --use-fake-ui-for-media-stream';
  }
  if (values.network === 'tcp-only') env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS += ' --force-webrtc-ip-handling-policy=disable_non_proxied_udp';
  const child = spawn(exe, [], { env, windowsHide: true, stdio: 'ignore' });
  child.on('error', () => {});
  const client = { child, profile };
  liveClients.add(client);
  stage = launchStage + '/attach';
  const desktop = await attachDesktop({ chromium, child, port, profile });
  Object.assign(client, desktop);
  const { page } = client;
  page.setDefaultTimeout(45_000);
  if (!account) return client;
  stage = launchStage + '/credentials';
  await page.getByLabel('Tên đăng nhập', { exact: true }).fill(account.username);
  await page.getByLabel('Mật khẩu', { exact: true }).fill(account.password);
  await button(page, 'Đăng nhập').click();
  stage = launchStage + '/workspace';
  await button(page, 'Kênh: ' + fixture.channel.name).click();
  await installObserver(page, values.network === 'tcp-only');
  return client;
}

async function close(client) {
  if (!client) return;
  const page = client.page;
  if (page && !page.isClosed()) {
    if (await button(page, 'Rời phòng thoại').count()) {
      const index = await page.evaluate(() => window.__voiceMeasure?.events.length || 0);
      await button(page, 'Rời phòng thoại').click().catch(() => {});
      await page.waitForFunction(index => window.__voiceMeasure?.events.slice(index).some(event => event.type === 'leave-end'), index, { timeout: 20_000 }).catch(() => {
        report.failures.push({ stage: 'close', error: 'Native voice leave did not complete before logout' });
        process.exitCode = 1;
      });
    }
    await page.evaluate(async () => {
      const pcs = window.__voiceMeasure?.pcs || [];
      await Promise.all(pcs.map(async pc => { if (pc.connectionState !== 'closed') pc.close(); }));
      await window.__TAURI_INTERNALS__.invoke('auth_logout');
    }).catch(() => {});
  }
  await client.browser?.close().catch(() => {});
  if (client.child.pid && client.child.exitCode === null) {
    client.child.kill();
    for (let attempt = 0; attempt < 40 && client.child.exitCode === null; attempt++) await sleep(50);
  }
  const absolute = await realpath(client.profile);
  const temp = await realpath(tmpdir());
  const inside = relative(temp, absolute);
  assert(inside && !inside.startsWith('..') && basename(absolute).startsWith('spaceless-voice-measure-'), 'Refusing unexpected profile cleanup');
  await rm(absolute, { recursive: true, force: true, maxRetries: 15, retryDelay: 200 });
  liveClients.delete(client);
}

async function chooseRoom(page, room, switching = false) {
  const index = await page.evaluate(() => window.__voiceMeasure.events.length);
  await button(page, 'Vào phòng thoại ' + room.name).click();
  if (switching) await button(page, 'Xác nhận').click();
  await page.waitForFunction(index => window.__voiceMeasure.events.slice(index).some(event => event.type === 'connected-ui'), index);
  await connected(page).waitFor();
  await page.getByRole('heading', { name: room.name, exact: true }).waitFor();
}

async function publish(page, firstPeer = 0) {
  const mic = button(page, 'Tắt mic');
  if (await mic.getAttribute('aria-pressed') === 'true') await mic.click();
  await page.waitForFunction(() => document.querySelector('[aria-label="Tắt mic"]')?.getAttribute('aria-pressed') === 'false');

  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const outgoing = await page.evaluate(firstPeer => Promise.all(window.__voiceMeasure.pcs.slice(firstPeer).map(async pc => {
      if (pc.connectionState !== 'connected') return undefined;
      const stats = await pc.getStats();
      for (const row of stats.values()) {
        if (row.type !== 'outbound-rtp' || row.kind !== 'audio' || !row.packetsSent) continue;
        const transport = stats.get(row.transportId);
        const pair = transport && stats.get(transport.selectedCandidatePairId);
        const local = pair && stats.get(pair.localCandidateId);
        return { packets: row.packetsSent, protocol: local?.relayProtocol || local?.protocol };
      }
    })), firstPeer);
    const active = outgoing.find(media => media && (values.network !== 'tcp-only' || ['tcp', 'tls'].includes(media.protocol)));
    if (active) return active;
    await sleep(50);
  }
  assert.fail('The peer did not publish audio on the expected transport in the target room');
}

async function checkRoomIsolation(peer, receiver) {
  const send = async (page, text) => {
    await page.getByRole('textbox', { name: 'Tin nhắn phòng thoại', exact: true }).fill(text);
    await button(page, 'Gửi tin nhắn phòng thoại').click();
  };
  const board = page => page.locator('[data-excalidraw-board]');
  await Promise.all([peer, receiver].map(page => button(page, 'Hiện trò chuyện').click()));
  await send(peer, 'Kiểm tra phòng Sảnh');
  await receiver.getByText('Kiểm tra phòng Sảnh', { exact: true }).waitFor();
  await button(peer, 'Mở bảng trắng').click();
  await button(receiver, 'Tham gia bảng trắng').click();
  await board(peer).locator('label:has([data-testid="toolbar-freedraw"])').click();
  const canvas = await board(peer).locator('canvas.interactive').boundingBox();
  assert(canvas, 'Missing peer whiteboard canvas');
  await peer.mouse.move(canvas.x + canvas.width * 0.4, canvas.y + canvas.height * 0.45);
  await peer.mouse.down();
  await peer.mouse.move(canvas.x + canvas.width * 0.6, canvas.y + canvas.height * 0.55, { steps: 8 });
  await peer.mouse.up();
  await board(receiver).locator('canvas.interactive').waitFor();
  await receiver.waitForFunction(() => document.querySelector('[data-excalidraw-board]')?.dataset.sceneCount === '1');

  await chooseRoom(receiver, fixture.rooms[0], true);
  await peer.waitForFunction(() => document.querySelectorAll('[data-voice-participant]').length === 1);
  await button(receiver, 'Hiện trò chuyện').click();
  await button(peer, 'Mở trò chuyện phòng thoại').click();
  await send(peer, 'Tin riêng của Sảnh');
  await peer.getByText('Tin riêng của Sảnh', { exact: true }).waitFor();
  await button(peer, 'Mở bảng trắng').click();
  await board(peer).locator('canvas.interactive').waitFor();
  await receiver.getByText('Trò chuyện ngay trong cuộc gọi', { exact: true }).waitFor();
  assert.equal(await button(receiver, 'Tham gia bảng trắng').count(), 0);
  await button(receiver, 'Mở bảng trắng').click();
  await board(receiver).locator('canvas.interactive').waitFor();
  assert.equal(await board(receiver).getAttribute('data-scene-count'), '0');
  assert.equal(await board(peer).getAttribute('data-scene-count'), '1');
  await fixture.verifyRoomAssignments(fixture.rooms);
}

async function audioSnapshot(page, firstPeer) {
  return page.evaluate(async firstPeer => {
    const inbound = [];
    const transports = [];
    for (const pc of window.__voiceMeasure.pcs.slice(firstPeer)) {
      if (pc.connectionState === 'closed') continue;
      const stats = await pc.getStats();
      for (const row of stats.values()) {
        if (row.type === 'inbound-rtp' && row.kind === 'audio') inbound.push({
          packets: row.packetsReceived || 0, samples: row.totalSamplesReceived || row.jitterBufferEmittedCount || 0,
          energy: row.totalAudioEnergy || 0, concealedSamples: row.concealedSamples || 0,
        });
        if (row.type === 'transport' && row.selectedCandidatePairId) {
          const pair = stats.get(row.selectedCandidatePairId);
          const local = pair && stats.get(pair.localCandidateId);
          const remote = pair && stats.get(pair.remoteCandidateId);
          transports.push({ localProtocol: local?.protocol, remoteProtocol: remote?.protocol, localType: local?.candidateType, remoteType: remote?.candidateType, relayProtocol: local?.relayProtocol });
        }
      }
    }
    const elements = Array.from(document.querySelectorAll('audio')).filter(element => element.srcObject instanceof MediaStream && element.srcObject.getAudioTracks().some(track => track.readyState === 'live')).map(element => ({ time: element.currentTime, paused: element.paused, muted: element.muted, readyState: element.readyState }));
    return { at: performance.now(), inbound, transports, elements };
  }, firstPeer);
}

async function measure(page, room, flow, variant, iteration) {
  stage = `${variant}/${iteration}/${flow}`;
  if (flow === 'switch') await button(page, 'Vào phòng thoại ' + room.name).click();
  const marker = await page.evaluate(() => ({ index: window.__voiceMeasure.events.length, firstPeer: window.__voiceMeasure.pcs.length }));
  const sample = { variant, iteration, flow, success: false };
  report.samples.push(sample);
  try {
    await button(page, flow === 'switch' ? 'Xác nhận' : 'Vào phòng thoại ' + room.name).click();
    const deadline = Date.now() + 40_000;
    let first;
    let final;
    while (Date.now() < deadline) {
      const snapshot = await audioSnapshot(page, marker.firstPeer);
      sample.lastAudio = snapshot;
      const ready = snapshot.inbound.some(row => row.packets > 0 && row.samples > 0 && row.energy > 0) && snapshot.elements.some(element => !element.paused && !element.muted && element.readyState >= 2 && element.time > 0);
      if (ready && !first) first = snapshot;
      if (ready && first && snapshot.at - first.at >= 100 && snapshot.inbound.reduce((n, row) => n + row.samples, 0) > first.inbound.reduce((n, row) => n + row.samples, 0) && snapshot.elements.some(element => element.time > Math.max(...first.elements.map(previous => previous.time)))) {
        final = snapshot;
        break;
      }
      await sleep(50);
    }
    assert(final, 'No advancing decoded remote audio within 40 seconds');
    await connected(page).waitFor();
    await page.getByRole('heading', { name: room.name, exact: true }).waitFor();
    const events = await page.evaluate(index => window.__voiceMeasure.events.slice(index), marker.index);
    const start = events.find(event => event.type === 'click')?.at;
    const end = events.find(event => event.type === 'connected-ui')?.at;
    assert(Number.isFinite(start) && Number.isFinite(end) && end >= start, 'Missing connected timing events');
    assert(events.some(event => event.type === 'grant-start') && events.some(event => event.type === 'grant-end'), 'Missing native grant timing events');
    if (flow === 'switch' && events.some(event => event.type === 'leave-start')) {
      assert(events.some(event => event.type === 'leave-end'), 'Previous-room leave request did not finish');
    }
    if (values.network === 'tcp-only') assert(final.transports.length && final.transports.every(transport => ['tcp', 'tls'].includes(transport.relayProtocol || transport.localProtocol)), 'UDP-disabled condition did not prove a non-UDP client first hop');
    Object.assign(sample, {
      success: true, connectedMs: end - start, audioMs: first.at - start,
      trace: events.map(event => ({ ...event, at: event.at - start })),
      audio: { first: { ...first, at: first.at - start }, verified: { ...final, at: final.at - start } },
    });
    delete sample.lastAudio;
  } catch (error) {
    sample.error = safeError(error);
    sample.lastAudio ??= await audioSnapshot(page, marker.firstPeer).catch(() => null);
    sample.trace = await page.evaluate(index => window.__voiceMeasure.events.slice(index), marker.index).catch(() => []);
    throw error;
  } finally { await save(); }
}

try {
  if (values['preflight-native']) {
    stage = 'preflight-peer-attach';
    const peer = await launch(peerExe);
    stage = 'preflight-receiver-attach';
    const receiver = await launch(variants[0].exe);
    report.preflight = { peer: peer.target, receiver: receiver.target, simultaneous: true };
  } else {
    fixture = await createNativeVoiceFixture();
    report.fixture = { name: fixture.marker, userIds: fixture.accounts.map(account => account.id) };
    await save();
  }
  for (let iteration = 1; !values['preflight-native'] && iteration <= iterations; iteration++) {
    for (const variant of iteration % 2 ? variants : [...variants].reverse()) {
      let peer;
      let receiver;
      try {
        stage = `${variant.label}/${iteration}/peer-login`;
        peer = await launch(peerExe, fixture.accounts[1]);
        stage = `${variant.label}/${iteration}/peer-first-join`;
        await chooseRoom(peer.page, fixture.rooms[0]);
        stage = `${variant.label}/${iteration}/peer-first-publish`;
        const initialPeerMedia = await publish(peer.page);
        stage = `${variant.label}/${iteration}/receiver-login`;
        receiver = await launch(variant.exe, fixture.accounts[0]);
        await measure(receiver.page, fixture.rooms[0], 'first_join', variant.label, iteration);
        stage = `${variant.label}/${iteration}/peer-switch`;
        const restartPeer = values.network === 'tcp-only' && !values['relay-switch-peer'];
        const firstPeer = restartPeer ? 0 : await peer.page.evaluate(() => window.__voiceMeasure.pcs.length);
        if (restartPeer) {
          await close(peer);
          peer = await launch(peerExe, fixture.accounts[1]);
          await chooseRoom(peer.page, fixture.rooms[1]);
        } else {
          await chooseRoom(peer.page, fixture.rooms[1], true);
        }
        stage = `${variant.label}/${iteration}/peer-switch-publish`;
        const switchedPeerMedia = await publish(peer.page, firstPeer);
        report.peerMedia.push({ variant: variant.label, iteration, restarted: restartPeer, initial: initialPeerMedia, switched: switchedPeerMedia });
        await measure(receiver.page, fixture.rooms[1], 'switch', variant.label, iteration);
        if (values['check-room-isolation'] && iteration === iterations && variant === variants.at(-1)) {
          stage = 'room-isolation';
          await checkRoomIsolation(peer.page, receiver.page);
          report.roomIsolation = 'Shared chat and drawing verified, then distinct room histories and whiteboards verified after switch';
        }
        console.log(JSON.stringify({ variant: variant.label, iteration, result: 'pass', flows: 2 }));
      } catch (error) {
        report.failures.push({ stage, error: safeError(error) });
        for (const flow of ['first_join', 'switch']) {
          if (!report.samples.some(sample => sample.variant === variant.label && sample.iteration === iteration && sample.flow === flow)) {
            report.samples.push({ variant: variant.label, iteration, flow, success: false, skipped: true, reason: 'Prerequisite failed', stage });
          }
        }
        process.exitCode = 1;
        console.log(JSON.stringify({ variant: variant.label, iteration, result: 'fail', stage, error: safeError(error) }));
      } finally {
        await close(receiver);
        await close(peer);
      }
    }
  }
} catch (error) {
  report.failures.push({ stage, error: safeError(error) });
  process.exitCode = 1;
} finally {
  for (const client of liveClients) await close(client).catch(() => { report.failures.push({ stage: 'close', error: 'Isolated native profile cleanup failed' }); process.exitCode = 1; });
  if (fixture) await fixture.cleanup().catch(() => { report.failures.push({ stage: 'fixture-cleanup', error: 'Disposable fixture cleanup failed' }); process.exitCode = 1; });
  report.finishedAt = new Date().toISOString();
  const summary = [];
  for (const variant of variants) for (const flow of ['first_join', 'switch']) {
    const rows = report.samples.filter(sample => sample.variant === variant.label && sample.flow === flow && sample.success);
    const stats = metric => {
      const sorted = rows.map(row => row[metric]).sort((a, b) => a - b);
      return sorted.length ? { median: sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2, p95: sorted[Math.ceil(sorted.length * 0.95) - 1], min: sorted[0], max: sorted.at(-1) } : null;
    };
    const samples = report.samples.filter(sample => sample.variant === variant.label && sample.flow === flow);
    summary.push({ variant: variant.label, flow, attempted: samples.filter(sample => !sample.skipped).length, successes: rows.length, failed: samples.filter(sample => !sample.success && !sample.skipped).length, skipped: samples.filter(sample => sample.skipped).length, connectedMs: stats('connectedMs'), audioMs: stats('audioMs') });
  }
  report.summary = summary;
  await save();
  console.log(JSON.stringify({ result: process.exitCode ? 'FAIL' : 'PASS', output: join(output, 'result.json'), samples: report.samples.length, failures: report.failures.length, summary }, null, 2));
}
