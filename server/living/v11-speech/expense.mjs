import {ops} from './model.mjs'
import {candidates} from './numbers.mjs'
export {input,allowed,offer,confirm} from '../v11-expense/expense.mjs'

export function decode(raw,state){
  const r=typeof raw==='string'?JSON.parse(raw):raw
  if(r?.kind!=='request'||!ops.includes(r.op)||r.op==='none'||r.targetSource!==state.latest.key)return
  if(r.op==='cancel')return r.operand===0?{op:r.op,targetSource:r.targetSource}:undefined
  const [field,mode]=r.op.split('_')
  if(!Number.isSafeInteger(r.operand)||r.operand<=0)return
  for(const source of [state.latest,state.history.at(-1)]){
    if(!source)continue
    const values=candidates(source.text).filter(v=>v.field===field)
    if(!values.length)continue
    if(values.length!==1||values[0].operand!==r.operand)return
    return {op:r.op,field,mode,operand:r.operand,quote:values[0].span,targetSource:state.latest.key,valueSource:source.key}
  }
}
