import {lines} from '../v101/cache.mjs'
import {session,dev} from './session.mjs'
const vectors=dev()
const old=lines('../v101/results.jsonl')
const rows=[]
for(const c of lines('../v101/holdout.jsonl')){
  const {expected,label}=old[c.id-1]
  const r=await session(c,vectors).run()
  rows.push({...r,expected,label})
  if(expected==='NI'&&r.changed||r.peer||expected[1]==='Q'&&r.changed||[38,300,315,301].includes(c.id))
    console.log(c.id,c.turns[2],expected,r.actual,r.ids,r.after?.place,r.after?.participants)
}
console.log('development only',rows.filter(r=>r.actual===r.expected).length,'clarifications',rows.filter(r=>r.expected[1]==='Q'&&r.actual===r.expected).length)
