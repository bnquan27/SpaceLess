import {execFileSync} from 'node:child_process'
import {readFileSync as read,writeFileSync as write,mkdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'

const versions={v10:'65f2be58d6fcafe1ac00458bd1d7bf4182a927b2',v101:'23e7955'}
const files=['service.mjs','draft.mjs','model.mjs','meal.mjs','meals/context.mjs','deadlines.mjs']
const digest=x=>createHash('sha256').update(x).digest('hex')
for(const [key,ref] of Object.entries(versions)){
  const base='../target/ref-'+key+'/'
  for(const folder of ['meals','target','v101'])mkdirSync(base+folder,{recursive:true})
  const expected=key==='v10'?JSON.parse(read('../audit400/frozen.json')).hashes:JSON.parse(read('../v101/frozen.json'))
  const list=key==='v101'?[...files,...['policy.mjs','predict.mjs','features.mjs','training.json'].map(f=>'v101/'+f)]:files
  for(const file of list){
    const data=execFileSync('git',['show',ref+':server/living/'+file]).toString().replaceAll('\r\n','\n')
    const hash=expected[key==='v10'?file:file.startsWith('v101/')?file.slice(5):'../'+file]
    assert.ok([digest(data),digest(data.replaceAll('\n','\r\n'))].includes(hash),file)
    write(base+file,data)
  }
  for(const file of ['meal.json','patterns.json','encoder.wasm',...(key==='v101'?['heads101.wasm']:[])]){
    const data=read('../target/'+file)
    assert.equal(digest(data),expected[(key==='v10'?'':'../')+'target/'+file],file)
    write(base+'target/'+file,data)
  }
}
