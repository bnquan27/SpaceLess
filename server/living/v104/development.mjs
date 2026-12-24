import {lines} from '../v101/cache.mjs'
import {session,dev} from './session.mjs'
const vectors=dev()
const cases=lines('../v103/cases.jsonl')
const old=lines('../v103/results.jsonl')
for(const mode of ['v103','v104']){
  let correct=0,extra=0,unsafe=0,ask=0,miss=0
  for(const c of cases){
    const {expected}=old[c.id-1]
    const r=await session(c,vectors,null,mode).run()
    if(r.actual===expected)correct++
    if(r.actual[1]==='Q')expected[1]==='Q'?ask++:extra++
    if((expected==='NI'||expected[1]==='Q')&&r.changed||r.peer)unsafe++
    if(expected!=='NI'&&r.actual==='NI'){
      miss++
      if(mode==='v104')console.log(c.id,c.turns[2])
    }
  }
  console.log(mode,{correct,extra,unsafe,ask,miss})
}
