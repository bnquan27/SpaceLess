import {handle} from './service.mjs'
import {fixture} from '../v108.1/cases.mjs'
import {models} from '../v11/decide.mjs'
import assert from 'node:assert/strict'
export function session({turns,speakers,mode='v11',settings={LIVING_PROVIDER:'llama'},beforeMessages},run){
  const {room,items}=fixture({s:'E',turns,speakers})
  items.forEach((m,i)=>m.room_sequence=m.message_id=String(i+1))
  const kv=new Map()
  kv.put=(k,v)=>kv.set(k,structuredClone(v))
  room.notice='v3/'+mode+'/'+settings.LIVING_PROVIDER
  kv.put('room:3',room)
  const send=(user='1',op='predict/'+items.length,body)=>{
    const data=JSON.stringify(body)
    const bootstrap={
      profile:{user_id:user},
      rooms:[{room_id:'3',channel_id:'2',type:'TEXT',is_private:false,is_read_only:false,last_message_sequence:items.at(-1)?.room_sequence??'0'}],
      channels:[{channel_id:'2',role:user==='1'?'CREATOR':'MEMBER',members:room.members.map(user_id=>({user_id}))}]
    }
    const API={fetch:async url=>{
      if(url.endsWith('bootstrap'))return Response.json(bootstrap)
      if(beforeMessages)await beforeMessages()
      return Response.json({items})
    }}
    const AI=settings.AI??{run:async(name,body)=>{
      assert.equal(name,models.v11)
      return {response:run(body)}
    }}
    const req=new Request('https://local/rooms/3/'+op,{method:'POST',headers:{authorization:'Bearer test','content-type':'application/json','content-length':String(Buffer.byteLength(data||''))},body:data})
    return handle(req,{...settings,API,AI},kv,mode)
  }
  return {send,kv,room,items}
}
