import { createHash } from 'node:crypto';
import childProcess from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { marker, json, cleanupRun, registerAccounts, database } from '../../staging-qa.mjs';
import { sample } from './score.mjs';
import { pairedScore } from './paired-score.mjs';

const read = file => JSON.parse(readFileSync(file, 'utf8'));
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const model = 'models/gemini-4-live';
const appVersion = readFileSync(new URL('../../../../desktop/Cargo.toml', import.meta.url),'utf8').match(/^version = "([^"]+)"/m)[1];
const toolNames = 'openChannel listChannels listRooms disconnectAssistant joinChat joinVoice prepareScreenShare readLatestMessage replyByDictation sendMessageToUser renameAssistant setNickname recallMessage sendMessageToChannel setVoiceMic showImages replaceImages confirmWebMessage prepareWebMessage finishWebMessage webBrowser';
const history = {clientContent:{turns:[
  {role:'user',parts:[{text:'Xin chào'}]}, {role:'model',parts:[{text:'Chào bạn'}]}
],turnComplete:true}};

export function prepare(args) {
  const {values, positionals} = parseArgs({args,allowPositionals:true,options:{
    repeat:{type:'string',default:'1'}, vocabulary:{type:'string'}, setup:{type:'string'}, examples:{type:'string'},
    legacy:{type:'boolean',default:false}, live:{type:'boolean',default:false}, 'display-exe':{type:'string'}
  }});
  const [dir,root,config] = positionals;
  if (positionals.length !== 3 || !/^[a-z0-9_-]+$/i.test(config) || !/^(?:[1-9]|10)$/.test(values.repeat))
    throw Error('Expected dataset, output, configuration ID and 1-10 repeats');
  let setup = {
    model, generationConfig:{responseModalities:['AUDIO']},
    systemInstruction:{parts:[{text:'Đây là bài kiểm tra âm thanh. Sau mỗi câu chỉ nói một từ vâng.'}]},
    inputAudioTranscription:{languageCodes:['vi-VN','en-US']},
    realtimeInputConfig:{automaticActivityDetection:{prefixPaddingMs:240,silenceDurationMs:600,endOfSpeechSensitivity:'END_SENSITIVITY_LOW'}}
  };
  if (values.setup) {
    const exported = read(values.setup);
    setup = exported.setup;
    if (exported.appVersion !== appVersion || setup.model !== model || setup.tools?.length !== 1 ||
        setup.tools[0].functionDeclarations?.map(t => t.name).join(' ') !== toolNames ||
        setup.historyConfig?.initialHistoryInClientContent !== true) throw Error('Unexpected desktop setup');
  }
  if (values.vocabulary) {
    const vocabulary = read(values.vocabulary);
    if (!Array.isArray(vocabulary) || vocabulary.length > 100 ||
        vocabulary.some(v => typeof v !== 'string' || !v.trim())) throw Error('Invalid vocabulary');
    if (vocabulary.length) setup.inputAudioTranscription.customVocabulary = vocabulary;
  }
  const rows = read(join(dir,'manifest.json'));
  if (!Array.isArray(rows) || !rows.length) throw Error('Missing cases');
  if (values.examples) {
    const set = read(values.examples);
    const approved = read(new URL('./examples.vi.json',import.meta.url));
    if (hash(set) !== hash(approved) || !set.examples.some(e => e.heard === e.correct))
      throw Error('Unapproved examples or missing control');
    const normalize = s => s.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}0-9]+/gu)?.join(' ');
    const heldOut = new Set(rows.filter(row => row.split !== 'dev').map(row => normalize(row.reference)));
    if (set.examples.some(e => [e.context,e.heard,e.correct].some(s => heldOut.has(normalize(s)))))
      throw Error('Example overlaps held-out data');
    const lines = set.examples.map(e => e.context+' | '+e.heard+' → '+e.correct);
    setup.systemInstruction.parts.push({text:['Ví dụ phiên âm tiếng Việt theo ngữ cảnh ('+set.version+'). Giữ nguyên từ đã đúng.',...lines].join('\n')});
  }
  const ids = new Set(), splits = new Map();
  for (const row of rows) {
    if (!Number.isSafeInteger(row.id) || row.id < 1 || ids.has(row.id) ||
        ![row.speaker,row.group,row.split,row.reference].every(v => typeof v === 'string' && v.trim()) ||
        !Number.isFinite(row.ms) || row.ms <= 0) throw Error('Invalid case');
    ids.add(row.id);
    for (const key of ['speaker','family','sha256','reference']) {
      if (!row[key]) continue;
      const name = key + ':' + row[key].normalize('NFC').toLowerCase();
      if (splits.has(name) && splits.get(name) !== row.split) throw Error('Split overlap');
      splits.set(name,row.split);
    }
    pairedScore(row,'');
    const wav = sample(dir,row);
    if (wav.length <= 44 || wav.length%2 || wav.toString('ascii',0,4) !== 'RIFF' ||
        wav.toString('ascii',8,16) !== 'WAVEfmt ' || wav.toString('ascii',36,40) !== 'data' ||
        wav.readUInt32LE(40) !== wav.length-44 || wav.readUInt16LE(20) !== 1 || wav.readUInt16LE(22) !== 1 ||
        wav.readUInt32LE(24) !== 16000 || wav.readUInt16LE(34) !== 16 || Math.abs((wav.length-44)/32-row.ms)>1)
      throw Error('Expected mono PCM16 at 16 kHz');
  }
  const legacy = values.legacy;
  const run = {session:'isolated',config,appVersion,model,legacy,mode:values.setup?'behavior':'recognition',
    configHash:hash({setup,legacy,history:values.setup?history:null}),manifestHash:hash(rows)};
  const displayExe = values['display-exe'] == null ? null : resolve(values['display-exe']);
  if (displayExe) run.displayHash = createHash('sha256').update(readFileSync(displayExe)).digest('hex');
  const out = join(root,'isolated',config,legacy?'legacy':'continuous');
  const file = join(out,'run.json');
  if (existsSync(file) && hash(read(file)) !== hash(run)) throw Error('Run mismatch');
  const jobs = [];
  for (let repeat = 1; repeat <= Number(values.repeat); repeat++) {
    for (const row of rows) {
      const path = join(out,repeat+'-'+row.id+'.json');
      const key = hash([run,row.id,repeat,row.sha256]);
      if (existsSync(path)) {
        const saved = read(path);
        if (!Array.isArray(saved) || saved.length !== 1 || saved[0].key !== key) throw Error('Resume mismatch');
        if (saved[0].status === 'complete') continue;
      }
      jobs.push({repeat,row,path,key});
    }
  }
  return {run,jobs,out,file,setup,dir,displayExe,live:values.live};
}

