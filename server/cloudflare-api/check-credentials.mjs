import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const literal = /(?:\bpassword_hash\s*\(\s*|\bpassword_login\s*\([^,]+,\s*|\bField::(?:Password|Confirm)\s*,\s*)&?\s*(?:"(?:\\.|[^"\\])*"|r(#*)"[\s\S]*?"\1)(?=\s*(?:[,)]|\.(?:into|to_owned|to_string)\s*\())/g;

for (const dir of ['desktop/src', 'server/cloudflare-api/src']) {
  for (const file of readdirSync(join(root, dir), { recursive: true })) {
    if (!file.endsWith('.rs')) continue;
    const path = join(dir, file);
    const source = readFileSync(join(root, path), 'utf8');
    for (const match of source.matchAll(literal)) {
      const line = source.slice(0, match.index).split('\n').length;
      console.error(path + ':' + line + ': generate a per-test password with rand::random (desktop) or Uuid::new_v4 (Worker) instead of a literal.');
      process.exitCode = 1;
    }
  }
}
