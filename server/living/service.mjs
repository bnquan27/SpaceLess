import {revise} from './v101/policy.mjs'
import {expire,saveRoom} from './deadlines.mjs'
import {applyLine,advance,manual,dish,extract,confirmsClose,mealCancellation,attendance} from './draft.mjs'
const roomLimit = 100
const globalLimit = 4000
const id = /^[1-9]\d{0,18}$/
const scenarios = new Map([['Hẹn ăn','meal'],['Gom món','order'],['Chia tiền','expense']])
const bytes = text => new TextEncoder().encode(text).length
const json = (data,status=200) => Response.json(data,{status,headers:{'Cache-Control':'no-store'}})

export function context(items,room,source,user) {
  const rows=items.filter(m=>room.members.includes(m.sender_id) && BigInt(m.room_sequence)>BigInt(room.after)
    && Date.parse(m.time_created)>room.since && !m.time_edited && !m.forward_context
    && !m.attachments?.length && m.content?.trim() && bytes(m.content)<=768)
    .sort((a,b)=>Number(BigInt(a.room_sequence)-BigInt(b.room_sequence)))
  const last=rows.at(-1)
  if(!last || last.message_id!==source || last.sender_id!==user || last.content.startsWith('Living Chat · ')) return
  const objects=[]
  for(const m of rows){
    const lines=m.content.split('\n')
    const scenario=scenarios.get(lines[0].slice('Living Chat · '.length))
    if(lines.length===4 && lines[0].startsWith('Living Chat · ') && scenario && lines[1].trim()){
      objects.push({id:m.message_id,scenario,status:'open',name:lines[1],items:[]})
    }
    const card=objects.find(c=>c.id===m.reply_context?.message_id && c.scenario==='order')
    if(card && (m.content.startsWith('Món của mình: ') || m.content==='Mình rút khỏi danh sách')){
      card.items=card.items.filter(t=>t.owner!==m.sender_id)
      const name=m.content.slice('Món của mình: '.length).trim()
      if(m.content.startsWith('Món của mình: ') && name) card.items.push({id:m.message_id,name,owner:m.sender_id})
    }
  }
  const cards=objects.slice(-4)
  const limit=mealCancellation(last.content)==='accept'?32:16
  return {messages:rows.slice(-limit).map(m=>({text:m.content,speaker:m.sender_id,at:Date.parse(m.time_created)})),
    state:{objects:cards,replyTo:cards.find(c=>c.id===last.reply_context?.message_id)?.id}}
}

