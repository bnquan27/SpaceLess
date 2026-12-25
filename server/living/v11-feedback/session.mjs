import {handle} from './service.mjs'
import {handle as baseline} from '../service.mjs'
import {fixture} from '../v108.1/cases.mjs'
import {models} from '../v11/decide.mjs'
import assert from 'node:assert/strict'
export function session(c,version,run,predict){
  const {room,items}=fixture({...c,member:c.s==='O'})
  items.forEach((m,i)=>m.room_sequence=m.message_id=String(i+1))
  const kv=new Map()
  kv.put=(k,v)=>kv.set(k,structuredClone(v))
  const settings=c.settings??{LIVING_PROVIDER:'llama'}
  if(version==='v11')room.notice='v3/'+(c.mode??'v11')+'/'+settings.LIVING_PROVIDER
  kv.put('room:3',room)
  const send=(user='1',op='predict/'+items.length,body)=>{
    const data=JSON.stringify(body)
    const env={...settings,API:{fetch:async url=>Response.json(url.endsWith('bootstrap')?{profile:{user_id:user},rooms:[{room_id:'3',channel_id:'2',type:'TEXT',is_private:false,is_read_only:false,last_message_sequence:items.at(-1)?.room_sequence??'0'}],channels:[{channel_id:'2',role:user===(room.draft?.owner??'1')?'CREATOR':'MEMBER',members:room.members.map(user_id=>({user_id}))}]}:{items})},AI:settings.AI??{run:async(name,body)=>{
      if(version==='v107')return {data:body.text.map(t=>run(t))}
      assert.equal(name,models.v11)
      return {response:run(body)}
    }}}
    const req=new Request('https://local/rooms/3/'+op,{method:'POST',headers:{authorization:'Bearer test','content-type':'application/json','content-length':String(Buffer.byteLength(data||''))},body:data})
    return version==='v11'?handle(req,env,kv,c.mode??'v11'):baseline(req,env,kv,predict)
  }
  return {send,kv,room,items}
}
