import {units} from './policy.mjs'
import {model,payload} from './model.mjs'
export const models={v11:model}
export function state(row,d){
  const user=row.messages.at(-1).speaker
  const aliases=new Map([[user,'me']])
  const events=row.messages.map(({speaker,text},i)=>{
    if(!aliases.has(speaker))aliases.set(speaker,'p'+aliases.size)
    return {key:'m'+(i+1),who:aliases.get(speaker),text}
  })
  const latest=events.pop()
  return {card:d?{scenario:d.scenario,owner:d.owner===user,locked:d.locked,joined:d.participants?.includes(user),place:d.place,time:d.time,amount:d.amount,people:d.people,settled:d.settled}:null,
    mine:units(d,user).map(({key,label,size})=>({key,label,size})),history:events,latest}
}
export function decode(answer,row,d){
  const r=typeof answer==='string'?JSON.parse(answer):answer
  if(!r||!['request','suggest'].includes(r.intent)||typeof r.op!=='string'||r.op==='none')return
  const s=state(row,d)
  const find=k=>[...s.history,s.latest].find(m=>m.key===k)
  const proof=find(r.valueSource),target=find(r.targetSource)
  if(!Array.isArray(r.targets)||!r.targets.every(k=>s.mine.some(t=>t.key===k)))return
  if(['resize','remove'].includes(r.op)&&(!target||!r.targets.length))return
  if(['available_after','add','resize','time','place','amount','people'].includes(r.op)){
    if(!proof||typeof r.value!=='string'||!r.value.trim()||!proof.text.normalize('NFC').toLowerCase().includes(r.value.normalize('NFC').toLowerCase()))return
  }
  if(r.op==='add'&&(!Number.isInteger(r.qty)||r.qty<1||r.qty>50||r.size&&!['S','M','L','XS','XL'].includes(r.size)))return
  const evidence=[...new Set([s.latest,proof,target].filter(Boolean).map(t=>row.messages[Number(t.key.slice(1))-1]))]
  if(d&&evidence.some(m=>m.at<d.startedAt))return
  const initial={}
  if(r.op.startsWith('create_'))for(const field of ['time','place','amount','people']){
    if(typeof r[field]==='string'&&r[field].length<=80&&r[field]&&s.latest.text.includes(r[field]))initial[field]=r[field]
  }
  return {initial,op:r.op,value:r.value,qty:r.qty,size:r.size,targets:r.targets,suggest:r.intent==='suggest',revision:d?.revision,card:d?.id,at:row.messages.at(-1).at,source:evidence.map(t=>t.id)}
}
export async function decide(ai,name,row,d){
  if(name!==model||d?.locked||units(d,row.messages.at(-1).speaker).length>100)return
  const response=await ai.run(model,payload(state(row,d)))
  return decode(response.choices?.[0]?.message?.content??response.response,row,d)
}
