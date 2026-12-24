import test from 'node:test'
import assert from 'node:assert/strict'
import {session,dev} from './session.mjs'
import {lines} from '../v101/cache.mjs'
import {slots} from './slots.mjs'
import {apply,resolve} from './decision.mjs'
import {fixture,now} from './fixture.mjs'
const cases=lines('../v101/holdout.jsonl')
const vectors=dev()

test('extract names and amounts without inventing values',()=>{
  assert.equal(slots('Sửa địa điểm ăn thành quán Dừa Xanh','meal').place,'quán Dừa Xanh')
  assert.equal(slots('Cho mình 1 ly cà phê sữa size M','order').name,'cà phê sữa')
  assert.equal(slots('Chia 720k cho 8 người','expense').people,'8 người')
  assert.equal(slots('350k hay 390k','expense').amount,undefined)
})
for(const [id,choice,answer] of [[245,'2'],[315,'input','quán Thuyền Giấy'],[186,'confirm'],[36,'confirm']]){
  test('private proposal '+id+' scoped to author and version',async()=>{
    const {send}=session(cases[id-1],vectors)
    const {question:q}=await (await send()).json()
    const data={revision:q.revision??null,request:q.id,choice,answer}
    for(const user of ['2','3']){
      assert.equal((await (await send(user,'status')).json()).question,undefined)
      assert.equal((await send(user,'resolve',data)).status,409)
    }
    assert.equal((await send('1','resolve',{...data,revision:'wrong'})).status,409)
    assert.equal((await send('1','resolve',{...data,choice:'3'})).status,409)
    const result=await send('1','resolve',data)
    assert.equal(result.status,200)
    const d=(await result.json()).draft
    if(id===315)assert.equal(d.place,answer)
    if(id===36)assert.equal(d.scenario,'order')
    if(id===245)assert.deepEqual(d.items.map(t=>t.size),['M','S','M'])
    if(id===186)assert.deepEqual(d.items.map(t=>t.owner),['2'])
    assert.equal((await send('1','resolve',data)).status,409)
  })
}
test('withdrawal clears pending proposals',async()=>{
  const {send}=session(cases[314],vectors)
  const q=(await (await send()).json()).question
  await send('2','withdraw')
  assert.equal((await send('1','resolve',{request:q.id,revision:q.revision,choice:'input',answer:'quán Sen'})).status,403)
})
test('explicit increment changes existing line only',async()=>{
  const r=await session(cases[37],vectors).run()
  assert.deepEqual(r.after.items.map(x=>x.qty),[2,3,2])
})
test('a missing money value stays private until validated',()=>{
  const {room}=fixture({turns:[],s:'E'})
  const r={action:'update',scenario:'expense',field:'amount',confidence:.99,intent:.9,data:{}}
  const q=apply(room,'1',true,'',r,now)
  assert.equal(q.input,'amount')
  const input={choice:'input',answer:'460k'}
  assert.equal(resolve(room,'2',false,q,input),false)
  assert.equal(resolve(room,'1',true,q,{...input,answer:'450k hay 600k'}),false)
  assert.equal(resolve(room,'1',true,q,input),true)
  assert.equal(room.draft.amount,'460k')
})
