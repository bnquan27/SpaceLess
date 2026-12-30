import test from 'node:test';
import childProcess from 'node:child_process';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { prepare, replay } from './paired-run.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'paired-'));
  t.after(() => rmSync(dir,{recursive:true}));
  const wav = Buffer.alloc(44+3200);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length-8,4);
  wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20);
  wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(16000,24);
  wav.writeUInt32LE(32000,28);
  wav.writeUInt16LE(2,32);
  wav.writeUInt16LE(16,34);
  wav.write('data',36);
  wav.writeUInt32LE(wav.length-44,40);
  const sha256 = createHash('sha256').update(wav.subarray(44)).digest('hex');
  const rows = [1,2].map(id => {
    writeFileSync(join(dir,id+'.wav'),wav);
    return {id,sha256,ms:100,speaker:'S1',group:'names',split:'dev',reference:'Đổi cho tôi',target:'tôi'};
  });
  writeFileSync(join(dir,'manifest.json'),JSON.stringify(rows));
  return [dir,dir,'A'];
}

test('rejects invalid args, changed setup and PCM before connecting', t => {
  const args = fixture(t);
  assert.throws(() => prepare([...args,'--repeat','0']));
  const plan = prepare(args);
  mkdirSync(plan.out,{recursive:true});
  writeFileSync(plan.file,JSON.stringify(plan.run));
  const vocab = join(plan.dir,'vocabulary.json');
  writeFileSync(vocab,'["LiveKit"]');
  assert.throws(() => prepare([...args,'--vocabulary',vocab]),/Run mismatch/);
  writeFileSync(join(plan.dir,'2.wav'),Buffer.alloc(45));
  assert.throws(() => prepare(args),/PCM mismatch/);
});

test('rejects incompatible desktop exports and overlapping speakers', t => {
  const args = fixture(t);
  const file = join(args[0],'setup.json');
  const {appVersion,model} = prepare(args).run;
  for (const version of ['old',appVersion]) {
    writeFileSync(file,JSON.stringify({appVersion:version,setup:{model,tools:[{functionDeclarations:[]}]}}));
    assert.throws(() => prepare([...args,'--setup',file]),/Unexpected desktop setup/);
  }
  const manifest = join(args[0],'manifest.json');
  const rows = JSON.parse(readFileSync(manifest));
  rows[1].split = 'test';
  writeFileSync(manifest,JSON.stringify(rows));
  assert.throws(() => prepare(args),/Split overlap/);
});

test('approved examples add one instruction only and exclude held-out answers', t => {
  const args = fixture(t);
  const file = fileURLToPath(new URL('./examples.vi.json',import.meta.url));
  const baseline = prepare(args);
  const variant = prepare([...args,'--examples',file]);
  assert.notEqual(variant.run.configHash,baseline.run.configHash);
  assert.match(variant.setup.systemInstruction.parts.pop().text,/mua sữa/);
  assert.deepEqual(variant.setup,baseline.setup);
  assert.deepEqual(prepare(args).setup,baseline.setup);
  const set = JSON.parse(readFileSync(file));
  const copy = join(args[0],'other.json');
  writeFileSync(copy,JSON.stringify({...set,examples:set.examples.filter(e=>e.correct!==e.heard)}));
  assert.throws(() => prepare([...args,'--examples',copy]),/Unapproved/);
  const path = join(args[0],'manifest.json');
  const rows = JSON.parse(readFileSync(path));
  for (const row of rows) row.split = 'test';
  rows[0].reference = set.examples[0].correct.toUpperCase();
  writeFileSync(path,JSON.stringify(rows));
  assert.throws(() => prepare([...args,'--examples',file]),/overlaps/);
});

async function simulate(plan, failure) {
  const sent = [];
  let clock = 0, stage = -1;
  let streamEnd;
  const ws = {send:data => {
    const message = JSON.parse(data);
    sent.push(message);
    if (message.realtimeInput?.audioStreamEnd) streamEnd = clock;
  },close:() => ws.closed = true};
  const emit = data => ws.onmessage({data:JSON.stringify(data)});
  const sleep = async ms => {
    clock += ms;
    if (stage === -1) {
      ws.onopen();
      emit({setupComplete:{}});
      stage = 0;
    } else if (ms === 250) {
      if (failure === 'late') emit({serverContent:{inputTranscription:{text:'muộn'}}});
      stage = 0;
    } else if (++stage === 4) {
      if (failure === 'disconnect') return ws.onclose();
      emit({serverContent:{inputTranscription:{text:'Đổi'}}});
      emit({serverContent:{outputTranscription:{text:'Đang nghe'}}});
      emit({toolCall:{functionCalls:[{id:'1',name:'sendMessageToUser',args:{draft:'secret'}}]}});
      emit({serverContent:{inputTranscription:{text:'Đổi cho'}}});
      emit({serverContent:{inputTranscription:{text:' tôi'}}});
    } else if (stage === 8 && failure !== 'timeout') emit({serverContent:{turnComplete:true}});
  };
  const observations = await replay(ws,plan,plan.jobs[0],()=>clock,sleep);
  assert.ok(ws.closed);
  return {observations,sent,streamEnd};
}

