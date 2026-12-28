import { mkdirSync, copyFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('.', import.meta.url));
const build = spawnSync(process.env.WORKER_BUILD || 'worker-build', ['--release', '--locked'], {
  cwd: root, stdio: 'inherit',
});
if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status || 1);

const output = join(root, '.cloudflare/output/v1');
const worker = join(output, 'workers/default');
const bundle = join(worker, 'bundle');
mkdirSync(bundle, { recursive: true });
for (const name of ['index.js', 'index_bg.wasm']) copyFileSync(join(root, 'build', name), join(bundle, name));
copyFileSync(join(root, 'staging-screen/main-entry.mjs'), join(bundle, 'main-entry.js'));
const { buildSync } = createRequire(new URL('./staging-screen/package.json', import.meta.url))('esbuild');
buildSync({
  entryPoints: [join(root, 'staging-screen/index.mjs')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  external: ['cloudflare:workers'],
  banner: { js: "import {createRequire as makeRequire} from 'node:module';const require=makeRequire(import.meta.url);" },
  outfile: join(bundle, 'screen-authorization.js'),
});
buildSync({
  entryPoints: [join(root, 'staging-screen/google-chat.mjs')],
  bundle: true,
  platform: 'browser',
  format: 'esm',
  outfile: join(bundle, 'google-chat.js'),
});
buildSync({
  entryPoints: [join(root, 'staging-screen/browser.mjs')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  external: ['cloudflare:workers'],
  minify: true,
  outfile: join(bundle, 'browser.js'),
});
const save = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
save(join(output, 'config.json'), { buildContext: { isPreview: false } });
save(join(worker, 'worker.config.json'), {
  name: 'spaceless-staging-api',
  compatibilityDate: '2026-11-20',
  compatibilityFlags: ['global_fetch_strictly_public', 'nodejs_compat'],
  workersDev: true,
  previewUrls: false,
  triggers: [{ type: 'scheduled', schedule: '* * * * *' }],
  placement: { region: 'aws:ap-southeast-1' },
  observability: { enabled: true, redactQueryString: true, logs: { enabled: true, invocationLogs: true }, traces: { enabled: true } },
  env: {
    PASSWORD_RESET_URL: { type: 'text', value: 'https://spaceless.whgaming200.workers.dev/reset-password/members' },
    SPACELESS_PUBLIC_API: { type: 'text', value: 'true' },
    GEMINI_API_KEY: { type: 'secrets-store-secret', storeId: 'e8e57a55e0124e77818fe1a966796515', secretName: 'GEMINI_API_KEY' },
    DB: { type: 'hyperdrive', id: 'c641ba4a4eda487fb16178160eb9c2bf' },
    DB_CACHED: { type: 'hyperdrive', id: '0ecc51d213b3438daefc8d1110fe2ff2' },
    BROWSER: { type: 'browser' },
    MOCHI_BROWSER: { type: 'durable-object', worker: 'spaceless-staging-api', exportName: 'MochiBrowser' },
    AUTH_API: { type: 'durable-object', worker: 'spaceless-staging-api', exportName: 'AuthApi' },
    USER_SOCKETS: { type: 'durable-object', worker: 'spaceless-staging-api', exportName: 'UserSockets' },
    MESSAGE_OUTBOX: { type: 'durable-object', worker: 'spaceless-staging-api', exportName: 'MessageOutbox' },
    FILES: { type: 'r2', name: 'spaceless-staging-files' },
    R2_ACCOUNT_ID: { type: 'text', value: 'bd7f6b87904187809fde770b58f4b8ad' },
    R2_BUCKET: { type: 'text', value: 'spaceless-staging-files' },
    LIVEKIT_URL: { type: 'text', value: 'wss://spaceless-62xlfvrn.livekit.cloud' },
    LIVEKIT_CLOUD_REVOCATION: { type: 'text', value: 'true' },
    ...Object.fromEntries([
      'STAGING_GATE_TOKEN', 'APP_JWT_SECRET', 'FILE_GATEWAY_SECRET',
      'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'GOOGLE_OAUTH_CLIENT_ID',
      'GOOGLE_OAUTH_CLIENT_SECRET', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET',
      'GMAIL_USERNAME', 'GMAIL_APP_PASSWORD',
    ].map(name => [name, { type: 'secret' }])),
  },
  exports: Object.fromEntries(['AuthApi', 'UserSockets', 'MessageOutbox', 'ScreenSession', 'MochiBrowser'].map(name => [name, { type: 'durable-object', storage: 'sqlite' }])),
  manifest: { type: 'complete', mainModule: 'main-entry.js', modules: { 'browser.js': { type: 'esm' }, 'google-chat.js': { type: 'esm' }, 'main-entry.js': { type: 'esm' }, 'screen-authorization.js': { type: 'esm' }, 'index.js': { type: 'esm' }, 'index_bg.wasm': { type: 'wasm' } } },
});
