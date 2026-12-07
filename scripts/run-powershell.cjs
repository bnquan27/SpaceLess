const { spawnSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const { join, resolve, dirname } = require('node:path');

const [script, ...args] = process.argv.slice(2);
if (!script) { console.error('A PowerShell script path is required.'); process.exit(1); }
const candidates = ['pwsh'];
if (process.platform === 'win32') {
  if (process.env.ProgramFiles) candidates.push(join(process.env.ProgramFiles, 'PowerShell', '7', 'pwsh.exe'));
  candidates.push(join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'));
}
for (const command of candidates) {
  if (command !== 'pwsh' && !existsSync(command)) continue;
  const env = { ...process.env };
  if (command.toLowerCase().endsWith('powershell.exe')) {
    env.PSModulePath = [join(dirname(command), 'Modules'), process.env.ProgramFiles && join(process.env.ProgramFiles, 'WindowsPowerShell', 'Modules'), process.env.USERPROFILE && join(process.env.USERPROFILE, 'Documents', 'WindowsPowerShell', 'Modules')].filter(Boolean).join(';');
  }
  const probe = spawnSync(command, ['-NoProfile', '-Command', 'exit 0'], { env, stdio: 'ignore', windowsHide: true });
  if (probe.error || probe.status !== 0) continue;
  const result = spawnSync(command, ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', resolve(script), ...args], { env, stdio: 'inherit', windowsHide: true });
  if (result.error) { console.error('Could not launch the PowerShell script.'); process.exit(1); }
  process.exit(result.status ?? 1);
}
console.error('PowerShell was not found. Install PowerShell or enable Windows PowerShell.');
process.exit(1);
