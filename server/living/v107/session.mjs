import {readFileSync as read} from 'node:fs'
import {predictor as legacy,hold as lexical} from '../v106/decision.mjs'
import {predictor,hold} from './decision.mjs'
import {cache,wasm} from '../v101/cache.mjs'
import {fixture,now,members,domains} from '../v102/fixture.mjs'
import {handle} from '../service.mjs'
import assert from 'node:assert/strict'

const module=new WebAssembly.Module(read('../target/heads101.wasm'))
const models={v106:legacy(wasm,module),v107:predictor(wasm,module)}
Date.now=()=>now
export const dev=()=>new Map([...cache('../v101/dev'),...cache('../v106/blind6A'),...cache('../v106/blind6B')])
export function session(c,vectors,extract,mode='v107',handler=handle){
  const {room,items}=fixture(c)
  const kv=new Map()
  kv.put=(k,v)=>kv.set(k,structuredClone(v))
  kv.put('room:3',room)
  let held=false,role
  const model=models[mode]
  const observe=Object.assign((row,map)=>model(row,map),model,{
    applyDecision(state,user,manager,raw,r,at){
      role=r.role
      held=mode==='v107'?hold(state,user,r):lexical(raw)
      return model.applyDecision(state,user,manager,raw,r,at)
    }
  })
  const send=async(user='1',op='predict/3',data)=>{
    const snapshot={profile:{user_id:user},rooms:[{room_id:'3',channel_id:'2',type:'TEXT',is_private:false,is_read_only:false}],
      channels:[{channel_id:'2',role:user==='1'?'CREATOR':'MEMBER',members:members.map(user_id=>({user_id}))}]}
    const env={API:{fetch:async url=>Response.json(url.endsWith('bootstrap')?snapshot:{items})},AI:{run:async(name,body)=>{
      if(!body.text)return {response:extract(c.id,name,body)}
      return {data:body.text.map(t=>{assert.ok(vectors.has(t),t);return vectors.get(t)})}
    }}}
    const body=JSON.stringify(data)
    const headers={authorization:'Bearer test','content-type':'application/json','content-length':String(Buffer.byteLength(body||''))}
    return handler(new Request('https://local/rooms/3/'+op,{method:'POST',headers,body}),env,kv,observe)
  }
  async function run(){
    const res=await send()
    assert.equal(res.status,200)
    const {draft,question,suggestion,limited}=await res.json()
    assert(!limited)
    const old=room.draft
    const changed=old?.revision!==draft?.revision
    const pending=kv.get('room:3').questions?.['1']
    let actual='NI'
    if(question)actual=domains[pending.proposal?.scenario??pending.replace?.scenario??draft.scenario]+'Q'
    else if(changed)actual=domains[(draft||old).scenario]+(old?'U':'C')
    else if(suggestion?.action==='clarify')actual=domains[suggestion.scenario]+'Q'
    const delta=old?.items.filter(t=>JSON.stringify(t)!==JSON.stringify(draft?.items.find(y=>y.id===t.id)))||[]
    const peer=delta.some(t=>t.owner!=='1')
    const ids=delta.map(t=>t.id).join('')
    if(draft){
      delete draft.id
      delete draft.revision
      draft.items.forEach((t,i)=>{if(t.id?.length>8)t.id='new'+i})
    }
    return {actual,held,role,peer,ids,changed,after:draft,choices:question?.choices,input:question?.input}
  }
  return {send,run,kv}
}
