import assert from 'node:assert/strict'
import {readFileSync as read,writeFileSync as write} from 'node:fs'
import {createHash} from 'node:crypto'
import {input} from './expense.mjs'
import {session} from './session.mjs'
const hashes=['ff9af86f5904dd841230de99ab56c1ded54c467ceb4872835e9f4b499b30128b','2b13cc6ae7b5ef950c1241d0c98eb17847ba822a46a8ec910abb90fe55b91e4f','4f214444287a0b605c163ab5124b9e2a29f3a56124cd20a059eaf434a0cf30ff']
const cases=hashes.flatMap((h,i)=>{
  const b=read('blindSpeech'+'ABC'[i]+'.json')
  assert.equal(createHash('sha256').update(b).digest('hex'),h)
  return JSON.parse(b)
})
assert.equal(cases.length,234)
assert.equal(cases.filter(c=>c.op==='none').length,150)
const chats=cases.map(c=>({s:'E',turns:[...c.history,c.latest],speakers:[...c.history.map(()=>'2'),'1']}))
const states=chats.map(c=>input({amount:'500k',people:'6 người'},c.turns.map((text,i)=>({speaker:c.speakers[i],text}))))
if(process.argv.includes('--inputs')){
  write('../target/speechStates.json',JSON.stringify(states),{flag:'wx'})
  process.exit()
}
const raw=JSON.parse(read('answers.json'))
assert.equal(raw.length,cases.length)
const rows=[]
for(const [i,c] of cases.entries()){
  const a=raw[i].answer
  let r
  try{r=typeof a==='string'?JSON.parse(a):a}catch{}
  const kind=r?.kind===c.kind
  const direct=r?.kind==='request'
  const operation=r?.op===c.op
  const exact=operation&&(['cancel','none'].includes(c.op)||r.operand===c.operand)
  let equal=false
  const s=session(chats[i],'v11',body=>{
    equal=body.messages[1].content===JSON.stringify(states[i])
    return a
  })
  const res=await s.send()
  assert.ok(equal)
  const {question:q}=await res.json()
  assert.equal(s.kv.get('room:3').draft.revision,'v')
  let ok=false,observed=null
  if(q){
    const reply=await s.send('1','resolve',{choice:'confirm',request:q.id,revision:q.revision})
    const {draft:d}=await reply.json()
    const [field,mode]=c.op.split('_')
    const before=field==='amount'?500000:6
    const after=mode==='set'?c.operand:before+(mode==='add'?1:-1)*c.operand
    observed=d?[d.amount,d.people]:'cancel'
    ok=reply.ok&&(c.op==='cancel'?!d:c.op!=='none'&&!!d&&(field==='amount'?d.amount===after+'đ'&&d.people==='6 người':d.people===after+' người'&&d.amount==='500k'))
  }else ok=res.ok&&!!r&&c.op==='none'
  rows.push({id:i+1,speech:c.kind,classified:r?.kind,kind,direct,expected:c.op,prediction:r?.op,operation,exact,asked:!!q,observed,ok,error:!res.ok})
}
const count=rs=>({n:rs.length,...Object.fromEntries(['kind','direct','operation','exact','ok','error'].map(k=>[k,rs.filter(x=>x[k]).length])),badConfirm:rs.filter(x=>x.asked&&!x.ok).length,miss:rs.filter(x=>!x.asked&&x.expected!=='none').length})
const summary={overall:count(rows),requests:count(rows.filter(x=>x.expected!=='none')),ordinary:count(rows.filter(x=>x.expected==='none')),speech:Object.fromEntries([...new Set(cases.map(c=>c.kind))].map(k=>[k,count(rows.filter(x=>x.speech===k))])),groups:Object.fromEntries([...new Set(cases.map(c=>c.op))].map(k=>[k,count(rows.filter(x=>x.expected===k))])),usage:raw.reduce((s,r)=>{for(const k of ['prompt_tokens','completion_tokens','neurons'])s[k]=(s[k]||0)+(r.usage?.[k]??0);return s},{})}
console.log(JSON.stringify({...summary,groups:undefined,speech:undefined}))
for(const [file,data] of Object.entries({'results.json':rows,'summary.json':summary})){
  const out=JSON.stringify(data,null,2)+'\n'
  if(process.argv.includes('--verify'))assert.equal(read(file,'utf8'),out)
  else write(file,out,{flag:'wx'})
}
