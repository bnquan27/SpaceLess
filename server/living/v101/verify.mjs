import test from 'node:test'
import assert from 'node:assert/strict'
import {advance} from '../draft.mjs'
import {modify,revise} from './policy.mjs'
import {attach} from './features.mjs'
import {contextual} from './predict.mjs'
import {cache,wasm} from './cache.mjs'
import {readFileSync as read} from 'node:fs'
const make=()=>({id:'d',revision:'v',owner:'u',scenario:'order',items:['matcha','cacao','matcha'].map((name,i)=>({name,id:String(i),owner:i===2?'v':'u',size:'M',qty:1}))})
const result={contextual:true,scenario:'order',action:'update',field:'size',selection:'single',confidence:.99,certainty:.99}
test('state only uses relative identifiers and own lines',()=>{
  const row=attach({messages:[{speaker:'u'}]},make())
  const d=row.state.objects[0]
  assert.equal(d.items[2].owner,null)
  assert.equal(d.items[1].owner,'u')
  assert.deepEqual(attach(row,null).state.objects,[])
})
test('two own lines with no target require a private choice',()=>{
  const d=make()
  assert.deepEqual(modify(d,'u',result,'Đổi sang XL').choices,['0','1'])
  assert.equal(d.revision,'v')
})
test('atomic edit cannot partly change quantities or edit a peer',()=>{
  const d=make()
  d.items[1].qty=50
  assert.equal(revise(d,'u',['0','1'],{delta:1}),false)
  assert.equal(revise(d,'u',['0','2'],{size:'L'}),false)
  assert.equal(d.items[0].qty,1)
  assert.equal(d.revision,'v')
  modify(d,'u',{...result,selection:'pair'},'Hai ly đầu đổi sang L')
  assert.deepEqual(d.items.map(t=>t.size),['L','L','M'])
})
test('deletion requires confirmation for all, only own items',()=>{
  const d=make()
  const q=modify(d,'u',{...result,selection:'all',field:'remove'},'Bỏ hết phần của mình')
  assert.equal(d.items.length,3)
  assert.ok(revise(d,'u',q.batch,q.change))
  assert.deepEqual(d.items.map(t=>t.id),['2'])
})
test('low confidence, locked, ignored and conflicting decisions never mutate',()=>{
  for(const override of [{confidence:.67},{action:'ignore'},{action:'conflict'}]){
    const draft=make()
    advance({draft},'u',true,'Đổi matcha sang L',{...result,...override})
    assert.equal(draft.revision,'v')
  }
  const d=make()
  d.locked=true
  assert.equal(revise(d,'u',['0'],{size:'L'}),false)
})
test('real WASM receives the active state',()=>{
  const p=contextual(wasm,new WebAssembly.Module(read('../target/heads101.wasm')))
  const m={messages:[{speaker:'u',text:'Đổi sang size L nhé'}]}
  const v=cache('dev')
  const a=p(p.attach(m,make()),v)
  const b=p(p.attach(m,null),v)
  assert.equal(a.scenario,'order')
  assert.notEqual(a.confidence,b.confidence)
})
import {handle} from '../service.mjs'
import {lines} from './cache.mjs'

for(const id of [245,186]){
  test('private resolution, stale revision and consent with three accounts '+id,async()=>{
    const {turns}=lines('holdout.jsonl')[id-1]
    const ai=contextual(wasm,new WebAssembly.Module(read('../target/heads101.wasm')))
    const vectors=new Map([...cache('hold1'),...cache('hold2'),...cache('dev')])
    const members=['1','2','3'],now=Date.now()
    const draft={scenario:'order',title:'Đơn chung',owner:'1',id:'d',revision:'v',startedAt:now-120000,locked:false,
      items:['Trà vải','Cacao','Matcha'].map((name,i)=>({name,id:String(i+1),qty:2,size:'M',owner:i===2?'2':'1'}))}
    const room={policy:2,members,votes:members,since:now-600000,after:'0',epoch:'session',draft}
    const items=turns.map((content,i)=>({content,sender_id:['2','3','1'][i],message_id:String(i+1),room_sequence:String(i+1),time_created:new Date(now-3000+i*1000).toISOString()}))
    const kv=new Map()
    kv.put=(key,v)=>kv.set(key,structuredClone(v))
    kv.put('room:3',room)
    let calls=0
    const send=async(user,op,value)=>{
      const snapshot={profile:{user_id:user},rooms:[{room_id:'3',channel_id:'2',type:'TEXT',is_private:false,is_read_only:false}],
        channels:[{channel_id:'2',role:user==='1'?'CREATOR':'MEMBER',members:members.map(user_id=>({user_id}))}]}
      const env={API:{fetch:async url=>Response.json(url.endsWith('bootstrap')?snapshot:{items})},AI:{run:async(name,body)=>{
        calls++
        return {data:body.text.map(t=>vectors.get(t))}
      }}}
      const body=JSON.stringify(value)
      const headers={authorization:'Bearer test','content-type':'application/json','content-length':String(body?.length||0)}
      return handle(new Request('https://local/rooms/3/'+op,{method:'POST',body,headers}),env,kv,ai)
    }
    const q=(await (await send('1','predict/3')).json()).question
    assert.deepEqual(q.choices,id===245?['1','2']:['all'])
    const value={choice:q.choices.at(-1),request:q.id,revision:q.revision}
    for(const user of ['2','3']){
      assert.equal((await (await send(user,'status')).json()).question,undefined)
      assert.equal((await send(user,'resolve',value)).status,409)
    }
    assert.equal((await send('1','resolve',{...value,choice:'3'})).status,409)
    const response=await send('1','resolve',value)
    assert.equal(response.status,200)
    const next=(await response.json()).draft
    assert.deepEqual(next.items.at(-1),draft.items.at(-1))
    assert.deepEqual(next.items.map(t=>t.size),id===245?['M','S','M']:['M'])
    assert.equal((await send('1','resolve',value)).status,409)
    await send('2','withdraw')
    assert.equal((await (await send('1','predict/3')).json()).draft,null)
    assert.equal(calls,1)
  })
}
