import {slots} from './slots.mjs'
import {network,family} from './network.mjs'
import {revise} from '../v101/policy.mjs'
import {schedule} from '../meal.mjs'
import thresholds from './calibration.json' with {type:'json'}

const title={meal:'Hẹn ăn',order:'Đơn chung',expense:'Chia tiền'}
const labels={amount:'tổng tiền',people:'số người',time:'giờ hẹn',place:'địa điểm',item:'tên món',size:'size'}
const norm=s=>' '+s.toLowerCase().normalize('NFC').replace(/[^\p{L}\d]+/gu,' ').trim()+' '
const ask=(proposal,prompt,input)=>({proposal,prompt,choices:input?[]:['confirm'],input})
const missing=(proposal,key)=>ask(proposal,'Bạn muốn ghi '+labels[key]+' nào?',key)
const own=(d,u)=>d.items.filter(t=>t.owner===u)
const allowed=(d,u,manager,p)=>!d||(!d.locked&&d.scenario===p.scenario&&(p.scenario==='order'||p.member||manager||d.owner===u))
const same=(d,patch)=>Object.entries(patch).every(([k,v])=>d[k]===v)

function commit(room,user,manager,p,at){
  const old=room.draft
  if(!allowed(old,user,manager,p)||!!old===p.create)return false
  const d=old||{id:crypto.randomUUID(),owner:user,scenario:p.scenario,title:title[p.scenario],items:[],locked:false,startedAt:at}
  if(p.ids)return revise(d,user,p.ids,p.change)
  if(p.member){
    const list=d.participants||[]
    if(list.includes(user)===p.join)return false
    d.participants=p.join?[...list,user]:list.filter(id=>id!==user)
  }else if(p.item){
    if(!p.item.name||d.items.length>=50||!Number.isInteger(p.item.qty)||p.item.qty<1||p.item.qty>50)return false
    d.items.push({...p.item,owner:user,id:crypto.randomUUID()})
  }else{
    if(!p.create&&same(d,p.patch)||p.patch.expiresAt<=Date.now())return false
    if(p.scenario==='expense'&&p.create&&!p.patch.amount)return false
    Object.assign(d,p.patch)
    if(p.patch.place){
      delete d.placeReview
      delete d.previousPlace
      delete d.selectingPlaceAt
    }
  }
  d.revision=crypto.randomUUID()
  d.pending=null
  room.draft=d
  if(d.scenario==='meal'&&!p.member)room.mealChangedAt=at
  return true
}

function edit(d,user,p,r,text,data,auto){
  const mine=own(d,user)
  if(!mine.length||mine.some(t=>!t.id))return
  const raw=norm(text)
  const hits=mine.filter(t=>raw.includes(norm(t.name)))
  if(!hits.length&&d.items.some(t=>t.owner!==user&&raw.includes(norm(t.name))))return
  const remove=r.field==='remove'
  const quantity=r.field==='quantity'||(hits.length&&r.field==='item'&&!data.size)
  if(remove){
    if(!/ (bỏ|hủy|huỷ|xóa|xoá|gỡ) /u.test(raw))return
    p.change={remove:true}
  }
  else if(quantity){
    const decrease=/ (giảm|bớt|trừ) /u.test(raw)
    if(!decrease&&!/ (thêm|tăng) /u.test(raw))return
    if(data.qty<1||data.qty>50)return
    p.change={delta:decrease?-data.qty:data.qty}
  }else if(data.size)p.change={size:data.size}
  else if(mine.length===1&&r.field==='size'){
    p.ids=[mine[0].id]
    return missing(p,'size')
  }else return
  if(remove&&r.selection==='all'&&/ (hết|toàn bộ|tất cả) /u.test(raw)){
    p.ids=mine.map(t=>t.id)
    return ask(p,'Xóa tất cả '+mine.length+' món của bạn?')
  }
  const indexes={first:[0],second:[1],last:[mine.length-1],pair:[0,1]}
  const explicit=indexes[r.selection]
  const selected=hits.length?hits:explicit&&r.targetScore>=.65?explicit.map(i=>mine[i]).filter(Boolean):
    mine.length===1&&r.selection==='single'?mine:[]
  const pair=!hits.length&&r.selection==='pair'&&selected.length===2&&/ (hai|2) \w+ đầu /u.test(raw)
  if(selected.length!==1&&!pair||explicit&&selected.length!==explicit.length&&!hits.length||
    (!hits.length&&r.selection==='pair'&&!pair)){
    return {proposal:p,prompt:'Bạn muốn sửa món nào?',choices:(hits.length?hits:mine).map(t=>t.id)}
  }
  p.ids=selected.map(t=>t.id)
  const what=remove?'Xóa':p.change.size?'Đổi sang '+p.change.size+':':(p.change.delta>0?'Tăng ':'Giảm ')+data.qty+' phần'
  if(remove||!auto||r.fieldScore<.55||!hits.length&&r.targetScore<.75)
    return ask(p,what+' '+selected.map(t=>t.name).join(', ')+'?')
  revise(d,user,p.ids,p.change)
}

