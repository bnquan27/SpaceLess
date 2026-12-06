import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const stagingApi = 'https://spaceless-staging-api.whgaming200.workers.dev/api/v1';
const project = new URL('../', import.meta.url);
const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const env = { ...process.env };

function stagingClientId() {
  let settings;
  try { settings = readFileSync(new URL('.env.staging.local', project), 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return; }
  const entry = settings.match(/^\s*(?:export\s+)?GOOGLE_OAUTH_CLIENT_ID[\t ]*=[\t ]*([^\r\n]*)/m);
  return entry?.[1].trim().replace(/^(['"])(.*)\1$/, '$2');
}

try {
  if (!args.includes('--help') && !args.includes('-h')) {
    const api = (env.VITE_SPACELESS_API_URL || stagingApi).replace(/\/+$/, '');
    const clientId = env.VITE_GOOGLE_CLIENT_ID || env.GOOGLE_OAUTH_CLIENT_ID || (api === stagingApi ? stagingClientId() : undefined);
    if (!clientId || clientId.length > 255 || !/^[A-Za-z0-9-]+\.apps\.googleusercontent\.com$/.test(clientId)) {
      throw new Error('Thiếu OAuth Client ID công khai hợp lệ cho bản desktop. Hãy đặt VITE_GOOGLE_CLIENT_ID cho API đang dùng.');
    }
    env.VITE_GOOGLE_CLIENT_ID = clientId;
  }

  const build = spawnSync(process.execPath, [require.resolve('@tauri-apps/cli/tauri.js'), 'build', ...args], {
    cwd: fileURLToPath(project), env, stdio: 'inherit',
  });
  if (build.error) throw build.error;
  process.exitCode = build.status ?? 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
