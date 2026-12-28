import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { appendFileSync, existsSync } from 'node:fs';
import { score } from './score.mjs';

const dir = process.argv[2], out = join(dir, 'pho.jsonl');
if (existsSync(out)) throw Error('Choose a fresh output directory');
const child = spawn('python', [fileURLToPath(new URL('local.py', import.meta.url)),dir], {stdio:['ignore','pipe','inherit']});
child.on('exit', code => {process.exitCode = code ?? 1});
for await (const line of createInterface({input:child.stdout})) {
  const {text, ...row} = JSON.parse(line);
  appendFileSync(out, JSON.stringify({...row,...score(row.id,text)})+'\n');
}
