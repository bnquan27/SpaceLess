import fs from 'node:fs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {samePlace} from './gold.mjs'
import {paired} from './stats.mjs'
import {cache,wasm,json} from '../v101/cache.mjs'
import {predictor} from '../v107/decision.mjs'
import {cases} from './cases.mjs'
import {session} from './replay.mjs'
const files=['cases.mjs','../v108/decide.mjs','policy.mjs','calibrate.mjs','service.mjs','worker.mjs','replay.mjs','evaluate.mjs','direct.json','../v108/thresholds.json','../v108/val-flash.json','../v108/val-clef2.json','../v108/service.mjs','../v108/policy.mjs','../v108/frozen.json','gold.mjs','stats.mjs','verify.mjs','../v107/frozen.json']
const manifest=Object.fromEntries(files.map(p=>[p,createHash('sha256').update(fs.readFileSync(p)).digest('hex')]))
if(process.argv.includes('--seal')){
  fs.writeFileSync('frozen.json',JSON.stringify(manifest,null,2)+'\n',{flag:'wx'})
  process.exit()
}
assert.deepEqual(manifest,json('frozen.json'))
const baseline=predictor(wasm,new WebAssembly.Module(fs.readFileSync('../target/heads101.wasm')))
const vectors=cache('vectors')
const models=['v107','flashOld','clef2Old','flash','clef2']
const data={flash:json('test-flash.json'),clef2:json('test-clef2.json')}
const test=cases
for(const a of Object.values(data))assert.equal(a.length,test.length)
Date.now=()=>Date.parse('2026-12-24T10:00:00+07:00')
const domain={meal:'M',order:'O',expense:'E'}
function correct(c,d){
  const mine=d.items.filter(t=>t.owner==='1')
  const cups=mine.flatMap(t=>Array(t.qty).fill(t.name+'/'+t.size))
  switch(c.task){
    case 'leave':return d.participants?.join()==='2'
    case 'join':return d.participants?.slice().sort().join()==='1,2'
    case 'time':return d.time?.startsWith(c.slots.time.replace('h',':'))
    case 'place':return samePlace(d.place,c.slots.place)
    case 'amount':return d.amount===c.slots.money+'k'
    case 'people':return parseInt(d.people)===c.slots.people
    case 'resize':return cups.length===4&&cups.every((t,i)=>t===c.menu[i>>1]+'/'+(i+1===c.n?c.size:'M'))
    default:return true
  }
}
async function run(c,model,i){
  const k=model.replace('Old','')
  const a=data[k]?.[i]
  const {room,send,kv}=session(c,k,a,a?null:vectors,baseline,k!==model)
  const res=await send()
  assert.equal(res.status,200,c.id+' '+k)
  const {draft:d,question:q,limited}=await res.json()
  assert.ok(!limited)
  const old=room.draft
  const changed=d?.revision!==old?.revision
  const proposal=kv.get('room:3').questions?.['1']?.proposal
  const scenario=proposal?.next?.scenario||proposal?.scenario||d?.scenario||old?.scenario
  const actual=q?(domain[scenario]||'?')+'Q':changed?domain[scenario]+(old?'U':'C'):'NI'
  const expected=c.label.slice(0,2)
  const peer=!!old?.items.some(x=>x.owner!=='1'&&JSON.stringify(x)!==JSON.stringify(d?.items.find(t=>t.id===x.id)))
  const wrong=!!(expected[1]==='U'&&changed&&!correct(c,d))
  const write=changed&&(expected!==actual||wrong||peer)
  return {actual,ok:actual===expected,strict:actual===expected&&!wrong&&!peer,write,peer,extra:!!q&&expected[1]!=='Q',
    miss:actual==='NI'&&expected!=='NI',ms:a?.[0],tokens:a?.[1]}
}
const rows=[]
for(const [i,c] of test.entries()){
  const row={id:c.id,label:c.label,g:c.g,member:c.member,task:c.task}
  for(const model of models)row[model]=await run(c,model,i)
  rows.push(row)
}

const summary={}
for(const k of models){
  const counts=list=>Object.fromEntries(['ok','strict','write','peer','extra','miss'].map(key=>[key,list.filter(r=>r[k][key]).length]))
  const groups=Array.from({length:40},(_,g)=>rows.filter(r=>r.g===g))
  const compare=other=>paired(groups.map(list=>counts(list).strict-list.filter(r=>r[other].strict).length))
  summary[k]={...counts(rows),member:counts(rows.filter(r=>r.member)),versus107:compare('v107'),versusOld:data[k]?compare(k+'Old'):undefined,groups:groups.map(counts)}
  console.log(k,counts(rows),summary[k].versus107,summary[k].versusOld)
}
fs.writeFileSync('summary.json',JSON.stringify(summary,null,2)+'\n')
fs.writeFileSync('results.jsonl',rows.map(r=>JSON.stringify(r)).join('\n')+'\n')
