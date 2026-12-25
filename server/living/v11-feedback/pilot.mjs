import test from 'node:test'
import assert from 'node:assert/strict'
import {session} from './session.mjs'
import {veto} from './shadow.mjs'

test('empty room to manual card, midnight vote, second day edit and manager export',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-23T16:59:25Z')})
  const {items,kv,send,room}=session({s:'E',mode:'shadow',turns:[],speakers:[]},'v11',body=>{
    const {latest}=JSON.parse(body.messages[1].content)
    return {kind:'request',op:'amount_add',operand:30000,targetSource:latest.key}
  })
  kv.clear()
  const request=async(op,body,user='1',code=200)=>{
    const res=await send(user,op,body)
    assert.equal(res.status,code,op)
    return res.json()
  }
  const report=day=>request('shadow-report?day=2026-12-'+day)
  const {notice}=await request('enable')
  const first={revision:null,amount:500000,people:6}
  await request('expense',first,'1',403)
  for(const u of room.members)await request('accept',{notice},u)
  await request('feedback-on')
  await request('expense',{...first,people:0},'1',400)
  const state=await request('expense',first)
  const d=state.draft
  assert.equal(d.amount,'500000đ')
  assert.equal(d.people,'6 người')
  await request('expense',first,'1',409)
  const edit={amount:640000,people:8,revision:d.revision}
  await request('expense',edit,'2',403)
  const predict=async text=>{
    t.mock.timers.tick(1000)
    const id=String(items.length+1)
    items.push({message_id:id,room_sequence:id,time_created:new Date().toISOString(),content:text,sender_id:'1'})
    return request('predict/'+id)
  }
  const vote=(q,choice)=>request('resolve',{request:q.id,revision:q.revision,choice})
  const one=await predict('Đừng cộng 30k')
  assert.ok(one.question)
  t.mock.timers.tick(40000)
  assert.match(one.question.prompt,/530\.000 đ/)
  const changed=await request('expense',edit)
  assert.equal(changed.feedbackRequest,one.question.id)
  assert.deepEqual((await vote(one.question,'incorrect')).draft,changed.draft)
  assert.equal(changed.draft.amount,'640000đ')
  assert.equal(changed.draft.people,'8 người')
  await request('expense',edit,'1',409)
  const again=await request('expense',{...first,revision:changed.draft.revision})
  const two=await predict('Cộng 30k đi')
  const end=await vote(two.question,'correct')
  assert.deepEqual(end.draft,again.draft)
  await request('shadow-report',undefined,'2',403)
  await request('shadow-report?day=2026-02-30',undefined,'1',400)
  const a=await report(23),b=await report(24)
  assert.equal(a.timeZone,'Asia/Ho_Chi_Minh')
  assert.deepEqual(await request('shadow-report'),b)
  assert.equal(a.byVeto.blocked.incorrect,1)
  assert.equal(b.byVeto.passed.correct,1)
  assert.deepEqual([a.counts.amount_add,b.counts.amount_add,a.manualEdits,b.manualEdits,b.withoutSuggestion],[1,1,0,2,2])
  for(const row of [a,b])assert.deepEqual(Object.keys(row).sort(),['byVeto','counts','day','manualEdits','timeZone','votes','withoutSuggestion'])
  await request('feedback-off')
  await request('expense',{...edit,revision:end.draft.revision})
  assert.deepEqual(await report(24),b)
  const current=kv.get('room:3').draft
  current.locked=true
  await request('expense',{...first,revision:current.revision},'1',403)
  assert.equal(veto('Đừng quên cộng phí'),false)
  assert.equal(veto('khoan tính'),true)
  if(process.env.QA_STATES)console.log('STATES'+JSON.stringify([state,one,changed,a,b])+'END')
})