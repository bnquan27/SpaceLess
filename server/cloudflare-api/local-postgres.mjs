import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function startPostgres(port) {
  if (port === 55440) throw new Error('Reserved PostgreSQL port');
  const root = fileURLToPath(new URL('./target/', import.meta.url));
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, 'local-pg-'));
  const data = join(dir, 'data');
  const pwfile = join(dir, 'password');
  const password = randomBytes(32).toString('hex');
  const run = (command, args) => execFileSync(
    join(process.env.SPACELESS_PG_BIN || '', command),
    ['-D', data, ...args], { windowsHide: true, stdio: ['ignore', 'ignore', 'inherit'] },
  );
  writeFileSync(pwfile, password + '\n', { flag: 'wx', mode: 0o600 });
  try {
    run('initdb', ['-U', 'postgres', '-E', 'UTF8', '--locale=C', '--auth=scram-sha-256', '--pwfile', pwfile]);
  } finally {
    unlinkSync(pwfile);
  }
  run('pg_ctl', ['-l', join(data, 'local.log'), '-o', '-h 127.0.0.1 -p ' + port, '-w', 'start']);
  process.once('exit', () => {
    run('pg_ctl', ['-w', 'stop']);
    rmSync(dir, { recursive: true });
  });
  return new URL(`postgresql://postgres:${password}@127.0.0.1:${port}/postgres`);
}
