import test from 'node:test'
import assert from 'node:assert/strict'
import {session} from './session.mjs'
import {response} from '../v108.1/replay.mjs'
import {decode,request} from './decide.mjs'
function scenario(s,field,prev,last,source='previous',p=.96){
  const answers=response([0,0,'update',1,1,field,1,'current',1,'ambiguous',1]).answers
  answers.source={type:'choice',choice:source,probabilities:{[source]:p}}
  return session({s,turns:[prev,last],speakers:['2','1']},'v109',()=>answers)
}
async function state(s){
  const res=await s.send()
  assert.equal(res.status,200)
  return res.json()
}
test('previous numeric values with arbitrary wording',async()=>{
  for(const [s,key,prev,expected] of [['E','amount','Cộng xong là 853k.','853k'],['E','people','Tụi mình có 9 người.','9 người'],['M','time','19h12 còn bàn','19:12'],['M','place','Ăn tại chè sương sa','chè sương sa']]){
    const {draft}=await state(scenario(s,key,prev,'Chọn phương án ấy!'))
    assert.ok(draft[key].startsWith(expected))
  }
})
test('no ambiguous, stale, absent or low confidence inheritance',async()=>{
  for(const args of [['E','amount','320k và 470k'],['E','people','7 người hoặc 8 người'],['M','time','17h và 19h'],['M','place','ở A hay B'],['E','amount','7 người'],['E','amount','853k','none'],['E','amount','853k','previous',.4]]){
    const [s,key,prev,source,p]=args
    assert.equal((await state(scenario(s,key,prev,'Chọn thế đi',source,p))).draft.revision,'v')
  }
  const stale=scenario('E','amount','853k','Chọn thế đi')
  stale.kv.get('room:3').draft.startedAt=Date.now()-10500
  assert.equal((await state(stale)).draft.revision,'v')
})
test('latest value takes precedence',async()=>{
  const {draft}=await state(scenario('E','amount','853k','Đổi thành 620k'))
  assert.equal(draft.amount,'620k')
})
test('two verified options, private resolution changes one cup only',async()=>{
  const s=scenario('O','resize','Ly thứ nhất hay ly thứ ba?','Cốc đó đổi cỡ L','alternatives')
  const {question:q,draft}=await state(s)
  assert.equal(draft.revision,'v')
  assert.equal(q.choices.length,2)
  assert.ok(q.labels[q.choices[1]].includes('Cacao'))
  const body={request:q.id,revision:q.revision,choice:q.choices[1]}
  assert.equal((await s.send('2','resolve',body)).status,409)
  assert.equal((await s.send('1','resolve',{...body,choice:'3'})).status,409)
  const final=await (await s.send('1','resolve',body)).json()
  assert.equal(final.draft.items.flatMap(t=>Array(t.qty).fill(t.size)).join(''),'MMLMMM')
  assert.equal((await s.send('1','resolve',body)).status,409)
})
test('unresolved cup alone cannot trigger a question',async()=>{
  for(const [prev,source] of [['Ly thứ nhất?','alternatives'],['Ly thứ nhất hay ly thứ nhất?','alternatives'],['Ly thứ nhất hay ly thứ ba?','none'],['Ly thứ ba của tôi','previous']]){
    const {question,draft}=await state(scenario('O','resize',prev,'Cốc đó đổi cỡ L',source))
    assert.ok(!question)
    assert.equal(draft.revision,'v')
  }
})
test('source is required and typed',()=>{
  const {questions}=request({messages:[{speaker:'1',text:'x'}],state:{objects:[]}})
  assert.throws(()=>decode({source:questions.source},{}))
})
