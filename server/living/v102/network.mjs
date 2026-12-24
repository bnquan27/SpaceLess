import weights from './intent.json' with {type:'json'}
import {heads} from '../v101/predict.mjs'
import {attach,features} from '../v101/features.mjs'
import {classifier} from '../model.mjs'

export function family(p){
  if(p.action==='create')return 'create-'+p.scenario
  if(p.scenario==='expense')return 'money'
  if(p.scenario==='meal')return ['join','leave'].includes(p.field)?'attendance':'schedule'
  if(p.field==='item')return 'add'
  return p.field==='remove'?'remove':'edit'
}

export function network(encoder,module){
  const base=classifier(encoder,null,true)
  const run=heads(module)
  const infer=(row,vectors)=>{
    const x=features(row,vectors,base)
    const [domain,action,field,target]=run(x)
    const scoreOf=w=>w.reduce((sum,v,i)=>sum+v*(i===1024?1:x[i]/12),0)
    const intent=scoreOf(weights.intent)
    const names={t:'time',p:'place',l:'leave',j:'join',a:'item',n:'people',m:'amount',s:'size',r:'remove',q:'quantity'}
    const variants={meal:'tplj',order:'asrq',expense:'mn'}[domain.value]
    if(variants&&action.value==='update'){
      const ranked=[...variants].map(k=>({value:names[k],score:scoreOf(weights.fields[k])})).sort((a,b)=>b.score-a.score)
      const best=ranked[0]
      if(best.score>.6&&best.score-ranked[1].score>.3&&field.confidence<.85){
        field.value=best.value
        field.confidence=Math.min(1,best.score)
      }
    }
    const score=Math.sqrt(domain.confidence*action.confidence)
    return {intent,scenario:domain.value,action:action.value,field:field.value,selection:target.value,
      confidence:score,fieldScore:field.confidence,targetScore:target.confidence}
  }
  infer.attach=attach
  return infer
}
