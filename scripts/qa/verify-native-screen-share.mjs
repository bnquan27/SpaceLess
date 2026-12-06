import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { attachDesktop, desktopEnvironment } from './desktop-target.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.SPACELESS_PLAYWRIGHT || '../../.tools/qa/node_modules/playwright');
const exe = resolve(process.argv[2] ?? 'src-tauri/target/release/spaceless-app.exe');
const profile = await mkdtemp(join(await realpath(tmpdir()), 'spaceless-screen-qa-'));
const socket = createServer();
await new Promise((ok, fail) => socket.once('error', fail).listen(0, '127.0.0.1', ok));
const port = socket.address().port;
await new Promise(ok => socket.close(ok));
const prefix = `SpaceLess-screen-qa-${process.pid}-`;
const windows = spawn('powershell.exe', ['-NoProfile', '-Sta', '-NonInteractive', '-Command', `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$forms = @()
for ($i = 0; $i -lt 3; $i++) {
    $form = New-Object System.Windows.Forms.Form
    $form.Text = '${prefix}' + $i
    $form.StartPosition = 'Manual'
    $form.Location = New-Object System.Drawing.Point ((30 + $i * 130), (30 + $i * 100))
    $form.Size = New-Object System.Drawing.Size (420, 250)
    $form.BackColor = [System.Drawing.Color]::FromArgb(160, 30, 170)
    $form.Show()
    $forms += $form
}
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 100
$timer.Add_Tick({ foreach ($form in $forms) {
    $form.BackColor = if ($form.BackColor.B -eq 170) { [System.Drawing.Color]::FromArgb(160, 75, 220) } else { [System.Drawing.Color]::FromArgb(160, 30, 170) }
} })
$timer.Start()
[System.Windows.Forms.Application]::Run()
`], { windowsHide: true, stdio: ['ignore', 'ignore', 'inherit'] });
assert(windows.pid, 'Could not start the synthetic Windows capture sources');
const app = spawn(exe, [], { windowsHide: true, env: desktopEnvironment(profile, port), stdio: ['ignore', 'ignore', 'inherit'] });
let browser;
try {
  const desktop = await attachDesktop({ chromium, child: app, port, profile });
  browser = desktop.browser;
  const { page } = desktop;
  let fixtures = [];
  for (let attempts = 0; attempts < 60 && fixtures.length < 2; attempts++) {
    fixtures = await page.evaluate(async prefix => (await window.__TAURI_INTERNALS__.invoke('screen_capture_sources')).filter(source => source.name.startsWith(prefix)), prefix);
    if (fixtures.length < 2) await sleep(100);
  }
  assert(fixtures.length >= 2, 'Two synthetic windows must be visible before capture');
  const result = await page.evaluate(async fixtureIds => {
    const invoke = (command, args) => window.__TAURI_INTERNALS__.invoke(command, args);
    const image = async bytes => {
      if (!(bytes instanceof ArrayBuffer)) throw new Error(`IPC returned ${Object.prototype.toString.call(bytes)} instead of ArrayBuffer`);
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
      try {
        const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
        const context = canvas.getContext('2d'); context.drawImage(bitmap, 0, 0);
        const [red, , blue] = context.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data;
        if (red < 100 || blue < 110) throw new Error('The native frame did not contain the synthetic fixture');
        return { width: bitmap.width, height: bitmap.height, blue };
      } finally { bitmap.close(); }
    };
    let previews = 0;
    let captures = 0;
    for (let round = 0; round < 10; round++) {
      const sources = (await invoke('screen_capture_sources')).filter(source => fixtureIds.includes(source.id));
      if (sources.length !== fixtureIds.length) throw new Error(`Round ${round + 1} enumerated ${sources.length} of ${fixtureIds.length} synthetic windows`);
      const thumbnails = Promise.all(sources.map(async ({ id: sourceId }) => {
        await image(await invoke('screen_capture_thumbnail', { sourceId }));
        previews++;
      }));
      const sessionId = await invoke('screen_capture_start', { sourceId: sources[round % sources.length].id });
      try {
        const first = await image(await invoke('screen_capture_frame', { sessionId }));
        let changed = false;
        for (let frame = 0; frame < 10 && !changed; frame++) {
          const bytes = await invoke('screen_capture_frame', { sessionId });
          if (bytes.byteLength) changed = Math.abs((await image(bytes)).blue - first.blue) > 25;
        }
        if (!changed) throw new Error('Capture did not deliver a second distinct frame');
        captures++;
      } finally {
        await invoke('screen_capture_stop', { sessionId });
      }
      await thumbnails;
      if (await invoke('screen_capture_frame', { sessionId }).then(() => true, () => false)) throw new Error('Stopped capture still returned a frame');
    }
    return { previews, captures };
  }, fixtures.slice(0, 2).map(source => source.id));
  assert.deepEqual(result, { previews: 20, captures: 10 });
  const report = JSON.stringify({ ...result, result: 'PASS · Windows Graphics Capture → native IPC → decoded WebView2 pixels, frame updates, cleanup and repeated start with previews in flight' }, null, 2);
  const evidence = new URL('../../docs/qa/native-screen-share/', import.meta.url);
  await mkdir(evidence, { recursive: true });
  await writeFile(new URL('result.json', evidence), `${report}\n`);
  console.log(report);
} finally {
  await browser?.close().catch(() => {});
  app.kill();
  windows.kill();
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
}
