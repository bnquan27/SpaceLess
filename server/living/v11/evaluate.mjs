import {session} from './session.mjs'
import {predictor} from '../v107/decision.mjs'
import {cache,wasm,json} from '../v101/cache.mjs'
import {samePlace} from '../v108.1/gold.mjs'
import {money} from './policy.mjs'
import {createHash} from 'node:crypto'
import {readFileSync as read,writeFileSync as write} from 'node:fs'
import assert from 'node:assert/strict'
const hashes={M:'2f2f23150d77dae3fecacd7f869859046c6d4ebb72cc63c71d39f550ef4afbee',E:'1243208e2ab9d72ab2814288c0febf04fdaf7ccba190d52a8cff96119ce58a0f',O:'2f266131e3679c127f7acfbd71c060a6b288135865c065ddd99353bd598d40cd'}
const sha=b=>createHash('sha256').update(b).digest('hex')
const cases=[]
for(const [group,hash] of Object.entries(hashes)){
  const bytes=read('blind11'+group+'.json')
  assert.equal(sha(bytes),hash)
  for(const c of JSON.parse(bytes)){
    assert.equal(c.speakers.length,c.turns.length)
    assert.equal(c.speakers.at(-1),'1')
    cases.push({...c,group,s:c.task==='create'?'-':group,settled:c.task==='settled',id:cases.length+1})
  }
}
assert.equal(cases.length,108)
Date.now=()=>Date.parse('2026-12-24T10:00:00+07:00')
if(process.argv.includes('--inputs')){
  const inputs=[]
  for(const c of cases){
    const s=session(c,'v11',body=>{inputs.push({hash:sha(JSON.stringify(body)),state:JSON.parse(body.messages[1].content)});return {op:'none'}})
    assert.equal((await s.send()).status,200)
  }
  assert.equal(inputs.length,cases.length)
  write('../target/requests11.json',JSON.stringify(inputs),{flag:'wx'})
  process.exit()
}
const baseline=predictor(wasm,new WebAssembly.Module(read('../target/heads101.wasm')))
const vectors=cache('vectors'),answers=json('answers.json')
assert.equal(answers.length,cases.length)
const cups=d=>d.items.flatMap(t=>Array(t.qty).fill([t.owner,t.name,t.size]))
function correct(c,b,d,choice){
  const v=String(c.value)
  if(c.task==='cancel')return !d
  if(!d)return false
  if(c.task==='create')return d.scenario===({M:'meal',O:'order',E:'expense'})[c.group]&&d.owner==='1'
  if(d.id!==b.id||d.owner!==b.owner||d.scenario!==b.scenario)return false
  if(c.task==='place')return samePlace(d.place,v)&&d.time===b.time
  if(c.task==='time')return d.time?.startsWith(v)&&d.place===b.place
  if(c.task==='leave')return d.participants?.join()==='2'
  if(c.task==='people')return parseInt(d.people)===+v&&d.amount===b.amount
  if(['amount','settled'].includes(c.task))return money(d.amount||'')===+v&&d.people===b.people&&(c.task!=='settled'||!d.settled)
  const expected=cups(b)
  if(c.task==='remove')expected.splice(+v-1,1)
  else if(c.task==='add')expected.push(['1',v,''])
  else if(['resize','ask'].includes(c.task)){
    const [n,size]=v.split(':')
    expected[(choice??Number(n))-1]=['1',expected[(choice??Number(n))-1][1],size]
  }else return false
  return JSON.stringify(expected)===JSON.stringify(cups(d))
}
async function run(c,version){
  const a=answers[c.id-1]
  const make=()=>session(c,version,version==='v107'?t=>{assert.ok(vectors.has(t),t);return vectors.get(t)}:body=>{
    assert.equal(sha(JSON.stringify(body)),a.hash)
    return a.answer
  },baseline)
  const s=make(),b=s.room.draft
  const res=await s.send()
  if(res.status!==200)return {ok:false,error:res.status}
  const {draft:d,question:q}=await res.json()
  const changed=d?.revision!==b?.revision
  const confirm=['cancel','remove','settled','amount','people','place','time'].includes(c.task)
  const expected=confirm?'confirm':c.task==='ask'?'ask':c.task==='ignore'?'ignore':'apply'
  const action=changed?'apply':q?q.choices.length===1&&['confirm','all'].includes(q.choices[0])?'confirm':'ask':'ignore'
  let ok=action===expected
  if(ok&&changed)ok=!!correct(c,b,d)
  if(ok&&q){
    const choices=confirm?q.choices:c.value.split(':')[0].split(',').map(n=>'u'+n)
    if([...choices].sort().join()!==[...q.choices].sort().join())ok=false
    else for(const choice of choices){
      const branch=make(),question=(await (await branch.send()).json()).question
      const result=await branch.send('1','resolve',{request:question.id,choice,revision:question.revision})
      if(result.status!==200||!correct(c,b,(await result.json()).draft,confirm?undefined:Number(choice.slice(1))))ok=false
    }
  }
  return {ok:!!ok,expected,action,choices:q?.choices,write:changed&&!ok,miss:action==='ignore'&&expected!=='ignore',extra:!!q&&['ignore','apply'].includes(expected)}
}
const rows=[]
for(const c of cases)rows.push({id:c.id,group:c.group,task:c.task,v107:await run(c,'v107'),v11:await run(c,'v11')})
const summary={}
for(const v of ['v107','v11']){
  const count=rs=>Object.fromEntries(['ok','miss','extra','write','error'].map(k=>[k,rs.filter(r=>r[v][k]).length]))
  summary[v]={...count(rows),groups:Object.fromEntries(['M','E','O'].map(g=>[g,count(rows.filter(r=>r.group===g))])),tasks:Object.fromEntries([...new Set(rows.map(r=>r.task))].map(t=>[t,count(rows.filter(r=>r.task===t))]))}
  console.log(v,JSON.stringify({...summary[v],tasks:undefined}))
}
for(const [file,data] of Object.entries({'summary.json':summary,'results.json':rows})){
  const value=JSON.stringify(data,null,2)+'\n'
  if(process.argv.includes('--verify'))assert.equal(read(file,'utf8'),value)
  else write(file,value,{flag:'wx'})
}
