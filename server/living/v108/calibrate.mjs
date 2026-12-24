import {cases} from './cases.mjs'
import fs from 'node:fs'
import {family,score} from './policy.mjs'
import {unpack} from './replay.mjs'
const validation=cases.filter(c=>c.split==='validation')
const limits={}
for(const model of ['flash','clef2']){
  const rows=JSON.parse(fs.readFileSync('val-'+model+'.json')).map((a,i)=>{
    const r=unpack(a),c=validation[i]
    return {key:family(r),p:score(r),label:c.label,group:c.s}
  })
  const table=limits[model]={}
  for(const k of new Set(rows.map(r=>r.key))){
    if(k==='none')continue
    const group=rows.filter(r=>r.key===k)
    let best=-1
    for(const low of [.5,.35,.2])for(const high of [.8,.9,.7,.6,.5,.4]){
      if(high<low)continue
      const n=group.filter(({label,p,group})=>{
        if(label.startsWith('NI'))return p<low
        if(label[1]==='Q')return p>=low
        const match=k.startsWith('create_')?({create_meal:'MC',create_expense:'EC',create_order:'OC'})[k]===label:label[1]==='U'&&group[0]===label[0]
        return match&&p>=high
      }).length
      if(n>best){best=n;table[k]=[low,high]}
    }
  }
}
fs.writeFileSync('thresholds.json',JSON.stringify(limits,null,2)+'\n')
