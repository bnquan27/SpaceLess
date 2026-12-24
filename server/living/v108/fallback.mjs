import {predictor as baseline} from '../v107/decision.mjs'
import calibration from './baseline-calibration.json' with {type:'json'}

export function fallback(encoder,heads){
  const base=baseline(encoder,heads)
  function applyDecision(room,user,manager,raw,r,at){
    const shadow=structuredClone(room)
    const suggestion=base.applyDecision(shadow,user,manager,raw,r,at)
    if(suggestion)return suggestion
    const d=shadow.draft,old=room.draft
    if(!d||d.revision===old?.revision||old?.locked||!room.members.includes(user))return
    const peer=old?.items.filter(t=>t.owner!==user)||[]
    if(peer.some(t=>JSON.stringify(t)!==JSON.stringify(d.items.find(x=>x.id===t.id))))return
    if(!old)d.preview=true
    const k=(old?'update':'create')+'-'+d.scenario
    const bucket=calibration[k]
    const confidence=bucket?.find(x=>r.confidence<=x.upper)?.probability??0
    const confirm=old?.settled||old?.items.some(t=>!d.items.some(x=>x.id===t.id))
    if(confirm||confidence<.8){
      return {proposal:{calibrated:true,next:d},choices:['confirm'],prompt:(old?'Cập nhật ':'Tạo bản nháp ')+d.title+'?'}
    }
    room.draft=d
  }
  function resolve(room,user,manager,q,body){
    const p=q.proposal
    if(!p.calibrated)return base.resolve(room,user,manager,q,body)
    if(room.draft?.locked||!room.members.includes(user)||body.choice!=='confirm')return false
    if(room.draft&&room.draft.scenario!=='order'&&room.draft.owner!==user&&!manager)return false
    room.draft=p.next
    return true
  }
  return Object.assign((row,vectors)=>base(row,vectors),{attach:base.attach,applyDecision,resolve})
}