function timing(d,text,at){
  const delta={day:d?.day,period:d?.period}
  schedule(delta,text,at)
  return Object.fromEntries(Object.entries(delta).filter(([k,v])=>v!==undefined&&v!==d?.[k]))
}

export function apply(room,user,manager,raw,r,at){
  const d=room.draft
  const {action,scenario,field,confidence,data}=r
  if(r.intent<.35)return
  if(!title[scenario]||!['create','update','clarify'].includes(action)||!Number.isFinite(confidence)||confidence<.38)return
  const p={scenario,create:!d,patch:{}}
  const member=scenario==='meal'&&['join','leave'].includes(field)
  if(member&&d){p.member=true;p.join=field==='join'}
  if(!allowed(d,user,manager,p)||!d&&action==='update'||d&&action==='create')return
  const auto=r.intent>=.55&&action!=='clarify'&&confidence>=thresholds[family(r)].t
  let prompt
  if(scenario==='meal'){
    if(p.member){
      prompt=p.join?'Tham gia cuộc hẹn này?':'Rút khỏi cuộc hẹn này?'
    }else if(d&&field==='place'){
      if(!data.place)return missing(p,'place')
      p.patch.place=data.place
      prompt='Chuyển địa điểm đến '+data.place+'?'
    }else{
      p.patch=timing(d,raw,at)
      if(d&&!p.patch.time&&!p.patch.day)return missing(p,'time')
      if(!d&&!p.patch.time&&!p.patch.day&&!p.patch.period)return missing(p,'time')
      prompt=(d?'Đổi giờ hẹn sang ':'Tạo hẹn ăn ')+(p.patch.time||'theo tin vừa gửi')+'?'
    }
  }else if(scenario==='expense'){
    if(data.amount&&(!d||field==='amount'))p.patch.amount=data.amount
    if(data.people&&(!d||field==='people'))p.patch.people=data.people
    if(!d&&!p.patch.amount||d&&!Object.keys(p.patch).length)return missing(p,d&&field==='people'?'people':'amount')
    prompt=(d?'Cập nhật ':'Chia tiền ')+Object.values(p.patch).join(' · ')+'?'
  }else if(d){
    const named=own(d,user).some(t=>norm(raw).includes(norm(t.name)))
    if(field!=='item'||named)return edit(d,user,p,r,raw,data,auto)
    p.item={name:data.name,qty:data.qty,notes:data.notes,size:data.size||''}
    if(!data.name)return missing(p,'item')
    prompt='Thêm '+data.qty+' × '+data.name+'?'
  }else prompt='Mở đơn gom món cho nhóm?'
  if(!auto||d&&r.fieldScore<.5)return ask(p,prompt)
  commit(room,user,manager,p,at)
}

export function resolve(room,user,manager,question,body){
  const p=structuredClone(question.proposal)
  if(question.input){
    if(typeof body.answer!=='string'||body.choice!=='input')return false
    const answer=body.answer.trim()
    if(!answer||answer.length>60||/[\u0000-\u001f]/u.test(answer))return false
    const key=question.input
    const value=slots(answer,p.scenario)
    if(key==='time'){
      const delta=timing(room.draft,answer,Date.now())
      if(!delta.time)return false
      Object.assign(p.patch,delta)
    }else if(key==='place')p.patch.place=answer
    else if(key==='item')p.item.name=answer
    else if(key==='size'&&value.size)p.change={size:value.size}
    else if(['amount','people'].includes(key)&&value[key])p.patch[key]=value[key]
    else return false
  }else{
    if(!question.choices.includes(body.choice))return false
    if(body.choice!=='confirm')p.ids=[body.choice]
  }
  return commit(room,user,manager,p,Date.now())
}

export function predictor(encoder,module){
  const infer=network(encoder,module)
  const run=(row,vectors)=>{
    const r=infer(row,vectors)
    return {...r,data:slots(row.messages.at(-1).text,r.scenario)}
  }
  return Object.assign(run,{attach:infer.attach,applyDecision:apply,resolve})
}
