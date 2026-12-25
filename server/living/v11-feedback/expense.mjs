import {ops} from '../v11-context/model.mjs'
import {inspect,parseValue} from './numbers.mjs'
export {allowed,offer,confirm} from '../v11-expense/expense.mjs'

export function decode(raw,state){
  const r=typeof raw==='string'?JSON.parse(raw):raw
  if(r?.kind!=='request'||!ops.includes(r.op)||r.op==='none'||r.targetSource!==state.latest.key)return
  if(r.op==='cancel')return r.operand===0?{op:r.op,targetSource:r.targetSource}:undefined
  const [field,mode]=r.op.split('_')
  if(!Number.isSafeInteger(r.operand)||r.operand<=0)return
  const latest=inspect(state.latest.text)
  if(latest.unresolved)return
  const matches=[]
  for(const source of latest.found.length?[state.latest]:state.history){
    const {found,unresolved}=source===state.latest?latest:inspect(source.text)
    if(unresolved||found.length!==1)continue
    const value=found[0]
    if(value.field===field&&value.operand===r.operand)matches.push({source,value})
  }
  if(matches.length!==1)return
  const {source,value}=matches[0]
  return {op:r.op,field,mode,operand:r.operand,quote:value.span,targetSource:state.latest.key,valueSource:source.key}
}

export function input(d,messages){
  const names=new Map([[messages.at(-1).speaker,'me']])
  const history=messages.map(({speaker,text},i)=>{
    if(!names.has(speaker))names.set(speaker,'peer'+names.size)
    return {key:'m'+(i+1),who:names.get(speaker),text}
  })
  const latest=history.pop()
  return {amount:parseValue('amount',d.amount||''),people:parseValue('people',d.people||''),history,latest}
}
