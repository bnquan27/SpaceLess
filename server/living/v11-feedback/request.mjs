import {hydrogen,runHydrogen} from './hydrogen.mjs'
import {liveModel} from './live.mjs'
import {daily,storeDaily,veto,reportDay} from './shadow.mjs'
import {allowed,input,decode,offer,confirm} from './expense.mjs'
import {model,payload,gemini,helium} from './model.mjs'
import {expire,saveRoom} from '../deadlines.mjs'

async function regionalLive(binding,state){
  const response=await binding.fetch('https://living.internal/decision',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(state)
  })
  const data=await response.json()
  if(!response.ok)throw Object.assign(Error('Gemini Live failed'),{status:data.status??response.status,category:data.category})
  if(data.model!==liveModel||data.calls!==1)throw Error('Invalid Live result')
  return data
}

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
  const slot='shadow:'+roomId
  const enrollment=room.feedback?.[user]
  if(shadow&&op==='resolve'){
    const pending=kv.get(slot)?.pending
    if(!enrollment||!['correct','incorrect'].includes(body.choice))return json({},403)
    if(!pending?.day||pending.id!==body.request||pending.enrollment!==enrollment||pending.epoch!==epoch||
       pending.revision!==body.revision||pending.expires<=Date.now()||!await fresh(pending.proof))return json({},409)
    const stats=kv.get(slot)
    room=expire(kv,roomId,events)
    if(stats?.pending?.id!==pending.id||pending.expires<=Date.now()||
       room?.feedback?.[user]!==enrollment||room?.draft?.revision!==stats.pending.currentRevision||room?.draft?.id!==pending.card||
       !allowed(room,user)||room.epoch!==epoch)return json({},409)
    const row=daily(kv,roomId,pending.day)
    const votes=row.votes[pending.op]??={correct:0,incorrect:0}
    votes[body.choice]++
    const group=row.byVeto[pending.veto?'blocked':'passed']??={correct:0,incorrect:0}
    group[body.choice]++
    storeDaily(kv,roomId,row)
    delete stats.pending
    kv.put(slot,stats)
    return status()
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
  const useLive=env.LIVING_PROVIDER===liveModel
  const useHydrogen=env.LIVING_PROVIDER===hydrogen
  const useGemini=useHydrogen||useLive||env.LIVING_PROVIDER===helium
  if(useGemini&&(!shadow||!enrollment||env.GEMINI_QA_ROOM!==roomId||room.members.join(',')!==env.GEMINI_QA_MEMBERS))return status()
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
    const response=useHydrogen?await runHydrogen(state,env.AI):useLive?await regionalLive(env.GEMINI_LIVE,state):useGemini?await gemini(state,env.GEMINI_API_KEY):await env.AI.run(model,payload(state))
    const answer=useGemini?response.answer:response.choices?.[0]?.message?.content??response.response
    if(useGemini&&!answer)throw Error('Missing Gemini answer')
    mutation=decode(answer,state)
  }catch(e){
    if(shadow&&enrollment){
      const row=daily(kv,roomId,reportDay())
      row.inferenceErrors=(row.inferenceErrors??0)+1
      const code=Number.isInteger(e.status)?String(e.status)+(e.category?'-'+e.category:''):['SyntaxError','TypeError','TimeoutError','AbortError'].includes(e.name)?e.name:'invalidResponse'
      const errors=row.inferenceByCode??={}
      errors[code]=(errors[code]??0)+1
      storeDaily(kv,roomId,row)
      kv.put('failed:'+roomId,{revision:draft.revision,enrollment,expires:Date.now()+120000})
    }
    return json({},e.status===429?429:503)
  }
  if(!mutation)return status()
  const evidence=await proof([...new Set([last,turns[Number(mutation.valueSource?.slice(1))-1]].filter(Boolean))])
  if(!await fresh(evidence))return json({},409)
  room=expire(kv,roomId,events)
  if(!allowed(room,user)||room.epoch!==epoch||room.draft.id!==draft.id)return json({},409)
  const question=offer(shadow?structuredClone(room):room,user,mutation,source,evidence)
  if(!question)return status()
  if(shadow){
    if(!enrollment||room.feedback?.[user]!==enrollment||draft.revision!==room.draft.revision)return status()
    const row=daily(kv,roomId,reportDay())
    row.counts[mutation.op]=(row.counts[mutation.op]||0)+1
    storeDaily(kv,roomId,row)
    const stats=kv.get(slot)??{}
    const {id,revision,expires}=question
    stats.shown={revision,expires,enrollment,field:mutation.field}
    stats.pending={card:draft.id,currentRevision:revision,day:row.day,veto:veto(last.content),id,revision,expires,enrollment,epoch,proof:evidence,op:mutation.op}
    kv.put(slot,stats)
    const preview=question.prompt.replace(/(\d+)đ/g,(_,n)=>Number(n).toLocaleString('vi-VN')+' đ')
    return status({question:show({...question,prompt:'Gợi ý ban đầu có đúng không? '+preview+' Chỉ ghi phản hồi, thẻ giữ nguyên.',choices:['correct','incorrect'],labels:{correct:'Đúng',incorrect:'Sai'}},verified)})
  }
  room.last={...room.last,[user]:String([BigInt(room.last?.[user]||0),BigInt(last.room_sequence)].reduce((a,b)=>a>b?a:b))}
  saveRoom(kv,roomId,room,events)
  return status({question:show(question,verified)})
}
