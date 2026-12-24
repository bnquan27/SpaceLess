import {handle} from './service.mjs'
import {handle as baseline} from '../v108.1/service.mjs'
import {fixture} from '../v108.1/cases.mjs'
import {models} from './decide.mjs'
import assert from 'node:assert/strict'
export function session(c,version,run){
  const {room,items}=fixture({...c,member:c.s==='O'})
  items.forEach((m,i)=>m.room_sequence=m.message_id=String(i+1))
  const kv=new Map()
  kv.put=(k,v)=>kv.set(k,structuredClone(v))
  kv.put('room:3',room)
  const send=(user='1',op='predict/'+items.length,body)=>{
    const data=JSON.stringify(body)
    const env={API:{fetch:async url=>Response.json(url.endsWith('bootstrap')?{profile:{user_id:user},rooms:[{room_id:'3',channel_id:'2',type:'TEXT',is_private:false,is_read_only:false}],channels:[{channel_id:'2',role:user===room.draft.owner?'CREATOR':'MEMBER',members:room.members.map(user_id=>({user_id}))}]}:{items})},AI:{run:async(name,body)=>{
      assert.equal(name,models.clef2)
      return {answers:run(body)}
    }}}
    const req=new Request('https://local/rooms/3/'+op,{method:'POST',headers:{authorization:'Bearer test','content-type':'application/json','content-length':String(Buffer.byteLength(data||''))},body:data})
    return (version==='v109'?handle:baseline)(req,env,kv,'clef2')
  }
  return {send,kv,room}
}
