import {manual} from '../draft.mjs'
import {changeParts} from '../v104/units.mjs'
import {timeValue} from '../v109/values.mjs'
const id=()=>crypto.randomUUID()
const titles={order:'Đơn chung',meal:'Hẹn ăn',expense:'Chia tiền'}
const clean=v=>typeof v==='string'&&v.trim()&&v.length<=80&&!/[\x00-\x1f]/u.test(v)
export function units(d,user){
  const list=[]
  for(const item of d?.items||[])if(item.owner===user){
    for(let i=0;i<item.qty;i++)list.push({key:'u'+(list.length+1),label:item.name+' · '+(i+1)+'/'+item.qty,size:item.size,part:{id:item.id,from:i,to:i+1}})
  }
  return list
}
export function money(s){
  const m=s.toLowerCase().replace(/\s/g,'').match(/^(\d+(?:[.,]\d+)*)(k|nghìn|ngàn|tr|triệu|đ|đồng|vnd|₫)?(\d*)$/u)
  if(!m)return
  const scale=['tr','triệu'].includes(m[2])?1000000:['k','nghìn','ngàn'].includes(m[2])?1000:1
  if(m[3]&&(scale!==1000000||m[3].length>6||/[.,]/.test(m[1])))return
  const digits=scale===1?m[1].replace(/[.,](?=\d{3}(?:[.,]|$))/g,''):m[1].replace(',','.')
  if(scale===1&&/\D/.test(digits))return
  const n=Number(digits+(m[3]?'.'+m[3]:''))*scale
  if(Number.isSafeInteger(n)&&n>0&&n<=1e12)return n
}
export function split(n,people){
  if(!Number.isSafeInteger(n)||n<=0||!Number.isInteger(people)||people<1||people>999)return
  return Array.from({length:people},(_,i)=>Math.floor(n/people)+Number(i<n%people))
}
function commit(room,user,next,source){
  const before=room.draft
  if(next){
    next.revision=id()
    next.pending=null
    next.source=source
    room.draft=next
  }else delete room.draft
  room.undo={user,before,revision:next?.revision??null,expires:Date.now()+120000}
  delete room.questions
  for(const member of next?.proposedTime?.affected||[]){
    const event=next.proposedTime
    room.questions??={}
    room.questions[member]={id:id(),source:event.source.at(-1),revision:next.revision,epoch:room.epoch,card:next.id,expires:Date.now()+120000,
      choices:['yes','no'],labels:{yes:'Đi được',no:'Không đi được'},prompt:'Bạn có thể tham gia lúc '+event.time+'?',
      proposal:{op:'availability',source:event.source,revision:next.revision}}
  }
}
export function undo(room,user,revision){
  const u=room.undo
  if(!u||u.user!==user||!room.members.includes(user)||u.expires<=Date.now()||u.revision!==revision||(room.draft?.revision??null)!==revision||room.draft?.locked)return false
  if(u.before)room.draft={...u.before,revision:id()}
  else delete room.draft
  delete room.questions
  delete room.undo
  return true
}
export function edit(room,user,manager,op,body){
  const copy=structuredClone(room)
  const status=manual(copy,user,manager,op,body.revision,body)
  if(status===200){
    if(op==='close')delete copy.draft.preview
    commit(room,user,copy.draft,null)
  }
  return status
}
function preview(room,user,manager,p){
  const {op,value:v,targets,qty}=p
  const d=structuredClone(room.draft)
  if(!room.members.includes(user)||d?.locked)return
  if(op.startsWith('create_')){
    const scenario=op.slice(7)
    if(d||!Object.hasOwn(titles,scenario))return
    const next={id:id(),scenario,title:titles[scenario],owner:user,preview:true,items:[],locked:false,startedAt:p.at}
    if(scenario==='meal'){
      next.participants=[user]
      if(p.initial?.place)next.place=p.initial.place
      if(p.initial?.time)Object.assign(next,timeValue(p.initial.time,p.at))
    }
    if(scenario==='expense'){
      next.payer=user
      const total=money(p.initial?.amount||'')
      if(total)next.amount=total+'đ'
      if(/^[1-9]\d{0,2}$/.test(p.initial?.people||''))next.people=p.initial.people+' người'
    }
    return {next}
  }
  if(!d||d.id!==p.card||d.revision!==p.revision)return
  const own=d.owner===user||manager
  const stage={draft:d}
  if(op==='cancel')return (d.scenario==='expense'?user===(d.payer??d.owner):own)?{prompt:'Hủy '+d.title+' cho cả phòng?'}:undefined
  if(op==='available_after'&&d.scenario==='meal'&&d.participants?.includes(user)){
    const t=timeValue(v,p.at,d.day)
    if(!t)return
    d.availableAfter={...d.availableAfter,[user]:t.time}
    return {next:d,prompt:'Chỉ có mặt từ '+t.time+'?'}
  }
  if(['join','leave','add'].includes(op)){
    if(op==='add'&&!clean(v))return
    if(manual(stage,user,manager,op,d.revision,{name:v,qty})!==200)return
    if(op==='add'&&p.size)d.items.at(-1).size=p.size
  }else if(d.scenario==='order'&&['resize','remove'].includes(op)){
    if(op==='resize'&&!['S','M','L','XS','XL'].includes(v))return
    const mine=units(d,user)
    const options=targets.map(key=>mine.find(t=>t.key===key))
    if(!options.length||options.some(t=>!t)||new Set(targets).size!==targets.length)return
    if(options.length>1)return {options,prompt:op==='resize'?'Đổi ly nào sang '+v+'?':'Bỏ ly nào?'}
    if(!changeParts(d,user,[options[0].part],op==='remove'?null:v))return
    if(op==='remove')return {next:d,prompt:'Bỏ '+options[0].label+'?'}
  }else if(d.scenario==='meal'&&own&&['place','time'].includes(op)){
    if(op==='place'){
      if(!clean(v))return
      d.place=v
    }else{
      const t=timeValue(v,p.at,d.day)
      if(!t)return
      const affected=d.participants?.filter(u=>d.availableAfter?.[u]?.slice(0,5)>t.time.slice(0,5))||[]
      if(affected.length){
        d.proposedTime={time:t.time,affected,source:p.source}
        return {next:d,prompt:'Giữ giờ cũ, ghi đề xuất '+t.time+' trùng lịch '+affected.length+' người?'}
      }
      delete d.proposedTime
      Object.assign(d,t)
    }
    return {next:d,prompt:'Đổi '+(room.draft[op]||'chưa có')+' → '+d[op]+'?'}
  }else if(d.scenario==='expense'&&user===(d.payer??d.owner)&&['amount','people'].includes(op)){
    if(op==='amount'){
      const n=money(v)
      if(!n)return
      d.amount=n+'đ'
    }else{
      const n=v.match(/^(\d{1,3})(?:\s+(?:người|bạn|đứa|phần))?$/iu)
      if(!n||!Number(n[1]))return
      d.people=Number(n[1])+' người'
    }
    const shares=split(money(d.amount||''),parseInt(d.people))
    d.settled=false
    return {next:d,prompt:(room.draft.settled?'Mở lại khoản đã chốt. ':'')+(room.draft[op]||'—')+' → '+d[op]+(shares?' · '+shares.at(-1)+'–'+shares[0]+'đ/người':'')+'?'}
  }else return
  return {next:d}
}
export function apply(room,user,manager,p,confirmed=false){
  const result=preview(room,user,manager,p)
  if(!result)return false
  const {next,options,prompt}=result
  if(options)return {proposal:p,choices:options.map(o=>o.key),labels:Object.fromEntries(options.map(o=>[o.key,o.label])),prompt}
  if(!confirmed&&(prompt||p.suggest))return {proposal:p,choices:['confirm'],prompt:prompt||'Áp dụng '+p.op+' '+p.value+'?'}
  commit(room,user,next,p.source)
  return true
}
export function resolve(room,user,manager,q,body){
  if(!q.choices.includes(body.choice))return false
  if(q.proposal.op==='availability'){
    const next=structuredClone(room.draft),event=next?.proposedTime
    if(!event?.affected.includes(user)||next.revision!==q.revision||next.locked||!room.members.includes(user))return false
    event.answers??={}
    event.answers[user]=body.choice
    event.affected=event.affected.filter(u=>u!==user)
    if(body.choice==='yes')next.availableAfter[user]=event.time
    commit(room,user,next,event.source)
    return true
  }
  if(body.choice==='confirm')return apply(room,user,manager,q.proposal,true)
  return apply(room,user,manager,{...q.proposal,targets:[body.choice],suggest:false})
}
