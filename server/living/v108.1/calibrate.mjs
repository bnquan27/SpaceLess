import {cases,fixture} from '../v108/cases.mjs'
import {act} from './policy.mjs'
import {unpack} from './replay.mjs'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const validation=cases.filter(c=>c.split==='validation')
const chosen={},report={}
for(const name of ['flash','clef2']){
  const answers=JSON.parse(fs.readFileSync('../v108/val-'+name+'.json'))
  assert.equal(answers.length,validation.length)
  const trials=[]
  for(let i=1;i<=19;i++){
    const direct=i/20
    let correct=0,writes=0,miss=0,extra=0
    for(const [j,c] of validation.entries()){
      const {room}=fixture(c),before=room.draft
      const q=act(room,'1',true,c.turns.at(-1),unpack(answers[j]),Date.now(),{name,direct},{speaker:c.speakers.at(-2),text:c.turns.at(-2),at:Date.now()-1000})
      const changed=before!==room.draft
      const domain={meal:'M',order:'O',expense:'E'}[(q?.proposal?.next??room.draft)?.scenario]
      const actual=q?domain+'Q':changed?domain+(before?'U':'C'):'NI'
      const expected=c.label.slice(0,2)
      if(actual===expected)correct++
      else if(changed)writes++
      else if(q)extra++
      else miss++
    }
    trials.push({direct,correct,writes,miss,extra})
  }
  report[name]=trials
  chosen[name]=[...trials].sort((a,b)=>b.correct-a.correct||a.writes-b.writes||b.direct-a.direct)[0].direct
}
for(const [file,data] of Object.entries({'direct.json':chosen,'validation.json':report})){
  const value=JSON.stringify(data,null,2)+'\n'
  if(process.argv.includes('--check'))assert.equal(fs.readFileSync(file,'utf8'),value)
  else fs.writeFileSync(file,value)
}
console.log(chosen)
