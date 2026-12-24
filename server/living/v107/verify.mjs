import test from 'node:test'
import assert from 'node:assert/strict'
import {session,dev} from './session.mjs'
import {lines} from '../v101/cache.mjs'
const vectors=dev()
const cases=lines('../v106/cases.jsonl')
for(const id of [13,193,225,279,106]){
  const c=cases[id-1]
  test(c.turns[2],async()=>{
    const r=await session(c,vectors).run()
    assert.equal(r.changed,false)
    assert.equal(r.actual,'NI')
  })
}
test('preserve previously correct direct actions',async()=>{
  for(const [i,row] of lines('../v106/results.jsonl').entries()){
    if(row.expected==='NI'||row.v106.actual!==row.expected)continue
    const r=await session(cases[i],vectors).run()
    assert.equal(r.actual,row.expected,cases[i].turns[2])
    assert.deepEqual(r.after,row.v106.after)
  }
})

import {hold,role} from './decision.mjs'
test('reject mismatched identity, invalid vectors and nonmembers',()=>{
  const r={role:'direct',sender:'2'}
  assert.ok(hold({members:['1','2']},'1',r))
  assert.ok(hold({members:['1']},'2',r))
  assert.equal(role('Cho mình một ly trà',new Float32Array(1024)),'unknown')
})
test('uncertain requests need a matching relationship with the card',()=>{
  const draft={scenario:'order',owner:'1',items:[{owner:'2'}]}
  const room={members:['1','2'],draft}
  const r={sender:'1',role:'uncertain',action:'update',scenario:'order'}
  assert.ok(hold(room,'1',r))
  draft.items.push({owner:'1'})
  assert.ok(!hold(room,'1',r))
  draft.scenario=r.scenario='meal'
  r.field='leave'
  draft.participants=['2']
  assert.ok(hold(room,'1',r))
  draft.participants.push('1')
  assert.ok(!hold(room,'1',r))
  draft.scenario=r.scenario='expense'
  draft.owner='2'
  assert.ok(hold(room,'1',r))
})
