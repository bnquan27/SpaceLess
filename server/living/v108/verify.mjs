import test from 'node:test'
import assert from 'node:assert/strict'
import {cases} from './cases.mjs'
import {session} from './replay.mjs'
import {request,decode} from './decide.mjs'
const sample=(i,op,field='none',target='none',p=.99)=>session(cases[i],'clef2',[1,10,op,p,p,field,p,cases[i].s==='-'?'none':'current',p,target,p])
const state=async s=>{const r=await s.send();assert.equal(r.status,200);return r.json()}
const answer=(q,choice='confirm')=>({request:q.id,choice,revision:q.revision??null})
test('draft blanks, owner discard, replay, stale undo',async()=>{
  const s=sample(1,'create_meal')
  const d=await state(s)
  assert.ok(d.draft.preview&&d.canUndo&&!d.draft.time&&!d.draft.place)
  const body={revision:d.draft.revision}
  assert.equal((await state(s)).draft.revision,body.revision)
  assert.equal((await s.send('2','undo',body)).status,409)
  assert.equal((await s.send('1','undo',body)).status,200)
  assert.equal((await s.send('1','undo',body)).status,409)
  assert.ok(!(await state(s)).draft)
})
test('private suggestion cannot be seen or resolved by peers',async()=>{
  const s=sample(18,'update','amount')
  const {question:q,draft}=await state(s)
  assert.equal(draft.amount,'500k')
  assert.ok(q)
  assert.ok(!(await (await s.send('2','status')).json()).question)
  assert.equal((await s.send('2','resolve',answer(q))).status,409)
  assert.equal((await s.send('1','resolve',answer(q))).status,200)
  assert.equal((await s.send('1','resolve',answer(q))).status,409)
})
test('only own quantity, undo and stale revision',async()=>{
  const s=sample(13,'update','decrease','line0')
  const {draft}=await state(s)
  assert.equal(draft.items[0].qty,1)
  assert.equal(draft.items[2].qty,2)
  assert.equal((await s.send('1','undo',{revision:'v'})).status,409)
  const restored=await (await s.send('1','undo',{revision:draft.revision})).json()
  assert.equal(restored.draft.items[0].qty,2)
})
test('never mutate peer, published or locked card',async()=>{
  for(const i of [28,11,36]){
    const s=i===36?session(cases[i],'clef2',[1,10,'update',.99,.99,'resize',.99,'published0',.99,'line0',.99]):sample(i,'update','resize',i===28?'line2':'line0')
    const room=s.kv.get('room:3')
    if(i===11)room.draft.locked=true
    const d=await state(s)
    assert.equal(d.draft.revision,'v')
  }
})
test('private question for ambiguous target, apply selection once',async()=>{
  const s=sample(14,'update','decrease','ambiguous')
  const {question:q}=await state(s)
  assert.deepEqual(q.choices,['1','2'])
  const result=await s.send('1','resolve',answer(q,'2'))
  assert.equal((await result.json()).draft.items[1].qty,1)
})
test('cancel and full row removal require explicit confirmation',async()=>{
  for(const i of [15,19]){
    const s=sample(i,i===15?'update':'cancel',i===15?'delete_item':'none',i===15?'line0':'none')
    const {question:q,draft}=await state(s)
    assert.equal(draft.revision,'v')
    assert.ok(q)
    assert.equal((await s.send('1','resolve',answer(q,'3'))).status,409)
    assert.equal((await s.send('1','resolve',answer(q))).status,200)
  }
})
test('limit context, pseudonymize and reject malformed probabilities',()=>{
  const messages=Array.from({length:26},(_,i)=>({text:String(i),speaker:String(91111+i)}))
  const {state,questions}=request({messages,state:{objects:[]}})
  assert.equal(state.history.length,15)
  assert.equal(state.latest.who,'me')
  assert.doesNotMatch(JSON.stringify(state),/91111/)
  assert.throws(()=>decode(questions,{}))
})
test('suggestion is private, bound to revision and expires',async()=>{
  for(const stale of ['revision','expiry','epoch']){
    const s=sample(0,'create_meal','none','none',.55)
    const {draft,question:q}=await state(s)
    assert.ok(!draft&&q)
    const room=s.kv.get('room:3')
    if(stale==='revision')room.draft={id:'changed',revision:'new'}
    if(stale==='expiry')room.questions['1'].expires=0
    if(stale==='epoch')room.epoch='reset'
    assert.equal((await s.send('1','resolve',answer(q))).status,409)
  }
})
test('undo rejected after next manual edit',async()=>{
  const s=sample(13,'update','decrease','line0')
  const {draft}=await state(s)
  const revision=draft.revision
  assert.equal((await s.send('2','add',{revision,name:'Trà',qty:1})).status,200)
  assert.equal((await s.send('1','undo',{revision})).status,409)
})
test('ambiguous target does not permit a peer choice',async()=>{
  const s=sample(14,'update','decrease','ambiguous')
  const {question:q}=await state(s)
  assert.equal((await s.send('1','resolve',answer(q,'3'))).status,409)
  assert.equal(s.kv.get('room:3').draft.revision,'v')
})
test('ignore and unsupported model never write a draft',async()=>{
  assert.ok(!(await state(sample(0,'none'))).draft)
  const s=session(cases[0],'disabled')
  assert.equal((await s.send()).status,503)
  assert.ok(!s.kv.get('room:3').draft)
})
test('undo hidden from other members',async()=>{
  const s=sample(13,'update','decrease','line0')
  const {canUndo}=await state(s)
  assert.ok(canUndo)
  assert.equal((await (await s.send('2','status')).json()).canUndo,false)
})
