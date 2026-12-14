// Staging scenario: the Windows app shares a window as VP8 through LiveKit Cloud.
//   node server/cloudflare-api/verify-staging-native-vp8.mjs [path\to\spaceless-app.exe]
//
// Two throwaway accounts join a staging voice room as LiveKit Cloud participants (Node
// @livekit/rtc-node). The release app captures a synthetic Windows window with Windows
// Graphics Capture and publishes it through its native path (native_screen_start, the IPC the
// WebView calls after POST /voice/screen). The viewer checks the codec LiveKit Cloud reports,
// decodes the frames, and the Worker must announce the share over WebSocket.
// The executable must be built with the native-screen-share feature (desktop release builds are).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  channelWithRooms, cleanupRun, database, json, marker, openSocket, registerAccounts, scenario, setting, tool, until,
} from './staging-qa.mjs';

const exe = resolve(process.argv[2] ?? setting('SPACELESS_VERIFY_EXE', 'src-tauri/target/windows-release-qa/release/spaceless-app.exe'));
const mark = marker('vpqa');
const run = scenario('native-vp8-screen-share', mark);
const db = database();
const rtc = tool('@livekit/rtc-node');
const { chromium } = tool('playwright');
const { attachDesktop, desktopEnvironment } = await import('../../scripts/qa/desktop-target.mjs');
const prefix = `SpaceLess-vp8-qa-${process.pid}-`;
const rooms = [];
const sockets = [];
const sessions = [];
let child, windows, browser, profile, page, shareId, voice, error;