export async function handle(req,env,kv,predict,events) {
  const path=new URL(req.url).pathname
  const match=/^\/rooms\/([1-9]\d{0,18})\/(status|stream|enable|disable|accept|withdraw|predict|resolve|add|close|remove|keep-place|change-place|set-place|join|leave)(?:\/([1-9]\d{0,18}))?$/.exec(path)
  const token=req.headers.get('authorization')
  const stream=match?.[2]==='stream'
  if(!match || req.method!==(stream?'GET':'POST') || !!match[3] !== (match[2]==='predict')) return json({},404)
  if(stream&&(!events?.open||req.headers.get('upgrade')?.toLowerCase()!=='websocket'))return json({},426)
  if(!token?.startsWith('Bearer ')) return json({},401)
  const [,roomId,op,source]=match
  const edit=['resolve','add','close','remove','keep-place','change-place','set-place','join','leave'].includes(op)
  let body
  if(edit){
    if(!req.headers.get('content-type')?.startsWith('application/json')||!(Number(req.headers.get('content-length'))<=1024)||!req.headers.has('content-length'))return json({},400)
    body=await req.json().catch(()=>null)
    if(!body?.revision&&!(predict?.resolve&&op==='resolve'&&body?.revision===null))return json({},400)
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
  const save=()=>saveRoom(kv,roomId,room,events)
  if(room && (room.policy!==2||room.members.join()!==members.join())){
    room=null
    save()
  }
  const day=()=>new Date().toISOString().slice(0,10)
  const snapshotForUser=(extra={})=>{
    room=expire(kv,roomId,events)
    const q=kv.get('usage:'+roomId)
    return {version:kv.get('revision:'+roomId)||0,draft:room?.since?room.draft:null,enabled:!!room,manager,agreed:!!room?.votes.includes(user),count:room?.votes.length||0,
      total:members.length,active:!!room?.since,limit:roomLimit,used:q?.day===day()?q.count:0,...extra}
  }
  if(stream)return events.open(roomId,user,snapshotForUser())
  const status=extra=>json(snapshotForUser(extra))
  if(op==='enable'||op==='disable'){
    if(!manager) return json({},403)
    if(op==='disable'){
      room=null
      save()
    }else if(!room){
      room={policy:2,members,votes:[],epoch:crypto.randomUUID()}
      save()
    }
    return status()
  }
  if(edit&&!room?.since)return json({},403)
  if(!room || op==='status') return status()
  if(op==='accept'||op==='withdraw'){
    if(op==='withdraw'){
      room.votes=room.votes.filter(v=>v!==user)
      delete room.draft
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
  if(op==='resolve'){
    const pending=room.questions?.[user]
    const d=room.draft
    if(predict?.resolve&&pending?.proposal){
      if(pending.id!==body.request||pending.epoch!==room.epoch||pending.expires<=Date.now()
        ||(pending.revision??null)!==body.revision||d?.revision!==pending.revision||pending.card!==d?.id||d?.locked
        ||!predict.resolve(room,user,manager,pending,body))return json({},409)
      delete room.questions[user]
      save()
      return status()
    }
    if(!pending||pending.proposal||pending.id!==body.request||pending.epoch!==room.epoch||pending.expires<=Date.now()
      ||pending.revision!==body.revision||d?.revision!==body.revision||pending.card!==d?.id||d.locked
      ||!pending.choices.includes(body.choice))return json({},409)
    if(pending.batch){
      if(body.choice!=='all'||!revise(d,user,pending.batch,pending.change))return json({},409)
    }else if(pending.replace){
      if(d.owner!==user&&!manager)return json({},403)
      room.draft={...pending.replace,id:crypto.randomUUID(),revision:crypto.randomUUID()}
    }else{
      const item=d.items.find(t=>t.owner===user&&t.id===body.choice)
      if(!item||!applyLine(d,item,pending.change))return json({},409)
    }
    save()
    return status()
  }
  if(edit){
    const code=manual(room,user,manager,op,body.revision,body)
    if(code!==200)return json({},code)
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
  let row=context(page.items.filter(m=>BigInt(m.room_sequence)<=BigInt(seq)),room,source,user)
  if(!row) return status()
  if(predict.attach){
    room=expire(kv,roomId,events)
    if(!room||room.epoch!==epoch||room.draft?.id!==draftId||room.draft?.revision!==revision)return json({},409)
    row=predict.attach(row,room.draft)
  }
  const texts=[...new Set([...row.messages.map(m=>m.text),...row.state.objects.map(c=>c.name)])]
  const today=day()
  const q=kv.get('usage:'+roomId)
  if(q?.seen?.includes(source))return status()
  const raw=row.messages.at(-1).text
  room=expire(kv,roomId,events)
  const prior=room.draft
  const cancellation=mealCancellation(raw)
  const participation=prior?.scenario==='meal'&&attendance(raw)
  if(confirmsClose(raw)||cancellation||(!predict.attach&&participation)){
    const at=Date.parse(message.time_created)
    if(!prior||prior.id!==draftId||(!participation&&prior.revision!==revision)||at<(prior.startedAt||0)||BigInt(room.last?.[user]||0)>=BigInt(seq))return status()
    if(cancellation&&Object.values(room.last||{}).some(last=>BigInt(last)>BigInt(seq)))return status()
    advance(room,user,manager,raw,null,'',at,row.messages.slice(0,-1))
    if(!room.draft){
      room.after=seq
      room.epoch=crypto.randomUUID()
    }
    room.last={...room.last,[user]:seq}
    save()
    return status()
  }
  const needName=!predict.attach&&prior?.scenario==='order'&&!prior.locked&&!dish(raw,prior.items.findLast(t=>t.owner===user))&&raw.length<180&&/lấy|mình đặt|cho mình|đổi sang|thêm|uống/iu.test(raw)
  const global=kv.get('global')
  const count=q?.day===today?q.count:0
  const cost=(needName?12:0)+Math.ceil(texts.reduce((s,t)=>s+bytes(t)+64,0)*.002)
  const used=global?.day===today?global.used:0
  if(count>=roomLimit || used+cost>globalLimit || global?.stop===today) return status({limited:true})
  kv.put('usage:'+roomId,{day:today,count:count+1,seen:[...(q?.seen||[]).slice(-99),source]})
  kv.put('global',{day:today,used:used+cost})
  let data,span=''
  try{
    data=(await env.AI.run('@cf/baai/bge-m3',{text:texts})).data
    if(needName&&current())span=await extract(env.AI,raw)
  }catch(e){
    if(/quota|neurons|429|rate limit|10000|usage limit/i.test(String(e)) && day()===today)
      kv.put('global',{...kv.get('global'),stop:today})
    return json({},503)
  }
  if(!current()) return json({},409)
  const result=predict(row,new Map(texts.map((t,i)=>[t,data[i]])))
  room=expire(kv,roomId,events)
  if(room.draft?.id!==draftId||room.draft?.revision!==revision)return json({},409)
  let question
  if(BigInt(room.last?.[user]||0)<BigInt(seq)){
    room.last={...room.last,[user]:seq}
    const at=Date.parse(message.time_created)
    if(room.questions)delete room.questions[user]
    if(!room.draft || at>=(room.draft.startedAt||0)){
      const edit=predict.applyDecision?predict.applyDecision(room,user,manager,raw,result,at)
        :advance(room,user,manager,raw,result,span,at,row.messages.slice(0,-1))
      if(edit){
        const d=room.draft
        question={id:crypto.randomUUID(),source,revision:d?.revision,choices:edit.choices,input:edit.input,
          expires:Date.now()+120000,prompt:edit.prompt||(edit.batch?'Xóa tất cả món của bạn?':edit.replace?'Thay thẻ hiện tại bằng '+edit.replace.title+'?':'Bạn muốn sửa món nào?')}
        room.questions??={}
        room.questions[user]={...question,...edit,epoch,card:d?.id}
      }
    }
    if(room.draft?.expiresAt<=Date.now())delete room.draft
    if(room.draft)room.draft.id??=crypto.randomUUID()
    save()
  }
  if(predict.applyDecision)return status({question})
  const ask=predict.attach
    ? !room.draft&&result.scenario!=='none'&&result.confidence>=.7
      &&(result.action==='clarify'||result.action==='create'&&result.confidence<(result.scenario==='expense' ? .97 : .95))
    : result.action==='clarify'&&!room.draft&&!/(?:hôm qua|hôm trước|đừng|không cần|chưa cần|đã |nhớ )/iu.test(raw)
    && /(?:^| )(?:chia tiền|chia đều|đặt món|gom đơn|hẹn ăn|đi ăn|mở đơn)(?: |$)/iu.test(raw)
  return status({question,suggestion:ask?{source_id:source,...result,action:'clarify'}:null})
}
