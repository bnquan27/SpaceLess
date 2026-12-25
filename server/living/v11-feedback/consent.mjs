import test from 'node:test'
import assert from 'node:assert/strict'
import {session} from './session.mjs'

function setup(run,beforeMessages){
  const settings={LIVING_PROVIDER:'llama'}
  let calls=0
  const AI={run:async(name,body)=>{
    assert.equal(name,'@cf/meta/llama-3.3-70b-instruct-fp8-fast')
    calls++
    return {response:await run?.(body)}
  }}
  settings.AI=AI
  const s=session({mode:'shadow',turns:['Ship 30k','Thêm phí ship'],speakers:['2','1'],settings,beforeMessages})
  return {...s,settings,calls:()=>calls}
}

test('only Llama can process new messages after everyone renews consent',async()=>{
  const {send,kv,calls,room,items}=setup()
  kv.get('room:3').notice='v3/shadow/previous'
  const state=await (await send('1','status')).json()
  assert.match(state.disclosure,/Cloudflare Workers AI .*Llama 3.3.*16 tin/)
  assert.equal(state.provider,'llama')
  assert.equal(state.count,0)
  assert.equal(state.active,false)
  assert.equal((await send('1','accept')).status,409)
  assert.equal((await send('1','accept',{notice:'v3/shadow/previous'})).status,409)
  for(const user of room.members){
    await send()
    const result=await (await send(user,'accept',{notice:state.notice})).json()
    assert.equal(result.active,user===room.members.at(-1))
  }
  await send()
  assert.equal(calls(),0)
  items.push({...items[1],message_id:'3',room_sequence:'3',time_created:new Date(Date.now()+1).toISOString()})
  await send('1','predict/3')
  assert.equal(calls(),1)
})

test('missing binding and invalid providers prevent inference and clear pending votes',async()=>{
  for(const change of [{LIVING_PROVIDER:'other'},{LIVING_PROVIDER:undefined},{AI:{}}]){
    const {send,settings,kv,calls}=setup(()=>({kind:'request',op:'amount_add',operand:30000,targetSource:'m2'}))
    await send('1','feedback-on')
    await send()
    assert.ok(kv.get('shadow:3').pending)
    Object.assign(settings,change)
    assert.equal((await send()).status,503)
    const state=await (await send('1','status')).json()
    assert.equal(state.notice,null)
    assert.equal(state.active,false)
    assert.equal(kv.get('shadow:3').pending,undefined)
    assert.equal(calls(),1)
  }
})

function gate(){
  let enter,release
  const ready=new Promise(res=>enter=res)
  const waiting=new Promise(res=>release=res)
  return {ready,release,pause:()=>{enter();return waiting}}
}

for(const reenroll of [false,true])test('Llama does not start after feedback opt-out'+(reenroll?' and reenrollment':''),async()=>{
  const blocked=gate()
  let calls=0
  const {send,kv}=setup(async()=>{calls++},blocked.pause)
  const before=structuredClone(kv.get('room:3').draft)
  await send('1','feedback-on')
  const pending=send()
  await blocked.ready
  await send('1','feedback-off')
  if(reenroll)await send('1','feedback-on')
  blocked.release()
  const result=await (await pending).json()
  assert.equal(calls,0)
  assert.equal(result.used,0)
  assert.ok(!result.question)
  assert.deepEqual(kv.get('room:3').draft,before)
})

for(const change of ['feedback-off','reenroll','withdraw'])test('Llama failure does not record feedback after '+change,async()=>{
  const blocked=gate()
  const {send,kv}=setup(async()=>{await blocked.pause();throw Object.assign(Error(),{status:503})})
  await send('1','feedback-on')
  const pending=send()
  await blocked.ready
  await send('1',change==='reenroll'?'feedback-off':change)
  if(change==='reenroll')await send('1','feedback-on')
  blocked.release()
  assert.equal((await pending).status,503)
  const report=await (await send('1','shadow-report')).json()
  assert.equal(report.inferenceErrors??0,0)
  assert.ok(!kv.has('failed:3'))
})

test('infrastructure errors are separated from edits without a suggestion',async()=>{
  const {send}=session({mode:'shadow',turns:['Cộng 15k'],speakers:['1']},()=>{throw Error('provider')})
  const before=await (await send('1','feedback-on')).json()
  assert.equal((await send()).status,503)
  assert.ok((await send('1','expense',{revision:before.draft.revision,amount:515000,people:6})).ok)
  const r=await (await send('1','shadow-report')).json()
  assert.equal(r.inferenceByCode.invalidResponse,1)
  assert.deepEqual([r.inferenceErrors,r.editsAfterError,r.withoutSuggestion],[1,1,0])
})

test('daily Workers AI quota is reported separately and never changes the card',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-25T23:59:55Z')})
  for(const error of [Object.assign(Error(),{internalCode:4006}),Error('AiError: you have used up your daily free allocation of 10,000 neurons')]){
    const {send}=session({mode:'shadow',turns:['Cộng 15k'],speakers:['1']},()=>{throw error})
    const before=await (await send('1','feedback-on')).json()
    const result=await (await send()).json()
    assert.equal(result.limited,true)
    assert.equal((await (await send('2','status')).json()).limited,true)
    assert.equal((await (await send()).json()).used,1)
    assert.deepEqual(result.draft,before.draft)
    assert.ok(!result.question)
    const report=await (await send('1','shadow-report')).json()
    assert.deepEqual(report.inferenceByCode,{dailyQuota:1})
    assert.deepEqual(report.counts,{})
    t.mock.timers.tick(86400000)
    assert.ok(!(await (await send('1','status')).json()).limited)
  }
})
