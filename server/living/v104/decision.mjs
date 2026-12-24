import {apply as base,resolve as answer,predictor as previous} from '../v103/decision.mjs'
import {extract} from '../v103/extract.mjs'
import {range,changeParts} from './units.mjs'
import weights from './recovery.json' with {type:'json'}

const scenarios={M:'meal',E:'expense',O:'order'}
const fields={t:'time',p:'place',l:'leave',j:'join',a:'item',n:'people',m:'amount',s:'size',r:'remove',q:'quantity'}
const fold=s=>' '+s.normalize('NFC').toLowerCase().replace(/[^\p{L}\d]+/gu,' ').trim()+' '
const blocked=/ (?:đừng|chưa cần|chưa muốn|chưa định|không cần|không muốn|không phải|không định|giữ nguyên|chớ|(?:không|chưa|chẳng|đâu có) (?:có )?(?:xin |muốn )?(?:rút|tham gia|bỏ|giảm|gỡ|hủy|huỷ|xóa|xoá|thêm|mở|tạo|sửa|đổi|đặt|chia|gom|tăng|trừ|chuyển|dời|điều chỉnh)) /u
const exits=/ (?:rút|gạch|bỏ|xóa|xoá|gỡ|trừ|giảm|bớt|loại|hủy|huỷ) /u
const departure=/ (?:xin vắng|xin rút|rút tên|rút khỏi|không (?:thể )?đi (?:được|nữa)|không dự|không tham gia|trừ (?:anh|em|tớ|mình) ra) /u
const removeFrom=/ khỏi (?=(?:danh sách|nhóm|cuộc|lịch|buổi|đơn|phần|bữa|dòng|mục|thẻ|order|đợt|kèo|bảng|list|suất) )/gu
const allowedSource=text=>{
  if(blocked.test(text.replace(/ (?:xin phép rút|xin rút|rút) không tham gia /u,' rút ')))return
  if(!text.includes(' khỏi '))return text
  const cleaned=text.replace(removeFrom,(match,offset)=>exits.test(text.slice(0,offset+1))?' ':match)
  if(!cleaned.includes(' khỏi '))return cleaned
}

function recover(r,row,vector){
  const len=Math.sqrt(vector.reduce((s,v)=>s+v*v,0))
  const scores=Object.entries(weights).map(([label,w])=>[label,vector.reduce((s,v,i)=>s+v*w[i]/len,w[1024])])
  scores.sort((a,b)=>b[1]-a[1])
  const [[label,score],[,second]]=scores
  if(score<.55||score-second<.30)return r
  if(label==='NI')return {...r,action:'ignore'}
  const scenario=scenarios[label[0]],field=fields[label[2]]
  const card=row.state.objects[0]
  if(card?scenario!==card.scenario||label[1]!=='U':label[1]!=='C')return r
  if(field==='remove'||field==='quantity'||field==='size')return r
  const raw=row.messages.at(-1).text
  const data=extract(raw,scenario)
  if(scenario==='expense'&&(!data.amount&&!data.people||r.scenario!=='expense'))return r
  if(field==='item'&&(!data.name||!data.counted&&!data.size||data.ambiguous))return r
  if(field==='item'&&card.items.some(t=>fold(raw).includes(fold(t.name))))return r
  if(!card&&r.scenario!==scenario&&score<.72)return r
  const same=r.scenario===scenario&&r.action===(card?'update':'create')
  const confidence=Math.min(1,score)
  return {...r,scenario,action:card?'update':'create',field:field??r.field,data,
    confidence:Math.max(same?r.confidence:0,confidence),fieldScore:Math.max(field===r.field?r.fieldScore:0,confidence),
    intent:Math.max(r.intent,score),support:Math.max(r.scenario===scenario?r.support:0,score)}
}

export function apply(room,user,manager,raw,r,at){
  const d=room.draft
  if(d?.locked)return
  const text=allowedSource(fold(raw))
  if(!text)return
  const source=fold(raw).includes(' khỏi ')?text.trim():raw
  if(d?.scenario==='meal'){
    const leave=departure.test(fold(raw))||exits.test(text)&&fold(raw).includes(' khỏi ')
    if(leave&&r.field==='leave'&&r.intent>.45&&r.action!=='conflict'){
      if(!d.participants?.includes(user))return
      d.participants=d.participants.filter(id=>id!==user)
      d.revision=crypto.randomUUID()
      d.pending=null
      return
    }
  }
  if(d?.scenario==='order'){
    const mine=d.items.filter(t=>t.owner===user)
    const subtract=/ (?:bỏ|hủy|huỷ|xóa|xoá|gỡ|bớt|giảm|trừ) /u.test(text)
    if(!r.data.ambiguous&&(r.data.size||subtract)){
      const parts=range(text,mine)
      if(parts!==undefined){
        if(!parts||!parts.length||d.items.some(t=>t.owner!==user&&text.includes(fold(t.name)))||
          !subtract&&!/ (?:đổi|sửa|chuyển|chỉnh|sang|lên|xuống|thành|nâng|hạ|lấy) /u.test(text)||
          / (?:hôm qua|lúc trước|đã|nếu|hay là|có nên) /u.test(text)||raw.includes('?'))return
        const names=mine.filter(t=>text.includes(fold(t.name)))
        if(names.length&&parts.some(p=>!names.some(t=>t.id===p.id)))return
        if(subtract){
          if(r.data.size||/ (?:đá|đường|topping|trân châu) /u.test(text)||r.action==='ignore'||r.intent<.4)return
          const n=parts.reduce((n,t)=>n+t.to-t.from,0)
          if(parts.some(p=>mine.some(t=>t.id===p.id&&p.to-p.from===t.qty))||r.confidence<.65)
            return {choices:['confirm'],proposal:{parts,size:null},prompt:'Bỏ '+n+' phần đã chọn khỏi đơn?'}
          changeParts(d,user,parts,null)
          return
        }
        if(r.action==='ignore'||r.intent<.45||r.support<.4){
          return {choices:['confirm'],proposal:{parts,size:r.data.size},
            prompt:'Đổi '+parts.reduce((n,p)=>n+p.to-p.from,0)+' phần sang size '+r.data.size+'?'}
        }
        changeParts(d,user,parts,r.data.size)
        return
      }
    }
    if(/ (?:thứ|số) (?:\d+|\p{L}+) /u.test(text)&&/ (?:ly|dòng|cốc|chai|phần|suất|hộp) /u.test(text)&&r.data.size)return
    if(/ rút (?:hết|tất cả|toàn bộ) /u.test(text)&&mine.length&&r.field==='remove'){
      return {choices:['confirm'],proposal:{scenario:'order',create:false,ids:mine.map(t=>t.id),change:{remove:true}},
        prompt:'Xóa tất cả món của bạn?'}
    }
  }
  return base(room,user,manager,source,r,at)
}

export function resolve(room,user,manager,q,body){
  if(q.proposal.parts)return body.choice==='confirm'&&q.choices.includes('confirm')&&
    changeParts(room.draft,user,q.proposal.parts,q.proposal.size)
  return answer(room,user,manager,q,body)
}

export function predictor(encoder,module){
  const infer=previous(encoder,module)
  const run=(row,vectors)=>recover(infer(row,vectors),row,vectors.get(row.messages.at(-1).text))
  return Object.assign(run,{attach:infer.attach,applyDecision:apply,resolve})
}
