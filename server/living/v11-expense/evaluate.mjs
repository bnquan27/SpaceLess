import assert from 'node:assert/strict'
import {readFileSync as read,writeFileSync as write} from 'node:fs'
import {createHash} from 'node:crypto'
import {input} from './expense.mjs'
import {session} from './session.mjs'
const bytes=read('blindExpenseSlice.json')
assert.equal(createHash('sha256').update(bytes).digest('hex'),'f6131134a727eae5477dba03138951950108f82cd9ed9a2d146a8bc8062b7e3f')
const cases=JSON.parse(bytes)
assert.equal(cases.length,48)
const chats=cases.map(c=>({s:'E',turns:[...c.history,c.latest],speakers:[...c.history.map(()=>'2'),'1']}))
const states=chats.map(c=>input({amount:'500k',people:'6 người'},c.turns.map((text,i)=>({speaker:c.speakers[i],text}))))
if(process.argv.includes('--inputs')){
  write('../target/expenseStates.json',JSON.stringify(states),{flag:'wx'})
  process.exit()
}
const raw=JSON.parse(read('answers.json'))
assert.equal(raw.length,48)
const rows=[]
for(const [i,c] of cases.entries()){
  const a=raw[i].answer
  let r
  try{r=typeof a==='string'?JSON.parse(a):a}catch{}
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
  }else ok=res.ok&&c.op==='none'&&operation
  rows.push({id:i+1,expected:c.op,prediction:r?.op,operation,exact,asked:!!q,observed,ok,error:!res.ok})
}
const count=rs=>({n:rs.length,...Object.fromEntries(['operation','exact','ok','error'].map(k=>[k,rs.filter(x=>x[k]).length])),badConfirm:rs.filter(x=>x.asked&&!x.ok).length,miss:rs.filter(x=>!x.asked&&x.expected!=='none').length})
const summary={overall:count(rows),groups:Object.fromEntries([...new Set(cases.map(c=>c.op))].map(k=>[k,count(rows.filter(x=>x.expected===k))])),usage:raw.reduce((s,r)=>{for(const k of ['prompt_tokens','completion_tokens','neurons'])s[k]=(s[k]||0)+(r.usage?.[k]??0);return s},{})}
console.log(JSON.stringify(summary))
for(const [file,data] of Object.entries({'results.json':rows,'summary.json':summary})){
  const out=JSON.stringify(data,null,2)+'\n'
  if(process.argv.includes('--verify'))assert.equal(read(file,'utf8'),out)
  else write(file,out,{flag:'wx'})
}
