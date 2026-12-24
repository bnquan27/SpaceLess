import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {features,logit} from './context.mjs'

const read=name=>readFileSync(new URL(name,import.meta.url))
const rows=read('train.jsonl').toString().trim().split('\n').map(JSON.parse)
const bytes=read('../target/weights.bin')
const router=new Float32Array(bytes.buffer,bytes.byteOffset+535946*4,5696)
const base=new Float32Array([...router.slice(0,41*64),...router.slice(68*64,69*64)])
const initial=Array.from({length:65},(_,i)=>router[4416+i*16+2]-router[4416+i*16])
const weights=[...initial.slice(0,64),0,0,0,0,initial[64]]
const data=rows.map(({text,history,title,place})=>[features(base,text,history.at(-1)),+(!!title||!!place)])
assert.equal(new Set(rows.map(r=>JSON.stringify([r.history,r.text]))).size,rows.length)
assert.equal(data[0][0].length,weights.length)
const accuracy=()=>data.filter(([x,y])=>+(logit(weights,x)>0)===y).length
console.log('before',accuracy(),rows.length)
for(let epoch=0;epoch<1600;epoch++){
  const gradient=weights.map(()=>0)
  for(const [x,y] of data){
    const error=1/(1+Math.exp(-logit(weights,x)))-y
    for(let i=0;i<x.length;i++)gradient[i]+=error*x[i]
  }
  for(let i=0;i<weights.length;i++)weights[i]-=.35*(gradient[i]/data.length+.0005*weights[i])
}
assert.ok(weights.every(Number.isFinite))
console.log('after',accuracy(),rows.length,'context',weights.slice(64))
writeFileSync(new URL('../target/meal.json',import.meta.url),JSON.stringify({
  base:Buffer.from(base.buffer).toString('base64'),weights
}))
