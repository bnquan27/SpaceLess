import {predictor as previous,hold as lexical} from '../v106/decision.mjs'
import {apply as commit} from '../v104/decision.mjs'
import model from './role.json' with {type:'json'}

export function role(raw,vector){
  if(lexical(raw))return 'hold'
  if(vector?.length!==model.weights.length)return 'unknown'
  let sum=0,length=0
  for(let i=0;i<vector.length;i++){
    sum+=model.weights[i]*vector[i]
    length+=vector[i]*vector[i]
  }
  const score=model.bias+sum/Math.sqrt(length)
  if(!Number.isFinite(score))return 'unknown'
  if(score>=0)return 'report'
  return score>-.2?'uncertain':'direct'
}

export function hold(room,user,r){
  if(r.sender!==user||!room.members.includes(user))return true
  if(r.role==='direct')return false
  const card=room.draft
  if(r.role!=='uncertain'||!card||r.action!=='update'||card.scenario!==r.scenario)return true
  if(card.scenario==='order')return !card.items.some(t=>t.owner===user)
  if(card.scenario==='meal'&&r.field==='leave')return !card.participants?.includes(user)
  return card.owner!==user
}

function apply(room,user,manager,raw,r,at){
  if(hold(room,user,r))return
  return commit(room,user,manager,raw,r,at)
}

export function predictor(encoder,module){
  const base=previous(encoder,module)
  const run=(row,vectors)=>{
    const last=row.messages.at(-1)
    return {...base(row,vectors),sender:last.speaker,role:role(last.text,vectors.get(last.text))}
  }
  return Object.assign(run,{attach:base.attach,applyDecision:apply,resolve:base.resolve})
}
