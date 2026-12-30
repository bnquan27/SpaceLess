import { existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { prepare } from './paired-run.mjs';

const read = file => JSON.parse(readFileSync(file,'utf8'));
const ratio = (a,b) => b ? a/b : null;
const variants = ['A','B','C','D'];

function totals(records) {
  const sum = key => records.reduce((n,r) => n+Number(r.score.original[key]),0);
  const times = records.filter(r=>!r.score.original.empty && r.lastMs != null).map(r=>r.lastMs).sort((a,b)=>a-b);
  return {count:records.length,hits:sum('hits'),targets:sum('targets'),accuracy:ratio(sum('hits'),sum('targets')),
    wer:ratio(sum('errors'),sum('words')),cer:ratio(sum('charErrors'),sum('chars')),empty:sum('empty'),
    caseErrors:sum('caseErrors'),p95Ms:times[Math.ceil(times.length*0.95)-1] ?? null};
}

function compare(samples, before, after) {
  const paired = samples.filter(s => s[before]?.status === 'complete' && s[after]?.status === 'complete');
  const baseline = totals(paired.map(s=>s[before]));
  const candidate = totals(paired.map(s=>s[after]));
  const changes = predicate => paired.filter(s=>predicate(s[before].score.original,s[after].score.original))
    .map(({id,repeat})=>({id,repeat}));
  return {baseline,candidate,missing:samples.length-paired.length,
    accuracyDelta:baseline.targets ? candidate.accuracy-baseline.accuracy : null,
    gained:changes((a,b)=>b.hits>a.hits),lost:changes((a,b)=>b.hits<a.hits),
    harmed:changes((a,b)=>!a.errors && b.errors),fixed:changes((a,b)=>a.errors && !b.errors),
    newBlanks:changes((a,b)=>!a.empty && b.empty)};
}

function comparisons(samples) {
  return {BvsA:compare(samples,'A','B'),DvsC:compare(samples,'C','D'),
    CvsA:compare(samples,'A','C'),DvsB:compare(samples,'B','D')};
}

export function summarize(samples) {
  const missing = samples.flatMap(s=>variants.filter(v=>s[v]?.status !== 'complete')
    .map(v=>({id:s.id,repeat:s.repeat,config:v,reason:s[v]?.status ?? 'missing'})));
  const by = key => Object.fromEntries(Object.entries(Object.groupBy(samples,s=>s[key] ?? 'unknown'))
    .map(([value,group])=>[value,comparisons(group)]));
  const first = new Map(samples.filter(s=>s.repeat===1).map(s=>[s.id,s.A]));
  const repeats = samples.filter(s=>s.repeat>1).map(s=>({...s,first:first.get(s.id)}));
  return {expected:samples.length,complete:samples.filter(s=>variants.every(v=>s[v]?.status==='complete')).length,
    missing,overall:comparisons(samples),byGroup:by('group'),bySpeaker:by('speaker'),bySeen:by('seen'),
    bySplit:by('split'),controlRepeat:compare(repeats,'first','A')};
}

function options(args) {
  return parseArgs({args,allowPositionals:true,options:{
    setup:{type:'string'},vocabulary:{type:'string'},legacy:{type:'boolean'},repeat:{type:'string'},'display-exe':{type:'string'}
  }});
}

export function report(args) {
  const {positionals,values} = options(args);
  if (positionals.length !== 2) throw Error('Expected dataset and results directories');
  const [dir,root] = positionals;
  const rows = read(join(dir,'manifest.json'));
  const results = new Map();
  let repeats = 1;
  const runs = {};
  for (const config of variants) {
    const flags = [dir,root,config,'--repeat',values.repeat ?? '10'];
    if (values.legacy) flags.push('--legacy');
    if (values.setup) flags.push('--setup',values.setup);
    if (values['display-exe'] != null) flags.push('--display-exe',values['display-exe']);
    if ('BD'.includes(config)) flags.push('--vocabulary',values.vocabulary ?? join(dir,'vocab.json'));
    if ('CD'.includes(config)) flags.push('--examples',fileURLToPath(new URL('./examples.vi.json',import.meta.url)));
    const {run,out,file} = prepare(flags);
    if (!existsSync(out)) continue;
    if (!existsSync(file)) throw Error('Missing run metadata');
    runs[config] = run;
    for (const name of readdirSync(out)) {
      if (name === 'run.json' || !name.endsWith('.json')) continue;
      const records = read(join(out,name));
      if (!Array.isArray(records) || records.length !== 1) throw Error('Expected a single observation');
      const [r] = records;
      const row = rows.find(row=>row.id===r.id);
      if (!row || row.sha256 !== r.sha256 || !Number.isInteger(r.repeat) || r.repeat < 1 ||
          r.repeat > Number(values.repeat ?? 10) || name !== r.repeat+'-'+r.id+'.json') throw Error('Unexpected observation');
      if (!['connection','timeout','ambiguous','complete'].includes(r.status) ||
          (r.status === 'complete' && !r.score?.original)) throw Error('Invalid observation');
      repeats = Math.max(repeats,r.repeat);
      results.set(config+':'+name,r);
    }
  }
  repeats = Number(values.repeat ?? repeats);
  const samples = [];
  for (let repeat = 1; repeat <= repeats; repeat++) {
    for (const {id,speaker,group,seen,split} of rows) {
      const sample = {id,repeat,speaker,group,seen,split};
      for (const v of variants) sample[v] = results.get(v+':'+repeat+'-'+id+'.json');
      samples.push(sample);
    }
  }
  const result = {runs,repeats,...summarize(samples)};
  if (values['display-exe']) {
    result.display = {};
    for (const variant of Object.keys(runs)) {
      const paired = samples.map(s => {
        const raw = s[variant];
        const shown = raw?.status === 'complete' ? {...raw,score:{original:raw.score.display}} : null;
        return {id:s.id,repeat:s.repeat,raw,shown};
      });
      result.display[variant] = compare(paired,'raw','shown');
    }
  }
  return result;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const result = report(args);
  const {positionals,values} = options(args);
  const out = join(positionals[1],'isolated');
  mkdirSync(out,{recursive:true});
  const file = join(out,values.legacy?'report-legacy.json':'report.json');
  writeFileSync(file,JSON.stringify(result,null,2)+'\n');
  console.log({file,expected:result.expected,complete:result.complete,missing:result.missing.length});
}
