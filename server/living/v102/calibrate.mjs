import {readFileSync as read,writeFileSync as write} from 'node:fs'
import {network,family} from './network.mjs'
import {fixture,code} from './fixture.mjs'
import {cache,lines,wasm} from '../v101/cache.mjs'
import assert from 'node:assert/strict'
const predict=network(wasm,new WebAssembly.Module(read('../target/heads101.wasm')))
const vectors=new Map([...cache('../v101/dev'),...cache('../v101/hold1'),...cache('../v101/hold2')])
const labels=read('../v101/a101.txt','utf8').trim().split(/\s+/)
const groups={}
for(const c of lines('../v101/holdout.jsonl')){
  const {room,row}=fixture(c)
  const p=predict(predict.attach(row,room.draft),vectors)
  const y=labels[c.id-1].slice(0,2)
  if(['ignore','clarify','conflict'].includes(p.action)||p.scenario==='none')continue
  ;(groups[family(p)]??=[]).push({score:p.confidence,ok:y===code(p)})
}
assert.equal(labels.length,400)
const floors={'create-meal':.82,'create-order':.82,'create-expense':.92,attendance:.72,schedule:.78,money:.93,add:.8,edit:.82,remove:.95}
const report={}
for(const [key,min] of Object.entries(floors)){
  const rows=groups[key]||[]
  const candidates=[min,.85,.88,.9,.93,.95,.97,.99,1].filter(t=>t>=min)
  const scores=candidates.map(t=>{
    const chosen=rows.filter(r=>r.score>=t)
    const hits=chosen.filter(r=>r.ok).length,errors=chosen.length-hits
    return {t,hits,errors,utility:hits-errors*(key==='money'||key==='remove'?12:5)}
  })
  const selected=scores.sort((a,b)=>b.utility-a.utility||a.t-b.t)[0]
  report[key]={n:rows.length,...selected}
}
console.log(report)
write('calibration.json',JSON.stringify(report,null,2)+'\n')
