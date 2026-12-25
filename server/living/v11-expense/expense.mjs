import {ops} from './model.mjs'
import {parseValue} from './numbers.mjs'
import {apply} from '../v11/policy.mjs'
export function allowed(room,user){
  const d=room?.draft
  return !!(room?.since&&room.members.includes(user)&&room.votes.includes(user)&&d?.scenario==='expense'&&!d.locked&&(d.payer??d.owner)===user)
}
export function input(d,messages){
  const turns=messages.map(({text,speaker},i)=>({key:'m'+(i+1),who:speaker===messages.at(-1).speaker?'me':'peer',text}))
  const latest=turns.pop()
  return {amount:parseValue('amount',d.amount||''),people:parseValue('people',d.people||''),history:turns,latest}
}
export function decode(raw,state){
  const r=typeof raw==='string'?JSON.parse(raw):raw
  if(!ops.includes(r?.op)||r.op==='none'||r.targetSource!==state.latest.key)return
  if(r.op==='cancel')return r.operand===0?{op:r.op,targetSource:r.targetSource}:undefined
  const [field,mode]=r.op.split('_')
  const quote=r.quote
  if(!Number.isSafeInteger(r.operand)||r.operand<=0||typeof quote!=='string'||!quote.trim()||quote.length>100)return
  const source=[...state.history,state.latest].find(t=>t.key===(r.valueSource||state.latest.key))
  if(!source||parseValue(field,quote)!==r.operand)return
  const text=source.text.toLowerCase().normalize('NFC'),span=quote.toLowerCase().normalize('NFC').trim()
  const pos=text.indexOf(span)
  if(pos<0||/[\p{L}\d]/u.test(text[pos-1]||'')||/[\p{L}\d]/u.test(text[pos+span.length]||''))return
  if(/\d[.,]$/u.test(text.slice(0,pos))||/^[.,]\d/u.test(text.slice(pos+span.length)))return
  const suffix=text.slice(pos+span.length)
  if(field==='amount'&&(/^\s*(?:k|ngàn|nghìn|tr|triệu)(?:\s|$|[.!?,])/u.test(suffix)||/\d\s*$/u.test(span)&&r.operand<1000&&!/\p{L}/u.test(span)))return
  const instruction=' '+state.latest.text.toLowerCase().replace(/[^\p{L}\d]+/gu,' ')+' '
  const absolute=/ (?:còn|thành|về|lên|xuống) /u.test(instruction)
  const plus=/ (?:thêm|cộng|tăng) /u.test(instruction)
  const minus=/ (?:bớt|trừ|giảm|bỏ) /u.test(instruction)
  if(plus&&minus||absolute&&mode!=='set'||!absolute&&plus&&mode!=='add'||!absolute&&minus&&mode!=='subtract')return
  return {op:r.op,field,mode,operand:r.operand,quote,targetSource:r.targetSource,valueSource:source.key}
}
function plan(d,m){
  if(m.op==='cancel')return {op:'cancel',prompt:'Hủy toàn bộ thẻ chia tiền?'}
  const {field,mode,operand}=m
  const before=parseValue(field,d[field]||'')
  const n=mode==='set'?operand:before+(mode==='add'?operand:-operand)
  if(!Number.isSafeInteger(n)||n<1||n>(field==='amount'?1e12:999)||n===before)return
  const unit=field==='amount'?'đ':' người'
  const delta=mode==='set'?'':(mode==='add'?' + ':' − ')+operand+unit
  return {op:field,value:n+unit,prompt:(d.settled?'Mở lại khoản đã chốt. ':'')+(before===undefined?'Chưa đặt':before+unit)+delta+' → '+n+unit+'?'}
}
export function offer(room,user,m,source,proof){
  if(!allowed(room,user))return
  const d=room.draft,p=plan(d,m)
  if(!p)return
  const key=JSON.stringify([d.id,source])
  room.expenseRequests??={}
  for(const [k,v] of Object.entries(room.expenseRequests)){
    if(!v.done&&v.expires<=Date.now())delete room.expenseRequests[k]
  }
  const old=room.expenseRequests[key]
  if(old)return old.done||old.expires<=Date.now()||old.user!==user?undefined:old.question
  const question={id:crypto.randomUUID(),revision:d.revision,source,prompt:p.prompt,choices:['confirm'],expires:Date.now()+120000}
  const {quote,...mutation}=m
  room.expenseRequests[key]={user,epoch:room.epoch,question,proof,m:mutation,expires:question.expires}
  return question
}
export function confirm(room,user,body,now=Date.now()){
  if(!allowed(room,user)||body.choice!=='confirm')return
  const entry=Object.entries(room.expenseRequests||{}).find(([,v])=>v.question?.id===body.request)
  if(!entry)return
  const [key,r]=entry,d=room.draft
  if(key!==JSON.stringify([d.id,r.question.source])||r.user!==user||r.epoch!==room.epoch||r.expires<=now||r.question.revision!==body.revision)return
  const p=plan(d,r.m)
  if(!p)return
  if(d.revision!==body.revision||r.question.prompt!==p.prompt){
    r.question={...r.question,id:crypto.randomUUID(),revision:d.revision,prompt:p.prompt}
    return {question:r.question,recalculated:true}
  }
  if(apply(room,user,false,{...p,card:d.id,revision:d.revision,source:r.proof.map(t=>t.id)},true)!==true)return
  room.expenseRequests[key]={done:true}
  return {applied:true}
}
