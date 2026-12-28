import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sample, score } from './score.mjs';

const dir = process.argv[2];
const read = file => readFileSync(join(dir,file),'utf8').trim();
const manifest = JSON.parse(read('manifest.json'));
const refs = readFileSync(new URL('vi.txt',import.meta.url),'utf8').trim().split(/\r?\n/);
const sum = a => a.reduce((n,v)=>n+v,0);
function quantile(a, q) {
  return a.slice().sort((x,y)=>x-y)[Math.ceil(q*a.length)-1] ?? null;
}

assert.equal(new Set(refs).size,150);
assert.equal(manifest.length,150);
assert.equal(new Set(manifest.map(r=>r.sha256)).size,150);
for (const [i,r] of manifest.entries()) {
  assert.equal(r.id,i+1);
  assert.equal(sample(dir,r).length,44+32*r.ms);
}
const summary = {audioMs:sum(manifest.map(r=>r.ms))};
const csv = ['model,id,group,voice,noise,pause,reference,pcm_sha256,audio_ms,words,word_errors,empty,latency_ms,send_phrase'];
for (const model of ['cf','gemini','pho']) {
  const data = read(model+'.jsonl').split('\n').map(JSON.parse).sort((a,b)=>a.id-b.id);
  assert.equal(data.length,150,model);
  for (const [i,r] of data.entries()) {
    const m = manifest[i];
    assert.equal(r.id,m.id);
    assert.equal(r.words,score(r.id,'').words);
    assert.ok(r.empty || (Number.isFinite(r.ms) && r.ms>=0));
    csv.push([model,r.id,m.group,m.voice,+m.noise,+m.pause,refs[i],m.sha256,m.ms,r.words,r.errors,+r.empty,r.ms,+r.sendPhrase].join(','));
  }
  const summarize = rows => {
    const words = sum(rows.map(r=>r.words)), errors = sum(rows.map(r=>r.errors));
    const latency = rows.filter(r=>!r.empty).map(r=>r.ms);
    return {n:rows.length,words,errors,wer:+(100*errors/words).toFixed(2),
      exact:rows.filter(r=>r.errors===0).length,empty:rows.length-latency.length,
      p50:quantile(latency,0.5),p95:quantile(latency,0.95)};
  };
  const result = {all:summarize(data)};
  for (const key of ['voice','group']) {
    for (const v of new Set(manifest.map(m=>m[key]))) result[v] = summarize(data.filter((_,i)=>manifest[i][key]===v));
  }
  for (const key of ['noise','pause']) result[key] = summarize(data.filter((_,i)=>manifest[i][key]));
  result.espeak = summarize(data.filter((_,i)=>manifest[i].voice!=='piper'));
  result.short = summarize(data.filter(r=>r.words<=3));
  result.stopAsSend = data.filter((r,i)=>manifest[i].group==='stop' && r.sendPhrase).map(r=>r.id);
  result.excess = data.filter(r=>r.errors>r.words).length;
  if (model==='pho') {
    result.loadMs = data[0].load_ms;
    result.cpuMs = sum(data.map(r=>r.cpu_ms));
    result.totalMs = sum(data.map(r=>r.ms));
    result.rssMiB = Math.round(quantile(data.map(r=>r.rss),0.5)/1048576);
    result.peakMiB = Math.round(Math.max(...data.map(r=>r.peak))/1048576);
  }
  if (model==='cf') {
    result.retries = sum(data.map(r=>r.attempt-1));
    result.inferenceMs = quantile(data.map(r=>r.inferenceMs),0.5);
  }
  if (model==='gemini') {
    result.timeouts = data.filter(r=>!r.turn).length;
    result.setupMs = quantile(data.map(r=>r.setupMs),0.5);
    const usage = data.map(r=>r.usage).filter(Boolean);
    const tokens = key => sum(usage.map(u=>u[key]??0));
    const audio = key => sum(usage.map(u=>u[key]?.find(d=>d.modality==='AUDIO')?.tokenCount??0));
    result.tokens = {reported:usage.length,input:tokens('promptTokenCount'),output:tokens('responseTokenCount'),
      thoughts:tokens('thoughtsTokenCount'),audioIn:audio('promptTokensDetails'),audioOut:audio('responseTokensDetails')};
  }
  summary[model] = result;
}
writeFileSync(join(dir,'measurements.csv'),'\uFEFF'+csv.join('\r\n')+'\r\n');
writeFileSync(join(dir,'summary.json'),JSON.stringify(summary,null,2));
console.log(summary.audioMs, summary.cf.all, summary.gemini.all, summary.pho.all);
