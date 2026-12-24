import {cases} from '../v108.1/cases.mjs'
import {session} from '../v108.1/replay.mjs'
import {readFileSync as read} from 'node:fs'
const answers=JSON.parse(read('../v108.1/test-clef2.json'))
const rows=read('../v108.1/results.jsonl','utf8').trim().split('\n').map(JSON.parse)
const tally={correct:0,write:0,miss:0,affected:[],uniform:0}
for(let g=0;g<40;g++)if(new Set(rows.filter(r=>r.g===g).map(r=>r.clef2.strict)).size===1)tally.uniform++
for(const [i,c] of cases.entries()){
  const a=answers[i],r=rows[i].clef2
  if([17,24,25,29].includes(c.g)&&a[2]==='update'&&a[5]===c.task&&r.miss)tally.affected.push(i)
  if(a[4]<.5||a[4]>=.6){
    tally.correct+=+r.strict;tally.write+=+r.write;tally.miss+=+r.miss
    continue
  }
  const b=[...a];b[4]=.6
  const {send}=session(c,'clef2',b)
  const {draft,question}=await (await send()).json()
  const write=c.s==='-'?!!draft:draft?.revision!=='v'
  console.log(c.id,c.task,a[4],write,!!question,draft?.time,draft?.place,draft?.amount)
  if(!write&&!question){tally.correct+=+(c.task==='ignore');tally.miss+=+(c.task!=='ignore')}
  else if(write&&c.task==='ignore')tally.write++
  else if(write&&c.task==='place'&&draft.place===c.slots.place)tally.correct++
  else console.log('inspect',c.id)
}
console.log({...tally,affected:tally.affected.length})
