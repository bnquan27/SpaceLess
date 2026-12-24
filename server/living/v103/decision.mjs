import {network} from '../v102/network.mjs'
import {apply as previous,resolve as accept} from '../v102/decision.mjs'
import {revise} from '../v101/policy.mjs'
import {extract} from './extract.mjs'
import weights from './weights.json' with {type:'json'}

const fields={t:'time',p:'place',l:'leave',j:'join',a:'item',n:'people',m:'amount',s:'size',r:'remove',q:'quantity'}
const domain={meal:'M',order:'O',expense:'E'}
const folded=s=>' '+s.normalize('NFC').toLowerCase().replace(/[^\p{L}\d]+/gu,' ').trim()+' '
const confirm=(proposal,prompt)=>({choices:['confirm'],proposal,prompt})
const owns=(d,u)=>d.items.filter(t=>t.owner===u)
function select(mine,text){
  const named=mine.filter(t=>text.includes(folded(t.name)))
  if(named.length)return named
  if(/ (?:thứ hai|số hai|thứ 2|số 2) /u.test(text))return mine.slice(1,2)
  if(/ (?:hai|2) (?:ly|món|cốc|phần|cái) đầu /u.test(text))return mine.length>=2?mine.slice(0,2):[]
  if(/ (?:đầu|thứ nhất|số 1) /u.test(text))return mine.slice(0,1)
  if(/ (?:cuối|sau cùng) /u.test(text))return mine.slice(-1)
  return []
}
function subtract(d,user,text,data,clear){
  const mine=owns(d,user)
  if(!mine.length||mine.some(t=>!t.id)||data.ambiguous)return
  const all=/ (hết|toàn bộ|tất cả) /u.test(text)
  const proposal={scenario:'order',create:false}
  const chosen=select(mine,text)
  if(!chosen.length&&d.items.some(t=>t.owner!==user&&text.includes(folded(t.name))))return
  if(all&&!chosen.length){
    if(data.counted||/ (?:một|hai|ba|bốn|năm|\d+) /u.test(text))return
    proposal.ids=mine.map(t=>t.id)
    proposal.change={remove:true}
    return confirm(proposal,'Xóa toàn bộ '+mine.length+' món của bạn?')
  }
  const amount=text.match(/ (?:bỏ|hủy|huỷ|xóa|xoá|gỡ|giảm|trừ|bớt) (?:bớt )?(một|hai|ba|bốn|năm|\d+) /u)?.[1]
  const decrement=data.counted||amount||/ (giảm|bớt|trừ) /u.test(text)
  const n=amount?Number(({một:1,hai:2,ba:3,bốn:4,năm:5})[amount]??amount):data.qty
  if(!decrement&&/ (?:đá|đường|topping|trân châu|sữa) /u.test(text)&&!chosen.length)return
  if(!Number.isSafeInteger(n)||n<1||n>50)return
  proposal.change=decrement?{delta:-n}:{remove:true}
  if(!chosen.length&&/ (?:thứ|số) /u.test(text))return
  const options=chosen.length?chosen:mine
  if(options.length!==1){
    return {proposal,choices:options.map(t=>t.id),prompt:decrement?'Giảm '+n+' phần của món nào? Nếu hết, dòng đó sẽ bị xóa.':'Xóa toàn bộ dòng nào?'}
  }
  const item=options[0]
  proposal.ids=[item.id]
  if(!decrement)return confirm(proposal,'Xóa dòng '+item.name+' × '+item.qty+'?')
  if(n>item.qty)return
  if(n===item.qty)return confirm(proposal,'Bỏ '+n+' phần sẽ xóa dòng '+item.name+'. Xác nhận?')
  if(!clear)return confirm(proposal,'Giảm '+item.name+' từ '+item.qty+' còn '+(item.qty-n)+'?')
  revise(d,user,proposal.ids,proposal.change)
}

export function resolve(room,user,manager,q,body){
  const d=room.draft
  const delta=q.proposal.change?.delta
  if(delta<0){
    if(!d||d.locked||!q.choices.includes(body.choice)||d.scenario!=='order')return false
    const ids=body.choice==='confirm'?q.proposal.ids:[body.choice]
    if(ids?.length!==1)return false
    const item=owns(d,user).find(t=>t.id===ids[0])
    if(!item||!Number.isSafeInteger(delta)||item.qty+delta<0)return false
    return revise(d,user,ids,item.qty+delta===0?{remove:true}:{delta})
  }
  return accept(room,user,manager,q,body)
}

export function apply(room,user,manager,raw,r,at){
  const d=room.draft
  if(d?.locked||!domain[r.scenario]||r.intent<.35||r.support<.32||
     !['create','update','clarify'].includes(r.action))return
  const text=folded(raw)
  if(d&&r.scenario!==d.scenario)return
  if(/ (đừng|khỏi|chưa cần|không cần|chưa muốn|không muốn|không phải|giữ nguyên) /u.test(text))return
  if(d?.scenario==='order'){
    if(r.data.ambiguous)return
    if(/ (bỏ|hủy|huỷ|xóa|xoá|gỡ|bớt|giảm|trừ) /u.test(text)){
      if(r.action==='create'||r.field==='item'&&!r.data.counted||/ (?:bỏ|giảm|bớt) (?:đá|đường|topping|trân châu|sữa) /u.test(text))return
      return subtract(d,user,text,r.data,r.support>=.55&&r.confidence>=.65)
    }
    if(r.field==='remove')return
  }
  const q=previous(room,user,manager,raw,r,at)
  if(!q||q.input||q.choices[0]!=='confirm'||r.action==='clarify')return q
  const p=q.proposal
  if(p.change?.remove||p.change?.delta<0||r.support<.57||r.intent<.48||r.confidence<.58)return q
  if(p.scenario==='expense'&&(r.confidence<.76||r.support<.68||d&&r.fieldScore<.62))return q
  if(p.scenario==='meal'&&!d&&r.confidence<.76)return q
  if(d&&!p.change&&r.fieldScore<.51)return q
  if(p.change&&(!p.ids?.length||r.targetScore<.6&&!owns(d,user).some(t=>text.includes(folded(t.name)))))return q
  if(!accept(room,user,manager,q,{choice:'confirm'}))return q
}

export function predictor(encoder,module){
  const infer=network(encoder,module)
  const run=(row,vectors)=>{
    const r=infer(row,vectors)
    const text=row.messages.at(-1).text
    const v=vectors.get(text)
    const scale=Math.sqrt(v.reduce((a,x)=>a+x*x,0))
    const score=k=>v.reduce((s,x,i)=>s+x*weights[k][i]/scale,weights[k][1024])
    const support=domain[r.scenario]?score(domain[r.scenario]):0
    if(score('NI')>.48)r.action='ignore'
    if(r.action==='update'&&support>=.48){
      const candidates={meal:'tplj',order:'asrq',expense:'mn'}[r.scenario]
      if(candidates){
        const ranks=[...candidates].map(k=>[fields[k],score(k)]).sort((a,b)=>b[1]-a[1])
        const [field,value]=ranks[0]
        if(value>.55&&value-ranks[1][1]>.24&&(r.field===field||r.fieldScore<.78)){
          r.fieldScore=r.field===field?Math.max(value,r.fieldScore):value
          r.field=field
        }
      }
    }
    return {...r,support,data:extract(text,r.scenario)}
  }
  return Object.assign(run,{attach:infer.attach,applyDecision:apply,resolve})
}
