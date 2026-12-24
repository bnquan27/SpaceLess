import assert from 'node:assert/strict'
import {readFileSync as read,writeFileSync as write} from 'node:fs'
import {createHash} from 'node:crypto'
import {classifier} from './model.mjs'
import {handle} from './service.mjs'

const rows=read('blind.jsonl','utf8').trim().split('\n').map(JSON.parse)
const labels=key=>read('labels-'+key+'.txt','utf8').trim().split(/\s+/)
const gold=labels('a')
assert.deepEqual(gold,labels('b'))
assert.equal(gold.length,400)
assert.equal(rows.length,400)
const codes={meal:'M',expense:'E',order:'O'}
const model=classifier(new WebAssembly.Module(read('target/encoder.wasm')),JSON.parse(read('target/patterns.json')))
const open='Mở đơn trà sữa cho cả nhóm'
const matcha='Matcha Latte size M'
const meal='Hẹn ăn lẩu ngày mai nhé'
const bill='Chia 500k cho 5 người'
const tea='Cho mình 2 ly trà đào size M'
const prepare=process.argv.includes('--prepare')
const ai={run:async (model,body)=>{
  const {CLOUDFLARE_ACCOUNT_ID:id,CLOUDFLARE_API_TOKEN:token}=process.env
  assert.ok(token&&/^[a-f0-9]{32}$/.test(id))
  const response=await fetch('https://api.cloudflare.com/client/v4/accounts/'+id+'/ai/run/'+model,{
    method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body),redirect:'error'
  })
  assert.equal(response.status,200)
  const {result}=await response.json()
  return {data:result.data,response:result.response??result.choices?.[0]?.message?.content}
}}
if(prepare){
  assert.equal(createHash('sha256').update(read('blind.jsonl','utf8').replaceAll('\r\n','\n')).digest('hex'),'3e4585cdef747cc305ce98cf61d06f7192cbf7e3912a685878491fc26dae19eb')
  const texts=[...rows.map(r=>r.text),open,matcha,meal,bill,tea]
  const vectors=[]
  for(let i=0;i<texts.length;i+=20){
    const {data}=await ai.run('@cf/baai/bge-m3',{text:texts.slice(i,i+20)})
    assert.ok(data.length===texts.slice(i,i+20).length&&data.every(x=>x.length===1024))
    vectors.push(...data)
  }
  write('target/blind.bin',new Float32Array(vectors.slice(0,400).flat()))
  write('target/scenarios.json',JSON.stringify(Object.fromEntries(texts.slice(400).map((t,i)=>[t,vectors[i+400]]))))
}
const bytes=read('target/blind.bin')
assert.equal(bytes.length,4096*rows.length)
const vector=i=>new Float32Array(bytes.buffer,bytes.byteOffset+i*4096,1024)
const extra=JSON.parse(read('target/scenarios.json'))
const spans=prepare?{}:JSON.parse(read('target/extractions.json'))
const now=Date.parse('2026-12-24T10:00:00+07:00')
Date.now=()=>now

async function replay({context='',text},index){
  const members=['1','2','3']
  const snapshot={profile:{user_id:'1'},rooms:[{room_id:'3',channel_id:'2',type:'TEXT',is_private:false,is_read_only:false}],channels:[{channel_id:'2',role:'CREATOR',members:members.map(user_id=>({user_id}))}]}
  const items=[]
  const kv=new Map([['room:3',{policy:2,members,votes:members,since:now-60000,after:'0',epoch:'1'}]])
  kv.put=(k,v)=>kv.set(k,structuredClone(v))
  let raw,extract=false
  const env={API:{fetch:async u=>Response.json(u.endsWith('bootstrap')?snapshot:{items})},AI:{run:async(name,body)=>{
    if(!body.text){
      extract=true
      if(prepare)spans[index+1]=(await ai.run(name,body)).response
      assert.equal(typeof spans[index+1],'string')
      return {response:spans[index+1]}
    }
    return {data:body.text.map(t=>t===text?vector(index):Float32Array.from(extra[t]))}
  }}}
  const send=async content=>{
    const seq=String(items.length+1)
    items.push({content,message_id:seq,room_sequence:seq,sender_id:'1',time_created:new Date(now-30000+items.length*1000).toISOString()})
    raw=null
    const r=await handle(new Request('https://local/rooms/3/predict/'+seq,{method:'POST',headers:{authorization:'Bearer test'}}),env,kv,(row,map)=>raw=model(row,map))
    assert.equal(r.status,200)
    return r.json()
  }
  const history=context.startsWith('Đơn đang')?[open,matcha,tea]:context.startsWith('Đơn gom')?[open]:context.startsWith('Hẹn')?[meal]:context.startsWith('Bạn')?[bill]:[]
  for(const turn of history)await send(turn)
  const before=structuredClone(kv.get('room:3').draft)
  if(context)assert.ok(before,context)
  if(history.length===3)assert.equal(before.items.length,2)
  extract=false
  const {draft,question,suggestion}=await send(text)
  const changed=before?.revision!==draft?.revision
  if(question&&gold[index]==='OQ'){
    assert.deepEqual(draft,before)
    const choice=question.choices[0]
    const body=JSON.stringify({request:question.id,choice,revision:question.revision})
    const request=new Request('https://local/rooms/3/resolve',{method:'POST',body,headers:{authorization:'Bearer test','content-type':'application/json','content-length':String(body.length)}})
    const res=await handle(request,env,kv)
    assert.equal(res.status,200)
    const edited=(await res.json()).draft
    assert.notEqual(edited.revision,before.revision)
    assert.deepEqual(edited.items.filter(t=>t.id!==choice),before.items.filter(t=>t.id!==choice))
    assert.notDeepEqual(edited.items.find(t=>t.id===choice),before.items.find(t=>t.id===choice))
  }
  const actual=question?(codes[draft.scenario]+'Q'):changed?codes[(draft||before).scenario]+(before?'U':'C'):!draft&&suggestion?.action==='clarify'?codes[suggestion.scenario]+'Q':'NI'
  return {id:index+1,expected:gold[index],model:raw?.scenario,action:raw?.action,actual,changed,extract}
}

const results=[]
for(const [i,row] of rows.entries()){
  assert.equal(row.id,i+1)
  results.push(await replay(row,i))
}
if(prepare)write('target/extractions.json',JSON.stringify(spans))
const scores={}
for(const label of 'MOEN'){
  const cases=results.filter(r=>r.expected[0]===label)
  assert.equal(cases.length,100)
  scores[label]=cases.filter(r=>r.actual===r.expected).length
}
const unwanted=results.filter(r=>r.expected==='NI'&&r.changed).length
const hash=file=>createHash('sha256').update(read(file)).digest('hex')
const summary={scores,unwanted,extract:results.filter(r=>r.extract).length,hashes:Object.fromEntries(['blind.jsonl','labels-a.txt','labels-b.txt','target/blind.bin','target/scenarios.json','target/extractions.json','target/encoder.wasm','service.mjs','draft.mjs'].map(file=>[file,hash(file)]))}
write('target/acceptance.json',JSON.stringify({summary,results},null,2))
console.log(scores,{unwanted,extract:summary.extract})
if(unwanted>1||Object.values(scores).some(score=>score<90))process.exitCode=1
