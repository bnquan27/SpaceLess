import { readFileSync, appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { marker, json, cleanupRun, registerAccounts, database } from '../../staging-qa.mjs';
import { sample, score } from './score.mjs';

const dir = process.argv[2], out = join(dir, 'gemini.jsonl');
const rows = JSON.parse(readFileSync(join(dir, 'manifest.json')));
const done = new Set(existsSync(out) ? readFileSync(out, 'utf8').trim().split('\n').map(s => JSON.parse(s).id) : []);
const groups = Array.from({length:30}, (_, i) => rows.filter((r,j) => j%30===i && !done.has(r.id))).filter(g=>g.length);
const mark = marker('masr'), db = database();

async function run(token, group) {
  const url = new URL('wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained');
  url.searchParams.set('access_token', (await json('/assistant/token', {method:'POST',token})).name);
  const t0 = performance.now();
  const ws = new WebSocket(url);
  ws.binaryType = 'arraybuffer';
  const send = value => ws.send(JSON.stringify(value));
  let ready = false, error, txt, last, turn, usage;
  ws.onopen = () => send({setup:{
    model:'models/gemini-4-live', generationConfig:{responseModalities:['AUDIO']},
    systemInstruction:{parts:[{text:'Đây là bài kiểm tra âm thanh. Sau mỗi câu chỉ nói một từ vâng.'}]},
    inputAudioTranscription:{languageCodes:['vi-VN','en-US']},
    realtimeInputConfig:{automaticActivityDetection:{prefixPaddingMs:240,silenceDurationMs:600,endOfSpeechSensitivity:'END_SENSITIVITY_LOW'}}
  }});
  ws.onerror = () => error = 'socket';
  ws.onclose = e => error = 'closed-'+e.code;
  ws.onmessage = e => {
    const m = JSON.parse(Buffer.from(e.data).toString());
    if (m.error) error = m.error.status;
    if (m.setupComplete) ready = true;
    if (m.usageMetadata) usage = m.usageMetadata;
    const c = m.serverContent;
    if (c?.inputTranscription?.text) {
      txt += c.inputTranscription.text;
      last = performance.now();
    }
    if (c?.turnComplete) turn = true;
  };
  try {
    while (!ready && !error && performance.now()-t0<15000) await wait(20);
    if (!ready) throw Error(error || 'setup');
    const setupMs = Math.round(performance.now()-t0);
    for (const row of group) {
      txt = ''; turn = false; usage = null; last = null;
      const pcm = sample(dir,row).subarray(44);
      const input = Buffer.concat([pcm,Buffer.alloc(22400)]);
      const start = performance.now();
      for (let i = 0; i < input.length && !error; i += 1280) {
        send({realtimeInput:{audio:{mimeType:'audio/pcm;rate=16000',data:input.subarray(i,i+1280).toString('base64')}}});
        await wait(Math.max(0, start+Math.min(i+1280,input.length)/32-performance.now()));
      }
      send({realtimeInput:{audioStreamEnd:true}});
      const end = start+row.ms;
      while (!turn && !error && performance.now()-end<6500) await wait(20);
      await wait(250);
      if (error) throw Error(error);
      const result = {...score(row.id,txt),ms:last?Math.max(0,Math.round(last-end)):null,turn,setupMs,usage};
      appendFileSync(out, JSON.stringify(result)+'\n');
      console.log(row.id,result.errors,result.ms,turn);
      if (!turn) return group.slice(group.indexOf(row)+1);
    }
  } finally { ws.close(); }
}

try {
  await db.connect();
  const [owner] = await registerAccounts(mark,1);
  let count = 0;
  const jobs = new Set();
  while (groups.length || jobs.size) {
    if (jobs.size >= 4 || !groups.length) {
      await Promise.race(jobs);
      continue;
    }
    if (count++ >= Number(process.argv[3] ?? 70)) break;
    const group = groups.shift();
    const task = run(owner.token,group).then(rest => {
      if (rest?.length) groups.push(rest);
    }).catch(e => console.log('unavailable',group[0].id,e.status ?? e.name));
    jobs.add(task);
    task.finally(()=>jobs.delete(task));
    await wait(6800);
  }
  await Promise.all(jobs);
} finally {
  if (db.processID) console.log(await cleanupRun(db,mark));
  else await db.end();
}
