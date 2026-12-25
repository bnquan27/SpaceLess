import test from 'node:test'
import assert from 'node:assert/strict'
import {session} from './session.mjs'
import worker from './live-worker.mjs'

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
