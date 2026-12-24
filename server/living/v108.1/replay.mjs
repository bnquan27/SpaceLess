import {handle as old} from '../service.mjs'
import {handle as before} from '../v108/service.mjs'
import {handle} from './service.mjs'
import {fixture} from './cases.mjs'
import {models} from '../v108/decide.mjs'
import assert from 'node:assert/strict'

export function unpack([ms,tokens,operation,operationP,direct_requestP,field,fieldP,card,cardP,target,targetP]){
  return {operation,operationP,direct_requestP,field,fieldP,card,cardP,target,targetP}
}
export function response(a){
  const r=unpack(a)
  const answers={direct_request:{type:'noul',noul:r.direct_requestP}}
  for(const key of ['operation','field','card','target']){
    const choice=r[key]
    answers[key]={type:'choice',choice,probabilities:{[choice]:r[key+'P']}}
  }
  return {answers}
}
export function session(c,model,a,vectors,predict,legacy=false){
  const {room,items}=fixture(c)
  const kv=new Map()
  kv.put=(k,v)=>kv.set(k,structuredClone(v))
  kv.put('room:3',room)
  const send=(user='1',op='predict/11',body)=>{
    const data=JSON.stringify(body)
    const env={API:{fetch:async url=>Response.json(url.endsWith('bootstrap')?{profile:{user_id:user},rooms:[{room_id:'3',channel_id:'2',type:'TEXT',is_private:false,is_read_only:false}],channels:[{channel_id:'2',role:user===(c.member?'2':'1')?'CREATOR':'MEMBER',members:room.members.map(user_id=>({user_id}))}]}:{items})},AI:{run:async(name,body)=>{
      if(vectors)return {data:body.text.map(t=>{assert.ok(vectors.has(t),t);return vectors.get(t)})}
      assert.equal(name,models[model])
      return response(a)
    }}}
    const req=new Request('https://local/rooms/3/'+op,{method:'POST',headers:{authorization:'Bearer test','content-type':'application/json','content-length':String(Buffer.byteLength(data||''))},body:data})
    return vectors?old(req,env,kv,predict):(legacy?before:handle)(req,env,kv,model)
  }
  return {send,kv,room}
}
