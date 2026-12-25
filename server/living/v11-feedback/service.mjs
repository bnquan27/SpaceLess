import {currentTicket,daily,manualExpense,reportDay} from './shadow.mjs'
import {expenseRequest} from './request.mjs'
import {context} from '../service.mjs'
import {expire,saveRoom} from '../deadlines.mjs'
import {decide,models} from '../v11/decide.mjs'
import {apply,edit as manual,resolve,undo} from '../v11/policy.mjs'
const roomLimit = 100
const globalLimit = 4000
const id = /^[1-9]\d{0,18}$/
const json=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store'}})

export async function handle(req,env,kv,model,events) {
  const path=new URL(req.url).pathname
  const match=/^\/rooms\/([1-9]\d{0,18})\/(status|shadow-report|expense|stream|enable|disable|feedback-on|feedback-off|accept|withdraw|predict|undo|resolve|add|close|remove|keep-place|change-place|set-place|join|leave)(?:\/([1-9]\d{0,18}))?$/.exec(path)
  const token=req.headers.get('authorization')
  const stream=match?.[2]==='stream'
  if(!match || req.method!==(stream?'GET':'POST') || !!match[3] !== (match[2]==='predict')) return json({},404)
  if(stream&&(!events?.open||req.headers.get('upgrade')?.toLowerCase()!=='websocket'))return json({},426)
  if(!token?.startsWith('Bearer ')) return json({},401)
  const [,roomId,op,source]=match
  const edit=['expense','undo','resolve','add','close','remove','keep-place','change-place','set-place','join','leave'].includes(op)
  let body
  if(edit||op==='accept'){
    if(!req.headers.get('content-type')?.startsWith('application/json')||!(Number(req.headers.get('content-length'))<=1024)||!req.headers.has('content-length'))return json({},400)
    body=await req.json().catch(()=>null)
    if(edit&&!body?.revision&&!((op==='resolve'||op==='undo'||op==='expense')&&body?.revision===null))return json({},400)
  }
  const get=async endpoint=>{
    const res=await env.API.fetch('https://spaceless-staging-api.whgaming200.workers.dev/api/v1/'+endpoint,
      {headers:{authorization:token},redirect:'manual'})
    if(res.ok) return res.json()
  }
  const snapshot=await get('bootstrap')
  if(!snapshot)return json({},401)
  const user=snapshot.profile?.user_id
  if(events?.user && events.user!==user)return json({},403)
  const info=snapshot?.rooms?.find(r=>r.room_id===roomId)
  const channel=snapshot?.channels?.find(c=>c.channel_id===info?.channel_id)
  const members=channel?.members?.map(m=>m.user_id).sort()
  if(!info || info.type!=='TEXT' || info.is_private!==false || info.is_read_only!==false ||
      !members?.includes(user) || !members.every(v=>typeof v==='string'&&id.test(v))) return json({},403)
  const manager=['CREATOR','MODERATOR'].includes(channel.role)
  const key='room:'+roomId
  let room=expire(kv,roomId,events)
  const save=()=>{
    const slot='shadow:'+roomId,stats=kv.get(slot)
    const ticket=stats?.pending
    if(ticket&&(!currentTicket(ticket,room)||!Object.values(room.feedback||{}).includes(ticket.enrollment))){
      delete stats.pending
      kv.put(slot,stats)
    }
    saveRoom(kv,roomId,room,events)
  }
  if(room && (room.policy!==2||room.members.join()!==members.join())){
    room=null
    save()
  }
  const shadow=model==='shadow'
  const enabled=env.LIVING_PROVIDER==='llama'&&(shadow||model==='v11')&&typeof env.AI?.run==='function'
  const notice=enabled?'v3/'+model+'/llama':null
  const description=shadow
    ? 'Khi cả phòng đồng ý, Cloudflare Workers AI (Llama 3.3) nhận nội dung tối đa 16 tin mới, tổng tiền và số người để gợi ý riêng. Chỉ sửa tay mới đổi thẻ. Rút đồng ý sẽ xóa thẻ.'
    : 'Khi cả phòng đồng ý, Cloudflare Workers AI (Llama 3.3) nhận tối đa 16 tin mới và dữ liệu thẻ. Kết quả được lưu trên Cloudflare và hiện cho cả phòng. Rút đồng ý sẽ xóa thẻ.'
  if(room&&room.notice!==notice){
    room={policy:2,members,votes:[],epoch:crypto.randomUUID(),notice,draft:room.draft}
    save()
  }
  if(!enabled&&['enable','accept','predict','feedback-on'].includes(op))return json({error:'provider_unavailable'},503)
  if(op==='accept'&&body?.notice!==notice)return json({},409)
  const day=()=>new Date().toISOString().slice(0,10)
  const exhausted=()=>kv.get('workers-ai-limited')===day()
  const snapshotForUser=(extra={})=>{
    room=expire(kv,roomId,events)
    const q=kv.get('usage:'+roomId)
    const pending=room?.questions?.[user]
    const question=pending?.proposal?.op==='availability'?{id:pending.id,revision:pending.revision,choices:pending.choices,labels:pending.labels,prompt:pending.prompt,expires:pending.expires}:undefined
    const ticket=shadow&&room?.feedback?.[user]?kv.get('shadow:'+roomId)?.pending:null
    const feedbackRequest=currentTicket(ticket,room)&&ticket.enrollment===room.feedback[user]?ticket.id:undefined
    const active=!!room?.since
    const canUndo=active&&room.undo?.user===user&&room.undo.expires>Date.now()&&
      room.undo.revision===(room.draft?.revision??null)&&!room.draft?.locked
    return {
      notice,disclosure:enabled?description:null,provider:enabled?'llama':null,
      feedbackRequest,shadow,feedback:shadow&&!!room?.feedback?.[user],question,canUndo,
      version:kv.get('revision:'+roomId)||0,draft:active?room.draft:null,
      enabled:!!room,manager,agreed:!!room?.votes.includes(user),count:room?.votes.length||0,
      limited:exhausted(),total:members.length,active,limit:roomLimit,used:q?.day===day()?q.count:0,...extra
    }
  }
  if(op==='shadow-report'){
    if(!manager||!shadow)return json({},403)
    const date=new URL(req.url).searchParams.get('day')??reportDay()
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)return json({},400)
    return json(daily(kv,roomId,date))
  }
  if(stream)return events.open(roomId,user,snapshotForUser())
  const status=extra=>json(snapshotForUser(extra))
  function reserve(current,seq){
    const today=day()
    const usage=kv.get('usage:'+roomId)
    if(usage?.seen.includes(source)||BigInt(current.last?.[user]||0)>=BigInt(seq))return status()
    const global=kv.get('global')
    const count=usage?.day===today?usage.count:0
    const used=global?.day===today?global.used:0
    if(exhausted()||count>=roomLimit||used>=globalLimit)return status({limited:true})
    kv.put('usage:'+roomId,{day:today,count:count+1,seen:[...(usage?.seen||[]).slice(1-roomLimit),source]})
    kv.put('global',{day:today,used:used+1})
  }
  if(op==='enable'||op==='disable'){
    if(!manager) return json({},403)
    if(op==='disable'){
      room=null
      save()
    }else if(!room){
      room={policy:2,members,votes:[],epoch:crypto.randomUUID(),notice}
      save()
    }
    return status()
  }
  if(edit&&!room?.since)return json({},403)
  if(!room || op==='status') return status()
  if(op==='accept'||op==='withdraw'){
    if(op==='withdraw'){
      delete room.feedback
      room.votes=room.votes.filter(v=>v!==user)
      delete room.expenseRequests;delete room.draft;delete room.undo;delete room.questions
      room.since=null
      room.epoch=crypto.randomUUID()
    }else if(!room.votes.includes(user)){
      room.votes.push(user)
      if(room.votes.length===members.length){
        room.after=info.last_message_sequence
        room.since=Date.now()
        room.epoch=crypto.randomUUID()
      }
    }
    save()
    return status()
  }
  if(!room.since || !room.votes.includes(user)) return status()
  if(op==='expense'){
    if(!shadow)return json({},403)
    const code=manualExpense(room,user,body,kv,roomId,reportDay())
    if(code!==200)return json({},code)
    save()
    return status()
  }
  if(op==='feedback-on'||op==='feedback-off'){
    if(!shadow)return json({},403)
    if(op==='feedback-on')(room.feedback??={})[user]??=crypto.randomUUID()
    else delete room.feedback?.[user]
    save()
    return status()
  }
  if(room.draft?.scenario==='expense'&&(op==='predict'||op==='resolve')){
    return expenseRequest({roomId,user,op,body,source,ai:env.AI,kv,get,json,status,events,reserve,shadow})
  }
  if(shadow&&['predict','resolve'].includes(op))return status()
  if(op==='undo'){
    if(!undo(room,user,body.revision))return json({},409)
    save()
    return status()
  }
  function ask(edit,source){
    const question={id:crypto.randomUUID(),source,revision:room.draft?.revision,choices:edit.choices,labels:edit.labels,
      expires:Date.now()+120000,prompt:edit.prompt}
    room.questions??={}
    room.questions[user]={...question,...edit,epoch:room.epoch,card:room.draft?.id}
    return question
  }
  if(op==='resolve'){
    const q=room.questions?.[user]
    const d=room.draft
    if(!q||q.id!==body.request||q.epoch!==room.epoch||q.expires<=Date.now()||
      (q.revision??null)!==body.revision||d?.revision!==q.revision||q.card!==d?.id||d?.locked)return json({},409)
    const fresh=await get('rooms/'+roomId+'/messages?limit=32')
    room=expire(kv,roomId,events)
    if(!fresh||room?.questions?.[user]?.id!==q.id||q.expires<=Date.now()||room.draft?.revision!==q.revision||q.proposal.source.some(id=>!fresh.items.some(m=>m.message_id===id&&!m.time_edited)))return json({},409)
    const done=resolve(room,user,manager,q,body)
    if(!done)return json({},409)
    delete room.questions?.[user]
    const question=done===true?undefined:ask(done,q.source)
    save()
    return status(question?{question}:{})
  }
  if(edit){
    if(op==='close'&&room.draft?.scenario==='expense'&&(!room.draft.amount||!room.draft.people))return json({},409)
    const code=manual(room,user,manager,op,body)
    if(code!==200)return json({},code)
    if(op==="close")delete room.draft.preview
    if(room.draft?.scenario==='meal'&&op!=='join'&&op!=='leave')room.mealChangedAt=Date.now()
    save()
    return status()
  }
  const epoch=room.epoch
  const current=()=>kv.get(key)?.epoch===epoch
  const revision=room.draft?.revision
  const draftId=room.draft?.id
  const page=await get('rooms/'+roomId+'/messages?limit=32')
  if(!current() || !page) return json({},409)
  const message=page.items.find(m=>m.message_id===source)
  if(!message)return status()
  const seq=message.room_sequence
  const row=context(page.items.filter(m=>BigInt(m.room_sequence)<=BigInt(seq)),room,source,user)
  if(!row) return status()
  const denied=reserve(room,seq)
  if(denied)return denied
  const valid=page.items.filter(m=>room.members.includes(m.sender_id)&&BigInt(m.room_sequence)>BigInt(room.after)&&BigInt(m.room_sequence)<=BigInt(seq)&&Date.parse(m.time_created)>room.since&&!m.time_edited&&!m.forward_context&&!m.attachments?.length&&m.content?.trim()&&new TextEncoder().encode(m.content).length<=768).sort((a,b)=>Number(BigInt(a.room_sequence)-BigInt(b.room_sequence))).slice(-row.messages.length)
  if(valid.length!==row.messages.length)return json({},409)
  row.messages.forEach((m,i)=>m.id=valid[i].message_id)
  let result
  try{
    result=await decide(env.AI,models[model],row,room.draft)
  }catch{
    return json({},503)
  }
  if(result){
    const fresh=await get('rooms/'+roomId+'/messages?limit=32')
    if(!fresh||valid.some(m=>!fresh.items.some(t=>t.message_id===m.message_id&&t.content===m.content&&t.sender_id===m.sender_id&&!t.time_edited)))return json({},409)
  }
  room=expire(kv,roomId,events)
  if(!current()||!room?.since||room.draft?.id!==draftId||room.draft?.revision!==revision||
    BigInt(room.last?.[user]||0)>=BigInt(seq))return json({},409)
  room.last={...room.last,[user]:seq}
  if(room.questions?.[user]?.proposal.op!=='availability')delete room.questions?.[user]
  const last=row.messages.at(-1)
  let question
  if(last.at>=(room.draft?.startedAt||0)){
    const edit=result&&apply(room,user,manager,result)
    if(edit&&edit!==true)question=ask(edit,source)
  }
  save()
  return status(question?{question}:{})
}
