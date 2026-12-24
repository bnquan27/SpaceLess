import {readFileSync as read,writeFileSync as write} from 'node:fs'
import {cache,lines,json} from '../v101/cache.mjs'
import assert from 'node:assert/strict'

const rows=[]
function add(vector,report){
  const x=Float64Array.from(vector)
  assert.equal(x.length,1024)
  const size=Math.hypot(...x)
  rows.push({x:x.map(v=>v/size),y:report?1:-1})
}
const pairs=cache('pairs7')
assert.equal(pairs.size,160)
json('pairs7.json').forEach((t,i)=>add(pairs.get(t),i%2===0))
for(const n of [5,6]){
  const root='../v10'+n+'/'
  const vectors=new Map([...cache(root+'blind'+n+'A'),...cache(root+'blind'+n+'B')])
  const labels=read(root+'a10'+n+'.txt','utf8').trim().split(/\s+/u)
  const reported=new Set([235,2,169,336,103,270,37,204,371,138,305,72,239,6,173,340,107,274,41,208,150,317,84,57,224,395,162])
  for(const [i,c] of lines(root+'cases.jsonl').entries()){
    const report=n===5?reported.has(c.id):labels[i]==='NI+R'
    if(report||labels[i]!=='NI')add(vectors.get(c.turns[2]),report)
  }
}

function dot(a,b){
  let s=0
  for(let j=0;j<a.length;j++)s+=a[j]*b[j]
  return s
}
function plus(a,b,k){
  for(let j=0;j<a.length;j++)a[j]+=k*b[j]
}
function fit(samples){
  const w=new Float64Array(1024),mean=w.slice(),r=w.slice()
  const bias=samples.reduce((s,t)=>s+t.y,0)/samples.length
  for(const {x} of samples)plus(mean,x,1/samples.length)
  const centered=samples.map(({x,y})=>{
    const z=x.map((v,i)=>v-mean[i])
    plus(r,z,y-bias)
    return z
  })
  const p=r.slice()
  for(let step=0;step<80;step++){
    const rr=dot(r,r)
    if(rr<1e-14)break
    const ap=p.map(v=>v*.08)
    for(const z of centered)plus(ap,z,dot(p,z))
    const alpha=rr/dot(p,ap)
    plus(w,p,alpha)
    plus(r,ap,-alpha)
    const beta=dot(r,r)/rr
    for(let i=0;i<p.length;i++)p[i]=r[i]+beta*p[i]
  }
  return {weights:Array.from(w),bias:bias-dot(w,mean)}
}
const model=fit(rows)
console.log(rows.length,rows.filter(s=>s.y>0).length)
write('role.json',JSON.stringify(model)+'\n')
