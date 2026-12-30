import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { prepare } from './paired-run.mjs';
import { pairedScore } from './paired-score.mjs';
import { report, summarize } from './paired-report.mjs';

const row = {id:1,reference:'Gọi An',target:'An',speaker:'s1',group:'names',split:'dev'};
const good = {status:'complete',score:pairedScore(row,row.reference)};
const bad = {status:'complete',score:pairedScore(row,'Gọi Ân')};

test('a net improvement can hide a regression for names', () => {
  const samples = [
    {id:1,repeat:1,group:'names',seen:false,A:good,B:bad,C:good,D:bad},
    {id:2,repeat:1,group:'accents',seen:true,A:bad,B:good,C:bad,D:good},
    {id:3,repeat:1,group:'accents',seen:true,A:bad,B:good,C:bad,D:good}
  ];
  const result = summarize(samples);
  assert.ok(result.overall.BvsA.accuracyDelta>0);
  assert.equal(result.byGroup.names.BvsA.accuracyDelta,-1);
  assert.deepEqual(result.bySeen.false.BvsA.harmed,[{id:1,repeat:1}]);
  assert.equal(result.overall.DvsC.lost.length,1);
  assert.equal(result.overall.CvsA.accuracyDelta,0);
  assert.equal(result.overall.DvsB.accuracyDelta,0);
  assert.equal(result.controlRepeat.accuracyDelta,null);
});

test('missing branches and interrupted turns never count as blanks', () => {
  const result = summarize([{id:1,repeat:1,A:good,B:good,C:{status:'timeout'}},{id:1,repeat:2,A:bad}]);
  assert.equal(result.complete,0);
  assert.equal(result.overall.BvsA.baseline.count,1);
  assert.equal(result.overall.DvsC.accuracyDelta,null);
  assert.equal(result.missing.length,5);
  assert.equal(result.missing[0].reason,'timeout');
  assert.equal(result.controlRepeat.accuracyDelta,-1);
});

test('report validates run identity, observation keys and duplicate samples', t => {
  const dir = mkdtempSync(join(tmpdir(),'paired-report-'));
  t.after(()=>rmSync(dir,{recursive:true}));
  const pcm = Buffer.alloc(32);
  const header = Buffer.from('524946464400000057415645666d74201000000001000100803e0000007d0000020010006461746120000000','hex');
  const sample = {...row,ms:1,sha256:createHash('sha256').update(pcm).digest('hex')};
  writeFileSync(join(dir,'1.wav'),Buffer.concat([header,pcm]));
  writeFileSync(join(dir,'manifest.json'),JSON.stringify([sample]));
  writeFileSync(join(dir,'vocab.json'),'["LiveKit"]');
  const plan = prepare([dir,dir,'A']);
  mkdirSync(plan.out,{recursive:true});
  const job = plan.jobs[0];
  const record = {...good,id:1,repeat:1,sha256:sample.sha256,key:job.key};
  writeFileSync(plan.file,JSON.stringify(plan.run));
  writeFileSync(job.path,JSON.stringify([record]));
  assert.equal(report([dir,dir]).missing.length,3);
  writeFileSync(job.path,JSON.stringify([record,record]));
  assert.throws(()=>report([dir,dir]),/Resume mismatch/);
  writeFileSync(job.path,JSON.stringify([{...record,key:'wrong'}]));
  assert.throws(()=>report([dir,dir]),/Resume mismatch/);
  writeFileSync(job.path,JSON.stringify([record]));
  for (const key of ['configHash','manifestHash','appVersion','mode']) {
    writeFileSync(plan.file,JSON.stringify({...plan.run,[key]:'wrong'}));
    assert.throws(()=>report([dir,dir]),/Run mismatch/);
  }
});
