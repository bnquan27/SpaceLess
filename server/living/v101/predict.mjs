import {actions,scenarios,targets,fields,features,attach} from './features.mjs'
import {classifier} from '../model.mjs'
import report from './training.json' with {type:'json'}

export function heads(module){
  const {memory,input,classify}=new WebAssembly.Instance(module).exports
  const buffer=new Float32Array(memory.buffer,input(),1055)
  return x=>{
    if(x.length!==1055||!x.every(Number.isFinite))throw Error('invalid input')
    buffer.set(x)
    classify()
    let offset=0
    return [scenarios,actions,fields,targets].map((values,k)=>{
      const logits=buffer.slice(offset,offset+=values.length)
      const max=Math.max(...logits),index=logits.indexOf(max)
      const confidence=1/Array.from(logits).reduce((sum,v)=>sum+Math.exp((v-max)/report.temperature[k]),0)
      return {index,value:values[index],confidence}
    })
  }
}

export function contextual(encoder,module){
  const base=classifier(encoder,null,true)
  const predict=heads(module)
  const run=(row,vectors)=>{
    const [group,op,field,target]=predict(features(row,vectors,base))
    const confidence=Math.min(group.confidence,op.confidence)
    const scenario=op.value==='ignore'?'none':group.value
    const action=scenario==='none'?'ignore':op.value
    return {scenario,action,field:field.value,selection:target.value,confidence,
      certainty:Math.min(field.confidence,target.confidence),contextual:true}
  }
  run.attach=attach
  return run
}
