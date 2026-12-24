import {range,changeParts} from '../v104/units.mjs'
import {schedule} from '../meal.mjs'
import {extract} from '../v103/extract.mjs'
import thresholds from '../v108/thresholds.json' with {type:'json'}

import direct from '../v108.1/direct.json' with {type:'json'}
import {timeValue,numericValue,cupOptions} from './values.mjs'
const titles={meal:'Hẹn ăn',order:'Đơn chung',expense:'Chia tiền'}
const allowed={meal:['join','leave','place','time'],expense:['amount','people'],order:['add_item','resize','increase','decrease','delete_item']}
const label={join:'Tham gia',leave:'Rút khỏi',place:'Đổi địa điểm',time:'Đổi giờ',amount:'Sửa tổng tiền',people:'Sửa số người',resize:'Đổi cỡ',increase:'Tăng số lượng',decrease:'Giảm số lượng',delete_item:'Xóa món',cancel:'Hủy thẻ',add_item:'Thêm món'}
const fold=s=>' '+s.toLowerCase().normalize('NFC').replace(/[^\p{L}\d]+/gu,' ').trim()+' '
const uuid=()=>crypto.randomUUID()
export function score(r){
  return Math.min(r.operationP,...(r.operation==='update'?[r.fieldP,r.cardP]:[]))
}
export function family(r){
  return r.operation==='update'?r.field:r.operation
}
export function policy(r,model){
  if(r.operation==='none'||r.direct_requestP<(typeof model==='string'?direct[model]:model.direct)||r.target==='other')return 'ignore'
  const [low,high]=thresholds[model.name??model][family(r)]??[.5,.9]
  if(score(r)<low)return 'ignore'
  if(['cancel','delete_item'].includes(family(r)))return 'confirm'
  if(score(r)<high)return 'suggest'
  return r.operation.startsWith('create_')?'draft':'apply'
}
function eligible(d,user,manager,field){
  if(d.locked)return false
  if(field==='cancel')return d.owner===user||manager
  if(!allowed[d.scenario].includes(field))return false
  return d.scenario==='order'||field==='join'||field==='leave'||d.owner===user||manager
}
function question(proposal,prompt,choices=['confirm']){
  return {proposal,prompt,choices}
}
function write(room,user,p){
  const before=room.draft
  if(p.cancel){
    delete room.draft
    delete room.undo
    return
  }
  const d=p.next
  d.revision=uuid()
  d.pending=null
  room.draft=d
  room.undo={user,revision:d.revision,before:before??null,expires:Date.now()+120000}
}
export function undo(room,user,revision){
  const u=room.undo
  if(!u||!room.members.includes(user)||u.user!==user||u.revision!==revision||room.draft?.revision!==revision||room.draft.locked||u.expires<=Date.now())return false
  if(u.before)room.draft={...u.before,revision:uuid()}
  else delete room.draft
  delete room.undo
  return true
}
export function location(raw){
  const text=raw.normalize('NFC').trim().replace(/[.!?]+$/u,'').replace(/(?:\s+(?:nhé|nhe|nha|với|đi|ạ))+$/iu,'')
  const span=text.match(/(?:^|\s)(?:sang|thành|qua|ở|tại|địa điểm mới là)\s+(.+)$/iu)?.[1]?.trim()
  if(!span||/ (?:sang|thành|qua|ở|tại) /iu.test(' '+span+' ')||span.length>100||/[\n,;?!]|\s(?:hoặc|hay|vào lúc|lúc|tối mai|ngày mai|sáng mai|vừa nêu|vừa nói|vừa đề xuất)(?:\s|$)/iu.test(span))return
  return span
}
function reference(previous,user,mine){
  if(!previous?.text)return
  const t=fold(previous.text)
  if(/ (?:hay|hoặc|và|không phải|đừng|khác) /u.test(t)||t.match(/ (?:thứ|số) /gu)?.length!==1)return
  const own=previous.speaker===user?/ (?:của|phần|đơn) (?:mình|tôi|tớ|em) /u:/ (?:của|phần|đơn) bạn /u
  if(own.test(t))return range(t,mine)
}
function itemEdit(d,user,r,raw,previous,slots,selected){
  const mine=d.items.filter(t=>t.owner===user)
  const text=fold(raw)
  if(r.field==='add_item'){
    if(slots.ambiguous||!slots.name||slots.name.length>80||!Number.isInteger(slots.qty)||slots.qty<1||slots.qty>50||d.items.length>=50)return
    d.items.push({id:uuid(),name:slots.name,qty:slots.qty,owner:user,size:slots.size||'',notes:slots.notes||''})
    return {detail:slots.name}
  }
  if(!mine.length||d.items.some(t=>t.owner!==user&&text.includes(fold(t.name))))return
  const named=mine.filter(t=>text.includes(fold(t.name)))
  const line=d.items.find((_,i)=>r.target==='line'+i)
  if(line&&(line.owner!==user||named.length&&!named.includes(line)))return
  let parts=range(text,mine)
  if(parts===null)return
  if(!parts&&!named.length&&r.field==='resize'){
    if(!slots.size||!previous||!(r.sourceP>=.5))return
    if(r.source==='alternatives'){
      const options=cupOptions(fold(previous.text),mine)
      if(options.length<2)return
      if(!selected)return {choices:options.map(o=>o.key),labels:Object.fromEntries(options.map(o=>[o.key,o.label]))}
      const choice=options.find(o=>o.key===selected)
      if(!choice)return
      parts=[choice.part]
    }else if(r.source==='previous'){
      parts=reference(previous,user,mine)
      if(!parts)return
    }else return
  }
  if(parts&&named.length&&parts.some(p=>!named.some(t=>t.id===p.id)))return
  if(!selected&&parts&&line&&!parts.some(p=>p.id===line.id))return
  const target=selected?mine.find(t=>t.id===selected):named.length===1?named[0]:line??(mine.length===1?mine[0]:undefined)
  if(!parts&&r.target==='all_mine'&&r.field==='delete_item'&&!named.length&&/ (?:hết|toàn bộ|tất cả) /u.test(text))parts=mine.map(t=>({id:t.id,from:0,to:t.qty}))
  if(!parts&&!selected&&!named.length&&(r.target==='ambiguous'||r.targetP<.6))return {choices:mine.map(t=>t.id)}
  if(!parts&&!target)return selected?null:{choices:mine.map(t=>t.id)}
  if(!parts&&!selected&&r.field==='resize'&&target.qty>1&&!named.length)return
  const grounded=!!parts
  if(!parts)parts=[{id:target.id,from:0,to:target.qty}]
  const detail=parts.map(p=>mine.find(t=>t.id===p.id).name).join(', ')
  if(r.field==='resize'){
    if(!slots.size||!changeParts(d,user,parts,slots.size))return
    return {detail:detail+' → '+slots.size,confirm:!selected&&!named.length&&!grounded}
  }
  if(r.field==='delete_item'){
    if(!changeParts(d,user,parts,null))return
    return {detail,confirm:true}
  }
  if(parts.length!==1||!Number.isInteger(slots.qty)||slots.qty<1)return
  const t=mine.find(t=>t.id===parts[0].id)
  const qty=t.qty+(r.field==='increase'?slots.qty:-slots.qty)
  if(qty<0||qty>50)return
  if(qty===0)d.items=d.items.filter(x=>x.id!==t.id)
  else t.qty=qty
  return {detail:t.name+' → '+qty,confirm:qty===0}
}
export function act(room,user,manager,raw,r,at,model,previous='',selected){
  const mode=policy(r,model)
  if(mode==='ignore'||!room.members.includes(user))return
  const old=room.draft
  const create=r.operation.startsWith('create_')
  if(create&&(old||r.card!=='none'))return
  const field=r.operation==='cancel'?'cancel':r.field
  if(!create&&(!old||r.card!=='current'||!eligible(old,user,manager,field)))return
  if(field==='cancel'&&!create)return question({cancel:true,field},'Hủy thẻ '+old.title+' cho cả phòng?')
  const scenario=create?r.operation.slice(7):old.scenario
  const next=create?{id:uuid(),title:titles[scenario],scenario,owner:user,locked:false,items:[],startedAt:at,preview:true}:structuredClone(old)
  const prior=previous?.at>=old?.startedAt?previous:undefined
  const slots=extract(raw,scenario)
  const inherited=prior&&r.source==='previous'&&r.sourceP>=.5?prior.text:undefined
  let confirm=false,detail=''
  if(scenario==='meal'){
    if(create)next.participants=[user]
    if(['join','leave'].includes(field)&&!create){
      const people=next.participants||[]
      if(people.includes(user)===(field==='join'))return
      next.participants=field==='join'?[...people,user]:people.filter(id=>id!==user)
    }else{
      if(create||field==='time'){
        let delta={}
        if(create)schedule(delta,raw,at)
        else{
          const source=inherited&&!/\d/u.test(raw)?inherited:raw
          delta=timeValue(source,at,old.day)
          if(!delta)return
        }
        Object.assign(next,delta)
        detail=delta.time||''
      }
      if(create||field==='place'){
        const name=location(inherited||raw)
        if(!create&&!name)return
        if(name&&(!create||/(?:tại|ở|địa điểm|địa chỉ) /iu.test(raw)))next.place=name
        if(!create)detail=name
      }
    }
  }else if(scenario==='expense'){
    if(!create)slots[field]=numericValue(field,inherited&&!/\d/u.test(raw)?inherited:raw)
    for(const key of ['amount','people'])if(create||field===key){
      if(slots[key])next[key]=slots[key]
      else if(!create)return
    }
    confirm=!!old?.settled
    detail=create?[slots.amount,slots.people].filter(Boolean).join(' · '):slots[field]
  }else if(!create){
    const result=itemEdit(next,user,r,raw,prior,slots,selected)
    if(!result)return
    if(result.choices)return {...question({field,raw,r,at,model,previous},'Bạn muốn sửa món nào?',result.choices),labels:result.labels}
    confirm=result.confirm
    detail=result.detail
  }
  const p={next,field:create?'create':field}
  if(mode==='suggest'||mode==='confirm'||confirm){
    const prompt=(create?'Tạo nháp '+next.title:label[field])+' '+detail+'?'
    return question(p,prompt.trim())
  }
  write(room,user,p)
}
export function resolve(room,user,manager,q,body){
  const p=q.proposal
  if(!room.members.includes(user)||!q.choices.includes(body.choice))return false
  if(p.field==='create'?room.draft||p.next.owner!==user:!room.draft||!eligible(room.draft,user,manager,p.field))return false
  if(p.r){
    const before=room.draft.revision
    const follow=act(room,user,manager,p.raw,p.r,p.at,p.model,p.previous,body.choice)
    if(follow)return follow
    return room.draft.revision!==before
  }
  if(body.choice!=='confirm')return false
  write(room,user,p)
  return true
}
