import test from 'node:test'
import assert from 'node:assert/strict'
import {session} from './session.mjs'

async function setup(){
  const s=session({s:'E',mode:'shadow',turns:['Xe 90k','Ship 30k','Cộng phí ship vào'],speakers:['2','3','1']},'v11',()=>({kind:'request',op:'amount_add',operand:30000,targetSource:'m3'}))
  const before=structuredClone(s.kv.get('room:3').draft)
  assert.equal((await (await s.send('1','feedback-on')).json()).feedback,true)
  const {question:q}=await (await s.send()).json()
  assert.deepEqual(q.choices,['correct','incorrect'])
  assert.equal(q.sources[1].text,'Ship 30k')
  assert.equal((await (await s.send('2','status')).json()).feedback,false)
  assert.ok(!(await (await s.send('2','status')).json()).question)
  assert.ok(!JSON.stringify([...s.kv]).includes('Ship 30k'))
  assert.deepEqual(s.kv.get('room:3').draft,before)
  const vote=(choice,user='1')=>s.send(user,'resolve',{request:q.id,revision:q.revision,choice})
  return {...s,vote,before}
}
for(const choice of ['correct','incorrect'])test('private shadow '+choice+' once without applying',async()=>{
  const {vote,kv,before}=await setup()
  assert.equal((await vote('confirm')).status,403)
  assert.equal((await vote(choice,'2')).status,403)
  assert.deepEqual((await Promise.all([vote(choice),vote(choice)])).map(r=>r.status).sort(),[200,409])
  assert.deepEqual(kv.get('room:3').draft,before)
  assert.equal(kv.get('shadow-day:3:'+new Date().toISOString().slice(0,10)).votes.amount_add[choice],1)
  assert.ok(!kv.get('shadow:3').pending)
})
test('opt out invalidates even when enrolled again',async()=>{
  const {send,vote,kv}=await setup()
  await send('1','feedback-off')
  assert.equal((await vote('correct')).status,403)
  await send('1','feedback-on')
  assert.equal((await vote('incorrect')).status,409)
  assert.deepEqual(kv.get('shadow-day:3:'+new Date().toISOString().slice(0,10)).votes,{})
})
test('reject expired, edited and stale feedback',async()=>{
  for(const change of [s=>s.items[1].content='đổi',s=>s.kv.get('room:3').draft.revision='new',s=>s.kv.get('shadow:3').pending.expires=0]){
    const s=await setup()
    change(s)
    assert.equal((await s.vote('correct')).status,409)
    assert.deepEqual(s.kv.get('shadow-day:3:'+new Date().toISOString().slice(0,10)).votes,{})
  }
})