// Two shades of purple alternate every 300 ms so the viewer can see live, changing frames.
const fixtureWindow = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
# windowsHide makes Windows hide the first shown window; spend it on a throwaway form.
$decoy = New-Object System.Windows.Forms.Form
$decoy.Show()
$decoy.Close()
$form = New-Object System.Windows.Forms.Form
$form.Text = '${prefix}0'
$form.StartPosition = 'Manual'
$form.Location = New-Object System.Drawing.Point (60, 60)
$form.Size = New-Object System.Drawing.Size (800, 480)
$form.BackColor = [System.Drawing.Color]::FromArgb(160, 30, 170)
$form.TopMost = $true
$form.Show()
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 300
$timer.Add_Tick({ $form.BackColor = if ($form.BackColor.B -eq 170) { [System.Drawing.Color]::FromArgb(160, 75, 230) } else { [System.Drawing.Color]::FromArgb(160, 30, 170) } })
$timer.Start()
[System.Windows.Forms.Application]::Run()
`;

const ipc = (command, args = {}) => page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), { command, args });

function centerColor(frame) {
  const rgba = frame.type === rtc.VideoBufferType.RGBA ? frame : frame.convert(rtc.VideoBufferType.RGBA);
  const offset = ((Math.floor(rgba.height / 2) * rgba.width) + Math.floor(rgba.width / 2)) * 4;
  return { r: rgba.data[offset], g: rgba.data[offset + 1], b: rgba.data[offset + 2], width: rgba.width, height: rgba.height };
}

try {
  assert(existsSync(exe), 'Desktop executable not found: ' + exe);
  await db.connect();
  run.step('fixtures');
  const [sharer, viewer] = await registerAccounts(mark, 2);
  ({ rooms: { voice } } = await channelWithRooms(mark, [sharer, viewer], { voice: 'VOICE' }));
  const watcher = await openSocket(viewer.token);
  sockets.push(watcher);

  run.step('cloud_participants');
  const grants = [];
  for (const account of [sharer, viewer]) {
    const grant = await json(`/rooms/${voice}/voice/join`, { method: 'POST', token: account.token });
    assert.match(grant.livekit_url, /^wss:\/\/[a-z0-9-]+\.livekit\.cloud/);
    sessions.push({ account, id: grant.voice_session_id });
    grants.push(grant);
  }
  const subscribed = new Map();
  for (const [index, grant] of grants.entries()) {
    const room = new rtc.Room();
    if (index === 1) {
      room.on(rtc.RoomEvent.TrackSubscribed, (track, publication, participant) => {
        subscribed.set(`${participant.identity}:${publication.source}`, { track, publication });
      });
      room.on(rtc.RoomEvent.TrackUnsubscribed, (_, publication, participant) => {
        subscribed.delete(`${participant.identity}:${publication.source}`);
      });
    }
    await room.connect(grant.livekit_url, grant.livekit_token, { autoSubscribe: index === 1 });
    rooms.push(room);
  }
  await until(async () => {
    const snapshot = await json('/bootstrap', { token: viewer.token });
    return grants.every(grant => snapshot.voice_states.some(state => state.voice_session_id === grant.voice_session_id && state.state === 'CONNECTED'));
  }, 20000, 500);
  run.check('two_accounts_connected_to_livekit_cloud_voice_room');

  run.step('screen_grant');
  const screen = await json(`/rooms/${voice}/voice/screen?voice_session_id=${grants[0].voice_session_id}`, { method: 'POST', token: sharer.token });
  const claims = JSON.parse(Buffer.from(screen.livekit_token.split('.')[1], 'base64url').toString());
  const screenIdentity = `voice-${grants[0].voice_session_id}-screen`;
  assert.equal(claims.sub, screenIdentity);
  assert.equal(claims.video.canSubscribe, false);
  assert.deepEqual([...claims.video.canPublishSources].sort(), ['screen_share', 'screen_share_audio']);
  await json(`/rooms/${voice}/voice/screen?voice_session_id=${grants[0].voice_session_id}`, { method: 'POST', token: viewer.token, status: 404 });
  run.check('worker_issues_publish_only_screen_grant_to_session_owner', { identity: 'voice-<session>-screen' });

  run.step('desktop_app');
  windows = spawn('powershell.exe', ['-NoProfile', '-Sta', '-NonInteractive', '-Command', fixtureWindow], { windowsHide: true, stdio: 'ignore' });
  profile = await mkdtemp(join(tmpdir(), 'spaceless-vp8qa-'));
  const port = 19500 + Math.floor(Math.random() * 1000);
  child = spawn(exe, [], { env: desktopEnvironment(profile, port), windowsHide: true, stdio: 'ignore' });
  ({ browser, page } = await attachDesktop({ chromium, child, port, profile }));
  assert.equal(await ipc('native_screen_available'), true, 'This build lacks the native-screen-share feature');
  const source = await until(async () => (await ipc('screen_capture_sources')).find(candidate => candidate.name.startsWith(prefix)), 15000, 200);

  run.step('native_publish');
  shareId = randomUUID();
  await ipc('native_screen_start', { request: { id: shareId, sourceId: source.id, quality: 'hd', shareAudio: false, url: screen.livekit_url, token: screen.livekit_token } });
  const sharing = await until(async () => {
    const status = await ipc('native_screen_status', { id: shareId });
    assert.notEqual(status.state, 'stopped', 'Native share stopped: ' + status.error);
    return status.state === 'sharing' && status.frames > 30 && status.transport?.layers?.some(layer => layer.encoder) ? status : null;
  }, 20000, 500);
  const encoders = [...new Set(sharing.transport.layers.map(layer => layer.encoder).filter(Boolean))];
  assert(encoders.every(encoder => /libvpx/i.test(encoder)), 'Sender encoder is not libvpx VP8: ' + encoders.join(', '));
  run.check('windows_app_captures_and_encodes_with_software_vp8', {
    width: sharing.width, height: sharing.height, framesSent: sharing.frames, encoders,
    layers: sharing.transport.layers.map(({ rid, active, width, height }) => ({ rid, active, width, height })),
  });

  run.step('viewer_receives_vp8');
  const { track, publication } = await until(() => subscribed.get(`${screenIdentity}:${rtc.TrackSource.SOURCE_SCREENSHARE}`), 20000);
  assert.equal(publication.mimeType?.toLowerCase(), 'video/vp8', 'LiveKit Cloud reports ' + publication.mimeType);
  assert.equal(publication.simulcasted, true);
  const reader = new rtc.VideoStream(track).getReader();
  const shades = new Set();
  let decoded = 0;
  let size;
  try {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline && !(decoded >= 10 && shades.size === 2)) {
      const { value, done } = await reader.read();
      assert(!done, 'The screen track ended early');
      const pixel = centerColor(value.frame);
      size = { width: pixel.width, height: pixel.height };
      // Purple fixture: strong red and blue, weak green. The two shades differ in blue.
      if (pixel.r > 110 && pixel.b > 130 && pixel.g < 120) {
        decoded++;
        shades.add(pixel.b > 200 ? 'light' : 'dark');
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  assert(decoded >= 10, `Only ${decoded} decoded frames showed the fixture window`);
  assert.equal(shades.size, 2, 'Decoded frames did not follow the window changing colour');
  run.check('livekit_cloud_viewer_decodes_live_vp8_frames_of_the_window', { mimeType: publication.mimeType, simulcast: true, decodedFixtureFrames: decoded, ...size });

  run.step('worker_screen_state');
  const startEvent = () => watcher.events.find(event => event.type === 'SCREEN_SHARE_START'
    && event.data?.voice_session_id === grants[0].voice_session_id && event.data?.track_sid === publication.sid);
  const announced = await until(startEvent, 20000).catch(() => null);
  const current = (await json('/bootstrap', { token: viewer.token })).voice_states.find(state => state.voice_session_id === grants[0].voice_session_id);
  if (announced && current?.screen_video_sid === publication.sid) {
    run.check('worker_announces_screen_share_start_and_state', { event_revision: announced.revision });
  } else {
    const outbox = await db.query("SELECT kind, dispatched_at IS NOT NULL AS dispatched FROM outbox_events WHERE stream=$1 AND kind LIKE 'SCREEN_SHARE_%' ORDER BY id", ['room:' + voice]);
    run.fail('worker_announces_screen_share_start_and_state', {
      sessionState: current?.state, screenVideoSidInSnapshot: current?.screen_video_sid ?? null,
      startEventReceived: Boolean(announced), screenOutboxRows: outbox.rowCount,
      roomEventTypes: [...new Set(watcher.events.filter(event => event.data?.room_id === voice).map(event => event.type))],
    });
  }

  if (announced) {
    // The Worker reconciles voice state with LiveKit every minute; the share must survive it.
    run.step('cron_reconciliation');
    await delay(70000);
    const later = (await json('/bootstrap', { token: viewer.token })).voice_states.find(state => state.voice_session_id === grants[0].voice_session_id);
    const earlyStop = watcher.events.some(event => event.type === 'SCREEN_SHARE_STOP' && event.data?.track_sid === publication.sid);
    if (later?.screen_video_sid === publication.sid && !earlyStop) run.check('screen_state_survives_minute_cron_reconciliation', { waitedSeconds: 70 });
    else run.fail('screen_state_survives_minute_cron_reconciliation', { screenVideoSidInSnapshot: later?.screen_video_sid ?? null, earlyStop });
  }

  run.step('stop');
  await ipc('native_screen_stop', { id: shareId });
  assert.equal((await ipc('native_screen_status', { id: shareId })).state, 'stopped');
  shareId = undefined;
  await until(() => !subscribed.has(`${screenIdentity}:${rtc.TrackSource.SOURCE_SCREENSHARE}`), 15000);
  run.check('stopping_in_app_unpublishes_the_track_for_viewers');
  const stopped = await until(() => watcher.events.find(event => event.type === 'SCREEN_SHARE_STOP' && event.data?.track_sid === publication.sid), 15000).catch(() => null);
  if (stopped) run.check('worker_announces_screen_share_stop');
  else run.fail('worker_announces_screen_share_stop', { stopEventReceived: false });

  run.step('leave');
  for (const { account, id } of sessions.splice(0)) {
    await json(`/rooms/${voice}/voice/leave?voice_session_id=${id}`, { method: 'DELETE', token: account.token, status: 204 });
  }
  run.check('both_sessions_leave');
} catch (caught) {
  error = caught;
} finally {
  if (shareId && page) await ipc('native_screen_stop', { id: shareId }).catch(() => {});
  for (const { account, id } of sessions) {
    await json(`/rooms/${voice}/voice/leave?voice_session_id=${id}`, { method: 'DELETE', token: account.token, status: 204 }).catch(() => {});
  }
  await Promise.allSettled(rooms.map(room => room.disconnect()));
  for (const { socket } of sockets) socket.terminate();
  await browser?.close().catch(() => {});
  if (child && child.exitCode === null) { child.kill(); await Promise.race([once(child, 'exit'), delay(5000)]); }
  windows?.kill();
  if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 }).catch(() => {});
  await run.finish(error, () => cleanupRun(db, mark));
  await Promise.race([rtc.dispose(), delay(8000)]).catch(() => {});
}
