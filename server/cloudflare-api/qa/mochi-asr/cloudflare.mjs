import { randomBytes, createHash } from 'node:crypto';
import { readFileSync, appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { sample, score } from './score.mjs';

const dir = process.argv[2], url = new URL('/mochi/transcribe', process.argv[3]);
if (url.protocol !== 'https:' || !url.hostname.endsWith('.workers.dev')) throw Error('Expected trial Worker');
const rows = JSON.parse(readFileSync(join(dir,'manifest.json')));
const out = join(dir,'cf.jsonl');
const done = new Set(existsSync(out) ? readFileSync(out,'utf8').trim().split('\n').map(s=>JSON.parse(s).id) : []);
const token = process.env.MOCHI_TRIAL_TOKEN ?? randomBytes(32).toString('hex');
const hash = createHash('sha256').update(token).digest('hex');
console.log('TOKEN_HASH',hash,'EXPIRES_MS',Date.now()+1800000);
const headers = {authorization:'Bearer '+token,'content-type':'audio/pcm;rate=16000'};
let ready = false;
for (let i=0;i<100 && !ready;i++) {
  await wait(4000);
  const check = await fetch(url,{method:'POST',headers,body:new Uint8Array(1),redirect:'error',signal:AbortSignal.timeout(5000)}).catch(()=>null);
  ready = check?.status===400;
}
if (!ready) throw Error('Worker unavailable');
for (const row of rows) {
  if (done.has(row.id)) continue;
  const body = sample(dir,row).subarray(44);
  for (let attempt=1;attempt<=3;attempt++) {
    const start = performance.now();
    const res = await fetch(url,{method:'POST',headers,body,redirect:'error',signal:AbortSignal.timeout(20000)}).catch(()=>null);
    if (res?.ok) {
      const {text,inferenceMs} = await res.json();
      const result = {...score(row.id,text),ms:Math.round(performance.now()-start),inferenceMs,attempt};
      appendFileSync(out,JSON.stringify(result)+'\n');
      console.log(row.id,result.errors,result.ms);
      break;
    }
    console.log('failed',row.id,res?.status);
    if (attempt===3) throw Error('Worker failed');
    await wait(4000);
  }
  await wait(550);
}
