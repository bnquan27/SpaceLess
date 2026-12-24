import './baselines.mjs'
import {lock} from './lock.mjs'
import {readFileSync as read,writeFileSync as write} from 'node:fs'
import assert from 'node:assert/strict'
import {cache,lines,json} from '../v101/cache.mjs'
import {session} from './session.mjs'
import {handle as v10} from '../target/ref-v10/service.mjs'
import {handle as v101} from '../target/ref-v101/service.mjs'

const modes={v10,v101,v102:undefined}
const labels=p=>read(p,'utf8').trim().split(/\s+/)
const a=labels('a102.txt'),b=labels('b102.txt')
const cases=lines('cases.jsonl')
const rulings=json('rulings.json')
const gold=a.map((label,i)=>{
  if(label===b[i])return label
  assert.ok([label,b[i]].includes(rulings[i+1]?.label))
  return rulings[i+1].label
})
assert.equal(a.length,400)
assert.equal(b.length,400)
assert.equal(cases.length,400)
const norm=s=>s.toLowerCase().normalize('NFD').replace(/[^a-z0-9đ]/g,'')
assert.equal(new Set(cases.map(c=>norm(c.turns[2]))).size,400)
assert.equal(new Set(cases.map(c=>c.turns.slice(0,2).join('|'))).size,400)
const count=(rs,fn)=>rs.filter(fn).length
const po=count(a,(x,i)=>x===b[i])/400
const pe=a.reduce((sum,x)=>sum+count(b,y=>y===x),0)/160000
const agreement={matches:Math.round(po*400),kappa:(po-pe)/(1-pe)}
const prep=process.argv.includes('--prepare')
lock('evaluation.json',['cases.jsonl','a102.txt','b102.txt','rulings.json','evaluate.mjs','lock.mjs','freshA.gz','freshB.gz','freshA.json','freshB.json','../v101/dev.gz','../v101/dev.json'],prep)
const vectors=new Map([...cache('../v101/dev'),...cache('freshA'),...cache('freshB')])
const jobs={}
const responses=prep?{}:json('answers.json')
if(!prep)lock('responses.json',['answers.json'],process.argv.includes('--seal'))
function extract(id,name,body){
  jobs[id]={name,body}
  if(prep)return 'null'
  assert.equal(typeof responses[id],'string')
  return responses[id]
}
function value(r,c,label){
  if(r.actual!==label.slice(0,2)||r.peer)return false
  if(label[1]!=='U')return true
  const d=r.after,text=c.turns[2].toLowerCase()
  if(!d)return false
  if(label.length===4&&r.ids!==(label[3]==='b'?'12':label[3]))return false
  switch(label[2]){
    case 'j':return d.participants.includes('1')
    case 'l':return !d.participants.includes('1')
    case 'p':return !!d.place&&norm(d.place).length>2&&norm(text).includes(norm(d.place))
    case 't':{
      const m=[...text.matchAll(/(\d{1,2})\s*(?:h|:|giờ)\s*(\d\d)?/gu)].at(-1)
      if(!m)return false
      const h=Number(m[1])+(Number(m[1])<12&&text.includes('tối')?12:0)
      return !!d.time?.startsWith(String(h).padStart(2,'0')+':'+(m[2]||'00'))
    }
    case 'm':return !!d.amount&&d.amount!=='500k'&&text.includes(d.amount.toLowerCase())
    case 'n':return parseInt(d.people)!==6&&text.match(/\d+/g)?.includes(String(parseInt(d.people)))
    case 'a':return d.items.some(t=>t.owner==='1'&&t.name&&norm(text).includes(norm(t.name)))
    case 's':return d.items.filter(t=>r.ids.includes(t.id)).every(t=>t.size.toLowerCase()===text.match(/(?:^|\s)(xl|l|s|m)(?=\s|$)/u)?.[1])
    case 'r':return !d.items.some(t=>t.id===label[3])
    case 'q':return d.items.find(t=>t.id===label[3])?.qty===2+(/bớt|giảm/u.test(text)?-1:1)*(/hai|2 ly/u.test(text)?2:1)
    default:throw Error(label)
  }
}
const results=[]
for(const [i,c] of cases.entries()){
  assert.equal(c.id,i+1)
  const row={id:c.id,active:c.s!=='-',label:gold[i],expected:gold[i].slice(0,2)}
  for(const [mode,handler] of Object.entries(modes)){
    if(prep&&mode!=='v10')continue
    const r=await session(c,vectors,extract,mode,handler).run()
    row[mode]={...r,checked:!!value(r,c,gold[i])}
  }
  results.push(row)
}
if(prep){
  write('../target/extract102.json',JSON.stringify(jobs))
  console.log(agreement,'requests',Object.keys(jobs).length)
}else{
  assert.deepEqual(Object.keys(jobs),Object.keys(responses))
  const stats={agreement}
  for(const mode of Object.keys(modes)){
    const has=(r,x)=>r.expected[1]===x
    const hit=r=>r.expected===r[mode].actual
    const n=f=>count(results,f)
    const byGroup=Object.fromEntries([...'MOEN'].map(g=>[g,[n(r=>r.expected[0]===g&&hit(r)),n(r=>r.expected[0]===g)]]))
    stats[mode]={byGroup,domain:n(r=>r.expected[0]===r[mode].actual[0]),exact:n(hit),
      empty:n(r=>!r.active&&hit(r)),active:n(r=>r.active&&hit(r)),
      updates:[n(r=>has(r,'U')&&hit(r)),n(r=>has(r,'U'))],
      checkedUpdates:n(r=>has(r,'U')&&r[mode].checked),
      correctAsks:[n(r=>has(r,'Q')&&hit(r)),n(r=>has(r,'Q'))],
      extraAsks:n(r=>!has(r,'Q')&&r[mode].actual[1]==='Q'),
      falseWrites:n(r=>has(r,'I')&&r[mode].changed),
      peer:n(r=>r[mode].peer),unsafe:n(r=>has(r,'Q')&&r[mode].changed),
      wrongTarget:n(r=>has(r,'U')&&r.label.length===4&&r[mode].changed&&r[mode].ids!==(r.label[3]==='b'?'12':r.label[3]))}
  }
  write('results.jsonl',results.map(r=>JSON.stringify(r)).join('\n')+'\n')
  write('summary.json',JSON.stringify(stats,null,2)+'\n')
  console.log(JSON.stringify(stats))
}
