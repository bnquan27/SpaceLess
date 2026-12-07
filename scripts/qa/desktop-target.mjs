import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';

const exec = promisify(execFile);
const probe = String.raw`
$ErrorActionPreference = 'Stop'
$listeners = @(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object LocalPort -eq ([int]$env:QA_CDP_PORT))
if (!$listeners.Count) { exit 0 }
if ($listeners.Count -ne 1 -or $listeners[0].LocalAddress -ne '127.0.0.1') { throw 'Unexpected CDP listener' }
$owner = Get-CimInstance Win32_Process -Filter "ProcessId = $($listeners[0].OwningProcess)"
$match = [regex]::Match($owner.CommandLine, '(?:^|\s)--user-data-dir=(?:"([^"]+)"|(\S+))(?=\s|$)')
$dir = $match.Groups[1].Value + $match.Groups[2].Value
$profile = $env:QA_WEBVIEW_PROFILE
if ($owner.Name -ine 'msedgewebview2.exe' -or !$match.Success -or ($dir -ine $profile -and $dir -ine (Join-Path $profile 'EBWebView')) -or $owner.ParentProcessId -ne [int]$env:QA_APP_PID) { throw 'CDP listener is not the launched WebView2' }
$owner.ProcessId
`;

export function desktopEnvironment(profile, port) {
  const env = { ...process.env, WEBVIEW2_USER_DATA_FOLDER: profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1` };
  delete env.SPACELESS_DESKTOP_STAGING;
  delete env.SPACELESS_DESKTOP_STAGING_TOKEN;
  return env;
}

export function isSpaceLessPage(page) {
  return !page.isClosed() && /^https?:\/\/tauri\.localhost(?:\/|$)/.test(page.url());
}

export async function attachDesktop({ chromium, child, port, profile }) {
  assert.equal(process.platform, 'win32');
  const alive = () => assert(child.pid && child.exitCode === null && child.signalCode === null, 'QA app exited before WebView2 was verified');
  const origin = `http://127.0.0.1:${port}`;
  const env = { ...process.env, QA_CDP_PORT: String(port), QA_WEBVIEW_PROFILE: await realpath(profile), QA_APP_PID: String(child.pid) };
  const deadline = Date.now() + 15_000;
  let webviewPid;
  do {
    alive();
    const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', probe], { env, windowsHide: true, timeout: 6000 })
      .catch(() => { throw new Error('Refusing CDP: cannot verify the listener belongs to the launched SpaceLess WebView2'); });
    if (/^\d+$/.test(stdout.trim())) webviewPid = Number(stdout.trim());
    if (!webviewPid) await sleep(150);
  } while (!webviewPid && Date.now() < deadline);
  assert(webviewPid, 'No owned SpaceLess CDP listener');
  alive();
  const browser = await chromium.connectOverCDP(origin, { timeout: 5000 });
  try {
    do {
      alive();
      const pages = browser.contexts().flatMap(context => context.pages()).filter(isSpaceLessPage);
      assert(pages.length <= 1, 'Multiple SpaceLess CDP pages; refusing to choose');
      const [page] = pages;
      if (page && await page.locator('#root').count() === 1 && isSpaceLessPage(page)) {
        return { browser, page, target: { appPid: child.pid, webviewPid, port, origin: new URL(page.url()).origin } };
      }
      await sleep(100);
    } while (Date.now() < deadline);
    throw new Error('No verified SpaceLess page on owned CDP listener');
  } catch (error) {
    await browser.close().catch(() => {});
    throw error;
  }
}