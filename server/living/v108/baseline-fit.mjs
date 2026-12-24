import {context} from '../service.mjs'
import {predictor} from '../v107/decision.mjs'
import {wasm,cache} from '../v101/cache.mjs'
import {cases,fixture} from './cases.mjs'
import fs from 'node:fs'

Date.now=()=>Date.parse('2026-12-24T10:00:00+07:00')
const infer=predictor(wasm,new WebAssembly.Module(fs.readFileSync('../target/heads101.wasm')))
const vectors=cache('vectors')
const samples={}
const domains={meal:'M',order:'O',expense:'E'}
for(const c of cases.filter(c=>c.split==='validation')){
  const {room,items}=fixture(c)
  const row=infer.attach(context(items,room,'11','1'),room.draft)
  const r=infer(row,vectors)
  const before=room.draft?.revision
  const q=infer.applyDecision(room,'1',true,c.turns.at(-1),r,Date.now())
  if(q||before===room.draft?.revision)continue
  const key=(before?'update':'create')+'-'+room.draft.scenario
  const actual=domains[room.draft.scenario]+(before?'U':'C')
  ;(samples[key]??=[]).push({score:r.confidence,hit:Number(actual===c.label.slice(0,2))})
}
const calibration={}
for(const [key,rows] of Object.entries(samples)){
  const bins=[]
  for(const row of rows.sort((a,b)=>a.score-b.score)){
    const next={upper:row.score,n:1,hits:row.hit}
    while(bins.length){
      const prev=bins.at(-1)
      if(prev.upper!==next.upper&&prev.hits/prev.n<next.hits/next.n)break
      next.n+=prev.n
      next.hits+=prev.hits
      bins.pop()
    }
    bins.push(next)
  }
  bins.at(-1).upper=1
  calibration[key]=bins.map(b=>({...b,probability:b.hits/b.n}))
}
fs.writeFileSync('baseline-calibration.json',JSON.stringify(calibration,null,2)+'\n')
