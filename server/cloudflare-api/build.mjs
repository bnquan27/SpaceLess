import { mkdirSync, copyFileSync, writeFileSync } from 'node:fs';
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
const save = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
save(join(output, 'config.json'), { buildContext: { isPreview: false } });
save(join(worker, 'worker.config.json'), {
  name: 'spaceless-staging-api',
  compatibilityDate: '2026-11-20',
  compatibilityFlags: ['global_fetch_strictly_public'],
  workersDev: true,
  previewUrls: false,
  triggers: [{ type: 'scheduled', schedule: '* * * * *' }],
  placement: { region: 'aws:ap-southeast-1' },
  observability: { enabled: true, redactQueryString: true, logs: { enabled: true, invocationLogs: true }, traces: { enabled: true } },
  env: {
    SPACELESS_PUBLIC_API: { type: 'text', value: 'true' },
    ...(process.env.RECOVERY_BACKEND_ORIGIN ? { RECOVERY_BACKEND_ORIGIN: {type:'text',value:process.env.RECOVERY_BACKEND_ORIGIN} } : {}),
    DB: { type: 'hyperdrive', id: 'c641ba4a4eda487fb16178160eb9c2bf' },
    DB_CACHED: { type: 'hyperdrive', id: '0ecc51d213b3438daefc8d1110fe2ff2' },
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
    ].map(name => [name, { type: 'secret' }])),
  },
  exports: Object.fromEntries(['AuthApi', 'UserSockets', 'MessageOutbox'].map(name => [name, { type: 'durable-object', storage: 'sqlite' }])),
  manifest: { type: 'complete', mainModule: 'index.js', modules: { 'index.js': { type: 'esm' }, 'index_bg.wasm': { type: 'wasm' } } },
});
