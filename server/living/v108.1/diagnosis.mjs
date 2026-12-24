import {cases} from '../v108/cases.mjs'
import {session} from './replay.mjs'
import {samePlace} from './gold.mjs'
import fs from 'node:fs'
const test=cases.filter(c=>c.split==='test')
const audit=JSON.parse(fs.readFileSync('audit.json'))
const rows=[]
for(const k of ['flash','clef2']){
  const answers=JSON.parse(fs.readFileSync('../v108/test-'+k+'.json'))
  for(const [i,c] of test.entries()){
    if(![7,31].includes(c.g))continue
    const a=answers[i]
    const {send}=session(c,k,a)
    const {draft,question}=await (await send()).json()
    const cups=draft.items.filter(t=>t.owner==='1').flatMap(t=>Array(t.qty).fill(t.size)).join('')
    const expected=audit.places.find(t=>t.id===c.id)?.expected
    const correct=c.g===7?samePlace(draft.place,expected):cups==='MLMM'
    rows.push({id:c.id,g:c.g,k,correct,priorSelf:c.speakers.at(-2)==='1',previous:c.turns.at(-2),text:c.turns.at(-1),field:a[5],target:a[9],action:question?'ask':draft.revision==='v'?'ignore':'write',value:c.g===7?draft.place:cups})
  }
}
fs.writeFileSync('diagnosis.json',JSON.stringify(rows,null,2)+'\n')
for(const k of ['flash','clef2'])for(const g of [7,31]){
  const list=rows.filter(t=>t.k===k&&t.g===g)
  console.log(k,g,list.filter(t=>t.correct).length,list.filter(t=>!t.correct&&t.action==='write').length,list.map(t=>[t.field,t.target,t.priorSelf,t.action].join('/')).join(' '))
}
