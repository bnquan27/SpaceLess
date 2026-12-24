import fs from 'node:fs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {session} from './session.mjs'
import {models,decode} from './decide.mjs'
import {samePlace} from '../v108.1/gold.mjs'
const digest=b=>createHash('sha256').update(b).digest('hex')
const versions=['v1081','v109']
const hashes=['c4925a2b8f2903d1bed618fd6653e9a638c91ee622c6e29abd24ba1d2a566f0d','423b4e1251b7518b150e7f6de75cb2c1a90529af3e396c959af269766cff0622','09ec28900f705a7254669e8ba1946887d4ac2e89bc6a4f2165bd44a114017625']
const cases=[]
for(const [j,s] of ['M','E','O'].entries()){
  const data=fs.readFileSync('blind109'+'abc'[j]+'.json')
  assert.equal(digest(data),hashes[j])
  const rows=JSON.parse(data)
  assert.equal(rows.length,36)
  for(const c of rows){
    assert.equal(c.turns.length,c.speakers.length)
    assert.ok(c.turns.length>=10&&c.turns.length<=14)
    assert.equal(c.speakers.at(-1),'1')
    cases.push({...c,s,id:cases.length+1})
  }
}
Date.now=()=>Date.parse('2026-12-24T10:00:00+07:00')
function correct(c,d,old){
  if(d.id!==old.id||d.owner!==old.owner||d.scenario!==old.scenario)return false
  if(c.task==='place')return samePlace(d.place,c.value)&&d.time===old.time
  if(c.task==='time')return d.time?.startsWith(c.value)&&d.place===old.place
  if(c.task==='people')return parseInt(d.people)===Number(c.value)&&d.amount===old.amount
  if(c.task==='amount'){
    const money=s=>Number(s?.toLowerCase().replace(/\s/g,'').replace(/(\d)[.,](?=\d{3})/g,'$1').replace(/(k|nghìn|ngàn)$/u,'000').replace(/(vnd|đ|đồng|₫)$/u,''))
    return money(d.amount)===money(c.value)&&old.people===d.people
  }
  if(c.task!=='resize')return false
  const [n,size]=c.value.split(':')
  const units=x=>x.items.flatMap(t=>Array(t.qty).fill([t.owner,t.name,t.size]))
  const expected=units(old).map((t,i)=>i===Number(n)-1?[t[0],t[1],size]:t)
  return JSON.stringify(units(d))===JSON.stringify(expected)
}
const inputs=process.argv.includes('--inputs')
const raw=inputs?null:JSON.parse(fs.readFileSync('answers.json'))
const records=[],queries=[]
for(const [i,c] of cases.entries()){
  const record={id:c.id,task:c.task,s:c.s}
  const query={id:c.id}
  for(const version of versions){
    let invoked=false
    const {room,send}=session(c,version,body=>{
      invoked=true
      const hash=digest(JSON.stringify(body))
      if(inputs){
        query.state=body.state
        query[version]={hash,questions:body.questions}
        return {}
      }
      const row=raw[i][version]
      assert.equal(row.hash,hash)
      const answers={}
      for(const [key,[choice,p]] of Object.entries(row.values)){
        answers[key]=key==='direct_request'?{type:'noul',noul:p}:{type:'choice',choice,probabilities:{[choice]:p}}
      }
      decode(body.questions,answers)
      return answers
    })
    const res=await send()
    assert.ok(invoked)
    if(inputs)continue
    assert.equal(res.status,200)
    const {draft,question}=await res.json()
    const changed=draft?.revision!==room.draft.revision
    const ok=changed?!!draft&&!!correct(c,draft,room.draft):question?c.task==='ask'&&question.choices.length>=2:c.task==='ignore'
    record[version]={ok,write:changed&&!ok,extra:!!question&&c.task!=='ask',miss:!changed&&!question&&c.task!=='ignore',
      action:changed?'write':question?'ask':'ignore',observed:question?.choices??(changed?draft?.[c.task]??draft?.items?.map(t=>[t.name,t.qty,t.size]):undefined)}
  }
  records.push(record)
  queries.push(query)
}
if(inputs){
  const schema=Object.fromEntries(['M','E','O'].map((s,j)=>[s,versions.map(v=>queries[j*36][v].questions)]))
  const data=queries.map((q,i)=>({s:cases[i].s,state:q.state,hashes:versions.map((v,k)=>{
    assert.deepEqual(q[v].questions,schema[cases[i].s][k])
    return q[v].hash
  })}))
  fs.writeFileSync('../target/requests109.json',JSON.stringify({schema,data,model:models.clef2}),{flag:'wx'})
  console.log(data.length)
}else{
  const summary={distinct:new Set(cases.map(c=>c.turns.at(-1).toLowerCase().replace(/[^\p{L}\d]+/gu,' ').trim())).size}
  for(const v of versions){
    const count=rows=>Object.fromEntries(['ok','write','miss','extra'].map(key=>[key,rows.filter(r=>r[v][key]).length]))
    summary[v]={...count(records),byTask:Object.fromEntries([...new Set(cases.map(c=>c.task))].map(task=>[task,count(records.filter(r=>r.task===task))]))}
  }
  for(const [p,data] of Object.entries({'results.json':records,'summary.json':summary})){
    const content=JSON.stringify(data,null,2)+'\n'
    if(process.argv.includes('--verify'))assert.equal(fs.readFileSync(p,'utf8'),content)
    else fs.writeFileSync(p,content,{flag:'wx'})
  }
  console.log(JSON.stringify(summary))
}