function displayText(exe, raw) {
  if (!exe) return raw;
  const result = childProcess.spawnSync(exe,[],{input:Buffer.from(raw),windowsHide:true,timeout:5000});
  if (result.error || result.status !== 0 || result.stderr.length || (!result.stdout.length && raw.length))
    throw Error('Display correction failed');
  return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(result.stdout);
}

export function receive(turn, content, now) {
  const text = content.inputTranscription?.text;
  if (turn.end != null && (text || content.turnComplete)) turn.ambiguous = true;
  if (text && !turn.ambiguous) {
    const current = turn.text.trim();
    const rest = text.slice(current.length);
    if (current && text.startsWith(current) && (!rest || /^[^\p{L}\p{N}]/u.test(rest)))
      turn.text = turn.text.trimEnd()+rest;
    else turn.text += /\s$/u.test(turn.text) ? text.trimStart() : text;
    turn.last = now;
  }
  if (content.turnComplete) turn.end = now;
}

export async function replay(ws, plan, job, now = () => performance.now(), sleep = wait) {
  const {run,dir,setup} = plan;
  const {row,key} = job;
  let ready = false, failed = false, turn;
  const send = value => ws.send(JSON.stringify(value));
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => send({setup});
  ws.onerror = ws.onclose = () => failed = true;
  ws.onmessage = event => {
    try {
      const m = JSON.parse(Buffer.from(event.data).toString());
      if (m.error) failed = true;
      if (m.setupComplete) ready = true;
      if (m.serverContent && turn) receive(turn,m.serverContent,now());
      if (m.toolCall) send({toolResponse:{functionResponses:m.toolCall.functionCalls.map(({id,name}) =>
        ({id,name,response:{status:'ignored'},scheduling:'SILENT'}))}});
    } catch { failed = true; }
  };
  try {
    const opened = now();
    while (!ready && !failed && now()-opened<15000) await sleep(20);
    if (!ready || failed) throw Error('Gemini setup failed');
    if (run.mode === 'behavior') send(history);
    turn = {text:''};
    const pcm = sample(dir,row).subarray(44);
    const input = Buffer.concat([pcm,Buffer.alloc(22400)]);
    const start = now(), end = start+pcm.length/32;
    for (let i = 0; i < input.length && !failed && !turn.ambiguous; i += 1280) {
      send({realtimeInput:{audio:{mimeType:'audio/pcm;rate=16000',data:input.subarray(i,i+1280).toString('base64')}}});
      await sleep(Math.max(0,start+Math.min(i+1280,input.length)/32-now()));
    }
    if (run.legacy && !failed) send({realtimeInput:{audioStreamEnd:true}});
    const timeout = run.mode === 'behavior' ? 30000 : 6500;
    while (turn.end == null && !failed && now()-end < timeout) await sleep(20);
    await sleep(250);
    const status = failed ? 'connection' : turn.ambiguous || turn.end < end ? 'ambiguous' :
      turn.end == null ? 'timeout' : 'complete';
    const elapsed = t => t == null ? null : Math.max(0,Math.round(t-end));
    if (!run.legacy && !failed) send({realtimeInput:{audioStreamEnd:true}});
    return [{key,id:row.id,repeat:job.repeat,sha256:row.sha256,status,lastMs:elapsed(turn.last),turnMs:elapsed(turn.end),
      score:status === 'complete' ? pairedScore(row,turn.text,displayText(plan.displayExe,turn.text)) : null}];
  } finally { ws.close(); }
}

async function main() {
  const plan = prepare(process.argv.slice(2));
  const cases = plan.jobs.map(j => j.row);
  console.log({sessions:plan.jobs.length,turns:cases.length,audioSeconds:cases.reduce((s,r)=>s+r.ms+700,0)/1000});
  if (!plan.live || !cases.length) return;
  mkdirSync(plan.out,{recursive:true});
  if (!existsSync(plan.file)) writeFileSync(plan.file,JSON.stringify(plan.run),{flag:'wx'});
  const mark = marker('masr'), db = database();
  try {
    await db.connect();
    const [owner] = await registerAccounts(mark,1);
    for (const job of plan.jobs) {
      const url = new URL('wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained');
      url.searchParams.set('access_token',(await json('/assistant/token',{method:'POST',token:owner.token})).name);
      const observations = await replay(new WebSocket(url),plan,job);
      writeFileSync(job.path+'.tmp',JSON.stringify(observations));
      renameSync(job.path+'.tmp',job.path);
      console.log(job.repeat,job.row.id,observations[0].status);
      if (observations[0].status !== 'complete') process.exitCode = 1;
      await wait(6800);
    }
  } finally {
    if (db.processID) console.log(await cleanupRun(db,mark));
    else await db.end();
  }
}

if (import.meta.main) await main();