test('continuous and legacy sessions score identical input and stub tools locally', async t => {
  const args = fixture(t);
  for (const legacy of [false,true]) {
    const flags = legacy ? [...args,'--legacy'] : args;
    const plan = prepare(flags);
    assert.deepEqual(plan.jobs.map(job => job.row.id),[1,2]);
    const {observations,sent,streamEnd} = await simulate(plan);
    assert.equal(sent.filter(m=>m.realtimeInput?.audioStreamEnd).length,1);
    assert.equal(streamEnd,legacy ? 820 : 1070);
    assert.equal(sent.find(m=>m.toolResponse).toolResponse.functionResponses[0].response.status,'ignored');
    assert.equal(observations.length,1);
    assert.equal(observations[0].score.original.errors,0);
    assert.equal(observations[0].lastMs,60);
    assert.equal(observations[0].turnMs,220);
    assert.doesNotMatch(JSON.stringify(observations),/Đổi|secret/);
    mkdirSync(plan.out,{recursive:true});
    writeFileSync(plan.file,JSON.stringify(plan.run));
    writeFileSync(plan.jobs[0].path,JSON.stringify(observations));
    assert.deepEqual(prepare(flags).jobs.map(job => job.row.id),[2]);
    assert.equal(prepare([...flags,'--repeat','2']).jobs.length,3);
  }
});

test('previous multi-sample results never resume isolated sessions', t => {
  const args = fixture(t);
  for (const config of ['A','B']) {
    const previous = join(args[0],config,'continuous');
    mkdirSync(previous,{recursive:true});
    writeFileSync(join(previous,'run.json'),'{}');
    writeFileSync(join(previous,'1-1.json'),'[]');
    const plan = prepare([args[0],args[1],config]);
    assert.equal(plan.out,join(args[0],'isolated',config,'continuous'));
    assert.equal(plan.jobs.length,2);
  }
});

test('late text, timeouts and disconnects stop the session without scoring blanks', async t => {
  const plan = prepare(fixture(t));
  for (const [failure,status] of [['late','ambiguous'],['disconnect','connection'],['timeout','timeout']]) {
    const {observations} = await simulate(plan,failure);
    assert.equal(observations.length,1);
    assert.equal(observations[0].status,status);
    assert.equal(observations[0].score,null);
  }
});

test('behavior allows longer spoken replies without extending recognition', async t => {
  const plan = prepare(fixture(t));
  assert.equal((await simulate(plan,'timeout')).streamEnd,6870);
  plan.run.mode = 'behavior';
  const {streamEnd,sent} = await simulate(plan,'timeout');
  assert.equal(streamEnd,30370);
  assert.equal(sent[1].clientContent.turns.length,2);
});

test('display scoring uses the same UTF-8 input once and binds resume to the executable', async t => {
  const args = fixture(t);
  const exe = join(args[0],'display.exe');
  writeFileSync(exe,'fixture');
  const plan = prepare([...args,'--display-exe',exe]);
  assert.ok(!('displayHash' in prepare(args).run));
  assert.equal(plan.run.displayHash,createHash('sha256').update('fixture').digest('hex'));
  const spawn = t.mock.method(childProcess,'spawnSync',(path,argv,options) => {
    assert.equal(path,exe);
    assert.deepEqual(argv,[]);
    assert.deepEqual(options.input,Buffer.from('Đổi cho tôi'));
    return {status:0,stdout:Buffer.from('Đổi cho Tú'),stderr:Buffer.alloc(0)};
  });
  const {observations} = await simulate(plan);
  assert.equal(spawn.mock.callCount(),1);
  assert.equal(observations[0].score.original.hits,1);
  assert.equal(observations[0].score.display.hits,0);
  assert.equal(observations[0].score.harmed,1);
  assert.doesNotMatch(JSON.stringify(observations),/Đổi|Tú/);
  await simulate(plan,'timeout');
  assert.equal(spawn.mock.callCount(),1);
  for (const failure of [{status:1},{stderr:Buffer.from('private')},{stdout:Buffer.alloc(0)},{stdout:Buffer.from([255])}]) {
    spawn.mock.mockImplementation(()=>({status:0,stdout:Buffer.from('ok'),stderr:Buffer.alloc(0),...failure}));
    await assert.rejects(simulate(plan),/Display correction failed|not valid/);
  }
  mkdirSync(plan.out,{recursive:true});
  writeFileSync(plan.file,JSON.stringify(plan.run));
  writeFileSync(exe,'changed');
  assert.throws(()=>prepare([...args,'--display-exe',exe]),/Run mismatch/);
});
