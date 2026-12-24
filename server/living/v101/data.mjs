import {readFileSync as read,writeFileSync as write} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {attach,features,fields,targets,scenarios} from './features.mjs'
import {cache,base,lexical,lines} from './cache.mjs'
import assert from 'node:assert/strict'

const vectors=cache('dev')
const audit=lines('../audit400/cases.jsonl'),labels=read('../audit400/a.txt','utf8').trim().split(/\s+/)
const bytes=gunzipSync(read('../audit400/vectors.gz'))
const history=[...vectors.keys()].slice(-16)
;[...new Set(audit.flatMap(c=>c.turns))].forEach((t,i)=>vectors.set(t,new Float32Array(bytes.buffer,bytes.byteOffset+i*4096,1024)))
let seed=2731
const random=n=>Math.floor((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296*n)
const pick=xs=>xs[random(xs.length)]
const foods=['matcha','trà đào','cà phê','cacao']
const families=read('families.txt','utf8').trim().split('\n').map(s=>{
  const [code,field,...rest]=s.split(' ')
  const variants=rest.join(' ').split('|')
  assert.equal(variants.length,7)
  const [a,b,c]=variants
  const noise=[a.toLowerCase().replaceAll('đ','d').normalize('NFD').replace(/\p{M}/gu,''),b.replace(/(\p{L})(\p{L})/u,'$1$1$2'),c.replace(/mình|tớ|tui/iu,'mk')].filter(t=>!variants.includes(t))
  return {code,field,variants,noise}
})
const seen=new Set(),roots=new Map(),rows=[],samples=[]
function add(split,bucket,turns,draft,code,field,target,root){
  if(roots.has(root))assert.equal(roots.get(root),split)
  roots.set(root,split)
  const messages=turns.map((text,i)=>({text,speaker:i===turns.length-1?'1':String(2+i)}))
  const row=attach({messages},draft)
  const key=JSON.stringify(row)
  if(seen.has(key))return false
  seen.add(key)
  const x=features(row,vectors,base,lexical)
  assert(x.every(Number.isFinite))
  rows.push(Float32Array.from(x))
  samples.push({split,bucket,root,turns,draft,code,field,target})
  return true
}
function build(split,bucket,total){
  let n=0
  for(let attempt=0;n<total;attempt++){
    if(attempt>total*100)throw Error('pool exhausted '+bucket)
    const f=pick(families.filter(f=>bucket==='negative'?f.code==='NI':bucket==='state'?f.code[1]!=='C'&&f.code[1]!=='Q':true))
    const {code,field,variants,noise}=f
    const index=split==='val'?5:split==='hard'?6:bucket==='semantic'?3+random(2):random(3)
    const text=bucket==='noise'?pick(noise):variants[index]
    const [g,op]=code
    const scenario=scenarios['NMOE'.indexOf(g==='N'?pick(['N','M','O','E']):op==='C'||op==='Q'?'N':g)]
    const locked=bucket==='state'&&random(6)===0
    let count=op==='S'||op==='B'?2+random(2):op==='T'?random(4):1+random(3)
    const names=foods.slice()
    if(op==='N'){
      const name=foods.find(x=>text.toLowerCase().includes(x)||text.startsWith('tra dao')&&x==='trà đào'||text.startsWith('ca phe')&&x==='cà phê')
      if(!name)continue
      names.splice(names.indexOf(name),1)
      names.unshift(name)
    }
    const items=names.slice(0,count).map(name=>({owner:'1',name,size:pick(['S','M','L']),qty:1+random(3)}))
    if(random(2)||!count)items.push({owner:'2',name:pick(foods),qty:1})
    const draft=scenario==='none'?null:{scenario,owner:'1',locked,items:scenario==='order'?items:[],
      ...(scenario==='meal'?{time:'18:00',participants:field==='join'?['2']:['1','2']}:{}),
      ...(scenario==='expense'?{people:'3 người',amount:'300k'}:{})}
    const target=({F:'first',S:'second',L:'last',B:'pair',N:'named',T:'single',A:'all'})[op]||'none'
    const label=g==='N'?'NI':locked?g+'X':op==='A'||op==='T'&&count>1?'OQ':op==='T'&&!count?'NI':target!=='none'?'OU':code
    const source=bucket==='noise'?variants[noise.indexOf(text)]:variants[index]
    if(add(split,bucket,[pick(history),pick(history),text],draft,label,field,target,source))n++
  }
  console.log(split,bucket,n)
}
for(const [bucket,n] of Object.entries({original:7200,semantic:4800,state:9600,noise:4800,negative:3600}))build('train',bucket,n)
for(const [i,c] of audit.entries()){
  const scenario=c.state.startsWith('Hẹn')?'meal':c.state.startsWith('Gom')?'order':'expense'
  const items=scenario==='order'&& !c.state.endsWith('trống')?c.state.split(': ')[1].split(',').map(name=>({owner:'1',name:name.replace(/ [SML]( |$).*| \d+$/,'').trim(),qty:1})):[]
  const draft=c.state?{scenario,items,owner:'1',time:scenario==='meal',participants:c.state.includes('chưa')?[]:['1'],amount:scenario==='expense',people:scenario==='expense'}:null
  for(let j=0;j<3;j++)add('train','regression',c.turns.slice(j),draft,labels[i],null,null,'audit-'+i)
}
const cross=lines('../cross.jsonl')
const exclude=new Set(families.flatMap(f=>f.variants.slice(5)))
const cb=read('../target/routing-vectors.bin')
;[...new Set(cross.flatMap(c=>c.messages.map(m=>m.text)))].forEach((s,i)=>vectors.set(s,new Float32Array(cb.buffer,cb.byteOffset+i*4096,1024)))
for(const c of cross){
  const turns=c.messages.map(m=>m.text)
  if(exclude.has(turns.at(-1)))continue
  const g='NMOE'[scenarios.indexOf(c.expected)]
  for(let j=0;j<3;j++){
    const d=g==='N'&&j?{scenario:pick(scenarios.slice(1)),owner:'1',items:[]}:null
    add('train','legacy',turns.slice(j),d,g==='N'?'NI':g+'C',null,null,'cross-'+c.family)
  }
}
const earlier=lines('../blind.jsonl'),oldLabels=read('../labels-a.txt','utf8').trim().split(/\s+/)
const bb=read('../target/blind.bin')
for(const [i,c] of earlier.entries()){
  if(exclude.has(c.text))continue
  vectors.set(c.text,new Float32Array(bb.buffer,bb.byteOffset+i*4096,1024))
  const scenario=c.context?.startsWith('Hẹn')?'meal':c.context?.startsWith('Bạn')?'expense':'order'
  const items=c.context?.includes('Matcha')?[{owner:'1',name:'Matcha Latte',size:'M',qty:1},{owner:'1',name:'Trà đào',size:'M',qty:2}]:[]
  const d=c.context?{scenario,items,owner:'1',amount:scenario==='expense',people:scenario==='expense'}:null
  for(let j=0;j<3;j++)add('train','legacy',[...history.slice(j,j*2),c.text],d,oldLabels[i],null,null,'early-'+i)
}
build('val','validation',3000)
build('hard','hard',2000)
const names=new Map()
for(const r of samples){
  const k=r.turns.at(-1)
  if(names.has(k))assert.equal(names.get(k),r.split)
  names.set(k,r.split)
  assert(!r.field||fields.includes(r.field))
  assert(!r.target||targets.includes(r.target))
}
write('../target/train101.jsonl',samples.map(r=>JSON.stringify(r)).join('\n'))
write('../target/train101.bin',Buffer.concat(rows.map(x=>Buffer.from(x.buffer))))
console.log(rows.length,rows[0].length)
