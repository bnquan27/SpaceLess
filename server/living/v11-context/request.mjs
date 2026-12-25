import {allowed,input,decode,offer,confirm} from './expense.mjs'
import {model,payload} from './model.mjs'
import {expire,saveRoom} from '../deadlines.mjs'

async function proof(items){
  return Promise.all(items.map(async m=>({id:m.message_id,digest:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([m.sender_id,m.content,m.time_created,m.room_sequence]))))).join('.')})))
}
export async function expenseRequest({roomId,user,op,body,source,env,kv,get,json,status,events,day,globalLimit,roomLimit,enabled,shadow}){
  const key='room:'+roomId
  let room=expire(kv,roomId,events)
  if(!allowed(room,user))return json({},403)
  const {epoch,draft}=room
  const messages=async()=>((await get('rooms/'+roomId+'/messages?limit=32'))?.items||[]).filter(m=>room.members.includes(m.sender_id)&&Date.parse(m.time_created)>room.since&&Date.parse(m.time_created)>=draft.startedAt&&BigInt(m.room_sequence)>BigInt(room.after)&&!m.time_edited&&!m.forward_context&&!m.attachments?.length&&m.content?.trim()&&new TextEncoder().encode(m.content).length<=768)
  const show=(question,items)=>({...question,sources:items.map(m=>({id:m.message_id,text:m.content}))})
  let verified=[]
  const fresh=async evidence=>{
    const latest=await messages()
    const found=evidence.map(t=>latest.find(m=>m.message_id===t.id))
    if(found.some(t=>!t)||JSON.stringify(await proof(found))!==JSON.stringify(evidence))return false
    verified=found
    const boot=await get('bootstrap')
    const info=boot?.rooms?.find(r=>r.room_id===roomId)
    const channel=boot?.channels?.find(c=>c.channel_id===info?.channel_id)
    room=expire(kv,roomId,events)
    return boot?.profile?.user_id===user&&info?.type==='TEXT'&&info.is_private===false&&info.is_read_only===false&&allowed(room,user)&&room.epoch===epoch&&draft.id===room.draft.id&&channel?.members?.map(m=>m.user_id).sort().join()===room.members.join()
  }
  if(op==='resolve'){
    if(!enabled||shadow)return json({},403)
    const pending=Object.values(room.expenseRequests||{}).find(r=>r.user===user&&r.question?.id===body.request)
    if(!pending||!await fresh(pending.proof))return json({},409)
    room=expire(kv,roomId,events)
    const result=confirm(room,user,body)
    if(!result)return json({},409)
    saveRoom(kv,roomId,room,events)
    return status(result.question?{...result,question:show(result.question,verified)}:result)
  }
  if(!enabled)return json({},503)
  const rows=await messages()
  const last=rows.find(m=>m.message_id===source&&m.sender_id===user)
  if(!last)return status()
  const turns=rows.filter(m=>BigInt(m.room_sequence)<=BigInt(last.room_sequence)).sort((a,b)=>Number(BigInt(a.room_sequence)-BigInt(b.room_sequence))).slice(-16)
  const state=input(draft,turns.map(m=>({text:m.content,speaker:m.sender_id})))
  const today=day(),usage=kv.get('usage:'+roomId),global=kv.get('global')
  const count=usage?.day===today?usage.count:0,used=global?.day===today?global.used:0
  room=expire(kv,roomId,events)
  if(!allowed(room,user)||room.epoch!==epoch||room.draft.id!==draft.id)return json({},409)
  const previous=room.expenseRequests?.[JSON.stringify([draft.id,source])]
  if(previous){
    if(shadow||previous.user!==user||previous.expires<=Date.now()||!await fresh(previous.proof))return status()
    return status({question:show(previous.question,verified)})
  }
  if(usage?.seen.includes(source)||BigInt(room.last?.[user]||0)>=BigInt(last.room_sequence))return status()
  if(count>=roomLimit||used>=globalLimit)return status({limited:true})
  kv.put('usage:'+roomId,{day:today,count:count+1,seen:[...(usage?.seen||[]).slice(-99),source]})
  kv.put('global',{day:today,used:used+1})
  let mutation
  try{
    const response=await env.AI.run(model,payload(state))
    mutation=decode(response.choices?.[0]?.message?.content??response.response,state)
  }catch{return json({},503)}
  if(!mutation)return status()
  const evidence=await proof([...new Set([last,turns[Number(mutation.valueSource?.slice(1))-1]].filter(Boolean))])
  if(!await fresh(evidence))return json({},409)
  room=expire(kv,roomId,events)
  if(!allowed(room,user)||room.epoch!==epoch||room.draft.id!==draft.id)return json({},409)
  const question=offer(shadow?structuredClone(room):room,user,mutation,source,evidence)
  if(!question)return status()
  if(shadow){
    const slot='shadow:'+roomId
    const stats=kv.get(slot)
    const counts=stats?.day===today?stats.counts:{}
    counts[mutation.op]=(counts[mutation.op]||0)+1
    kv.put(slot,{day:today,counts})
    return status()
  }
  room.last={...room.last,[user]:String([BigInt(room.last?.[user]||0),BigInt(last.room_sequence)].reduce((a,b)=>a>b?a:b))}
  saveRoom(kv,roomId,room,events)
  return status({question:show(question,verified)})
}
