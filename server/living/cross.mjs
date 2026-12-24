import {readFileSync as read,writeFileSync as write} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {classifier} from './model.mjs'
import {handle} from './service.mjs'

const digest=data=>createHash('sha256').update(data).digest('hex')
const input=read('cross.jsonl','utf8')
const rows=input.trim().split('\n').map(JSON.parse)
const labels=['meal','order','expense','none']
assert.equal(new Set(rows.map(r=>r.messages.at(-1).text)).size,600)
for(const label of labels)assert.equal(rows.filter(r=>r.expected===label).length,150)
const data=read('target/routing-vectors.bin')
const texts=[...new Set(rows.flatMap(r=>r.messages.map(m=>m.text)))]
assert.equal(data.length,texts.length*4096)
const cache=new Map(texts.map((t,i)=>[t,new Float32Array(data.buffer,data.byteOffset+4096*i,1024)]))
const predict=classifier(new WebAssembly.Module(read('target/encoder.wasm')),JSON.parse(read('target/patterns.json')))
Date.now=()=>Date.parse('2026-12-18T09:00:00+07:00')
const members=['1','2','3']
const env={AI:{run:async(name,{text})=>{
  assert.equal(name,'@cf/baai/bge-m3')
  return {data:text.map(t=>cache.get(t))}
}}}
async function run(handler,{messages}){
  const items=messages.map(({speaker,text},i)=>({sender_id:speaker,content:text,message_id:String(i+1),room_sequence:String(i+1),time_created:new Date(Date.now()-10000+i*1000).toISOString()}))
  const last=items.at(-1)
  const snapshot={profile:{user_id:last.sender_id},rooms:[{room_id:'3',channel_id:'2',type:'TEXT',is_private:false,is_read_only:false}],channels:[{channel_id:'2',role:'MEMBER',members:members.map(user_id=>({user_id}))}]}
  env.API={fetch:async url=>Response.json(url.endsWith('bootstrap')?snapshot:{items})}
  const kv=new Map([['room:3',{policy:2,members,votes:members,since:Date.now()-20000,after:'0',epoch:'1'}]])
  kv.put=(k,v)=>kv.set(k,structuredClone(v))
  const req=new Request('https://test/rooms/3/predict/'+last.message_id,{method:'POST',headers:{authorization:'Bearer test'}})
  let raw
  const res=await handler(req,env,kv,(row,vectors)=>raw=predict(row,vectors))
  assert.equal(res.status,200)
  const state=await res.json()
  assert.ok(state.active&&!state.limited&&raw)
  assert.deepEqual(state.draft??null,kv.get('room:3').draft??null)
  const draft=state.draft
  return {model:raw.scenario,action:raw.action,card:draft?.scenario||'none',amount:draft?.amount}
}
const baseline=process.argv[2]? (await import(process.argv[2])).handle:null
const results=[]
for(const row of rows){
  const old=baseline?await run(baseline,row):null
  const {model,action,card,amount}=await run(handle,row)
  if(old)assert.deepEqual([old.model,old.action],[model,action])
  results.push({id:row.id,expected:row.expected,model,action,before:old?.card,after:card,amount})
}
const stats=key=>{
  const matrix=labels.map(actual=>labels.map(pred=>results.filter(r=>r.expected===actual&&r[key]===pred).length))
  return {matrix,correct:results.filter(r=>r.expected===r[key]).length,
    spoiled:results.filter(r=>r.model===r.expected&&r[key]!==r.expected).length,
    rescued:results.filter(r=>r.model!==r.expected&&r[key]===r.expected).length}
}
const summary={labels,input:digest(input),vectors:digest(data),model:stats('model'),before:baseline?stats('before'):undefined,after:stats('after')}
console.log(JSON.stringify(summary))
write('target/cross-new.json',JSON.stringify({summary,results},null,2))
