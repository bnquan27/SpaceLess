import {readFileSync as read,writeFileSync as write} from 'node:fs'
import assert from 'node:assert/strict'
import {cases} from '../v108/cases.mjs'
import {session} from '../v108/replay.mjs'
import {cache,wasm,json} from '../v101/cache.mjs'
import {predictor} from '../v107/decision.mjs'
import {paired} from './stats.mjs'
import {samePlace} from './gold.mjs'
const test=cases.filter(c=>c.split==='test')
const rows=read('../v108/results.jsonl','utf8').trim().split('\n').map(JSON.parse)
assert.deepEqual(rows.map(r=>r.id),test.map(c=>c.id))
const flash=json('../v108/test-flash.json'),clef2=json('../v108/test-clef2.json')
const baseline=predictor(wasm,new WebAssembly.Module(read('../target/heads101.wasm')))
const vectors=cache('../v108/vectors')
const names=['bánh mì pate','trà ô mai','bánh căn tôm','chè sương sa','bún cá miền Tây','trà sen vàng','bún đậu chay','bún bò cay','bánh canh cua','cacao dừa']
const diffs=Array(40).fill(0)
const places=[],references=[]
const totals={}
for(const [i,r] of rows.entries()){
  const c=test[i]
  diffs[c.g]+=Number(r.clef2.ok)-Number(r.v107.ok)
  if(![7,31].includes(c.g))continue
  for(const k of ['v107','flash','clef2']){
    const a={flash,clef2}[k]?.[i]
    const {send}=session(c,k,a,a?null:vectors,baseline)
    const {draft,question}=await (await send()).json()
    if(c.g===31){
      references.push({id:r.id,k,field:a?.[5],target:a?.[9],action:r[k].actual,prompt:question?.prompt})
      continue
    }
    const expected=names[Math.floor(i/40)]
    assert.ok(c.turns.at(-1).includes(expected))
    const exact=samePlace(draft.place,expected)
    places.push({id:r.id,k,expected,got:draft.place,exact})
    if(exact&&r[k].ok){r[k].strict=true;r[k].write=false}
  }
}
for(const k of ['v107','flash','clef2']){
  const count=key=>rows.filter(r=>r[k][key]).length
  totals[k]={ok:count('ok'),strict:count('strict'),write:count('write'),place:places.filter(t=>t.k===k&&t.exact).length}
}
const result={totals,paired:paired(diffs),withoutSettled:paired(diffs.filter((_,i)=>i!==18)),diffs,
  belowHalf:rows.filter((r,i)=>r.flash.miss&&flash[i][4]<.5).length,places,references}
write('audit.json',JSON.stringify(result,null,2)+'\n')
console.log(JSON.stringify({...result,places:undefined,references:undefined}))
