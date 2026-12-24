import {lines} from '../v101/cache.mjs'
import {session,dev} from './session.mjs'
const vectors=dev()
const cases=lines('../v102/cases.jsonl')
const old=lines('../v102/results.jsonl')
for(const mode of ['v102','v103']){
  let correct=0,extra=0,unsafe=0,ask=0
  for(const c of cases){
    const {expected}=old[c.id-1]
    const r=await session(c,vectors,null,mode).run()
    if(r.actual===expected)correct++
    if(r.actual[1]==='Q')expected[1]==='Q'?ask++:extra++
    if((expected==='NI'||expected[1]==='Q')&&r.changed||r.peer)unsafe++
  }
  console.log(mode,{correct,extra,unsafe,ask})
}
