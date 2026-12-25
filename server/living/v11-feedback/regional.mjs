import test from 'node:test'
import assert from 'node:assert/strict'
import {session} from './session.mjs'
import worker from './live-worker.mjs'

test('legacy votes and old clients cannot authorize Gemini',async()=>{
  const {send,kv,calls,room}=setup()
  delete kv.get('room:3').notice
  const state=await (await send('1','status')).json()
  assert.match(state.disclosure,/Google Gemini .*16 tin/)
  assert.equal(state.count,0)
  assert.equal(state.active,false)
  assert.equal((await send('1','accept')).status,409)
  assert.match(state.disclosure,/Free .*người duyệt/)
  assert.equal((await send('1','accept',{notice:'v3/shadow/llama'})).status,409)
  for(const user of room.members){
    await send()
    const result=await (await send(user,'accept',{notice:state.notice})).json()
    assert.equal(result.active,user===room.members.at(-1))
  }
  assert.equal(kv.get('room:3').after,'2')
  await send('1','feedback-on')
  await send()
  assert.equal(calls(),0)
})

test('changing provider invalidates pending feedback and requires new room votes',async()=>{
  const {send,settings,kv}=setup()
  const {notice}=await (await send('1','feedback-on')).json()
  await send()
  assert.ok(kv.get('shadow:3').pending)
  settings.LIVING_PROVIDER='llama'
  const updated=await (await send('1','status')).json()
  assert.match(updated.disclosure,/Cloudflare Workers AI/)
  assert.equal(updated.count,0)
  assert.equal(updated.feedback,false)
  assert.equal(kv.get('shadow:3').pending,undefined)
  assert.equal((await send('1','accept',{notice})).status,409)
  settings.LIVING_PROVIDER='gemini-4-live'
  assert.equal((await (await send('1','status')).json()).active,false)
})

test('missing or unknown configuration never uses fallback inference',async()=>{
  for(const change of [{LIVING_PROVIDER:undefined},{LIVING_PROVIDER:'typo'},{GEMINI_LIVE:null},{GEMINI_QA_ROOM:null},{GEMINI_QA_MEMBERS:null}]){
    const {send,settings,calls}=setup()
    Object.assign(settings,change)
    assert.equal((await send()).status,503)
    assert.equal((await (await send('1','status')).json()).notice,null)
    assert.equal(calls(),0)
  }
})

function setup(){
  let calls=0
  const settings={LIVING_PROVIDER:'gemini-4-live',GEMINI_QA_ROOM:'3',GEMINI_QA_MEMBERS:'1,2,3',
    GEMINI_LIVE:{async fetch(url,init){
      calls++
      assert.equal(url,'https://living.internal/decision')
      assert.deepEqual(Object.keys(init.headers),['content-type'])
      const state=JSON.parse(init.body)
      assert.equal(state.latest.text,'Thêm phí ship')
      return Response.json({model:'gemini-4-live',calls:1,answer:{kind:'request',op:'amount_add',operand:30000,targetSource:'m2'}})
    }}}
  const s=session({s:'E',mode:'shadow',turns:['Ship 30k','Thêm phí ship'],speakers:['2','1'],settings},'v11',()=>assert.fail('Unexpected AI fallback'))
  settings.GEMINI_QA_MEMBERS=s.room.members.join(',')
  return {...s,settings,calls:()=>calls}
}

test('Live service only receives opted-in QA context and does not apply the suggestion',async()=>{
  const {send,calls}=setup()
  const before=await (await send()).json()
  assert.equal(calls(),0)
  await send('1','feedback-on')
  const result=await (await send()).json()
  assert.equal(calls(),1)
  assert.deepEqual(result.draft,before.draft)
  assert.deepEqual(result.question.choices,['correct','incorrect'])
})
test('reject unlisted rooms and members before inference',async()=>{
  for(const key of ['GEMINI_QA_ROOM','GEMINI_QA_MEMBERS']){
    const {send,settings,calls}=setup()
    settings[key]='999'
    await send('1','feedback-on')
    await send()
    assert.equal(calls(),0)
  }
})
test('Live service does not expose arbitrary paths',async()=>{
  assert.equal((await worker.fetch(new Request('https://living.internal/other',{method:'POST'}),{})).status,404)
})

test('regional error stays separate from semantic results',async()=>{
  const {send,settings}=setup()
  settings.GEMINI_LIVE.fetch=async()=>Response.json({status:1007,category:'location'},{status:502})
  await send('1','feedback-on')
  assert.equal((await send()).status,503)
  const report=await (await send('1','shadow-report')).json()
  assert.deepEqual(report.inferenceByCode,{'1007-location':1})
  assert.deepEqual(report.counts,{})
  assert.deepEqual(report.votes,{})
})
