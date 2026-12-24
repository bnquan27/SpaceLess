import test from 'node:test'
import assert from 'node:assert/strict'
import {apply,resolve} from './decision.mjs'
import {extract} from './extract.mjs'
import {fixture,now} from '../v102/fixture.mjs'

const room=()=>fixture({s:'O',menu:['Trà đào','Matcha','Cacao'],turns:[]}).room
const request=(room,text,field='remove')=>apply(room,'1',true,text,{
  confidence:.99,fieldScore:.99,targetScore:.9,selection:'single',intent:.98,scenario:'order',
  action:'update',field,data:extract(text,'order'),support:.92
},now)
for(const [raw,name] of [
  ['Em gọi một phần bò lúc lắc nhé','bò lúc lắc'],
  ['Ghi tên mình một ly matcha sữa yến mạch XL','matcha sữa yến mạch'],
  ['Thêm 1 hộp gà chiên mắm giúp tui','gà chiên mắm'],
  ['Mình chọn bánh mì chả cá 2 cái nha','bánh mì chả cá'],
  ['Cho em đặt 1 ly cà phê đen đá size S','cà phê đen đá'],
  ['Đặt cho tớ 2 ly trà trái cây nhiệt đới ít đường với','trà trái cây nhiệt đới']
])test(raw,()=>assert.equal(extract(raw,'order').name,name))
test('one unit from two after private choice is not a whole line',()=>{
  const r=room()
  const q=request(r,'Bỏ một ly mình gọi đi với')
  assert.deepEqual(q.choices,['1','2'])
  assert.equal(resolve(r,'1',true,q,{choice:'3'}),false)
  assert.equal(resolve(r,'1',true,q,{choice:'2'}),true)
  assert.deepEqual(r.draft.items.map(t=>t.qty),[2,1,2])
})
test('do not delete all when a named unit is removed',()=>{
  const r=room()
  request(r,'Bỏ 1 ly trà đào nhé')
  assert.deepEqual(r.draft.items.map(t=>t.qty),[1,2,2])
})
test('last unit needs deliberate confirmation and excess is rejected',()=>{
  const r=room()
  r.draft.items[0].qty=1
  const q=request(r,'Bớt 1 ly trà đào nhé','quantity')
  assert.deepEqual(q.choices,['confirm'])
  assert.equal(r.draft.items.length,3)
  assert.ok(resolve(r,'1',true,q,{choice:'confirm'}))
  assert.deepEqual(r.draft.items.map(t=>t.id),['2','3'])
  request(r,'Bỏ ba ly matcha nha')
  assert.equal(r.draft.items[0].qty,2)
})
test('no edits for locked orders or another user',()=>{
  const r=room()
  request(r,'Bỏ một ly cacao')
  r.draft.locked=true
  request(r,'Bỏ một ly matcha')
  assert.equal(r.draft.revision,'v')
})
test('unqualified removal asks and bulk deletion never touches peer',()=>{
  const r=room()
  const q=request(r,'Xóa hết phần mình')
  assert.equal(r.draft.revision,'v')
  assert.ok(resolve(r,'1',true,q,{choice:'confirm'}))
  assert.deepEqual(r.draft.items.map(t=>t.id),['3'])
})

import {lines} from '../v101/cache.mjs'
import {session,dev} from './session.mjs'
test('quantity without a container is still a decrement',()=>{
  const r=room()
  request(r,'Bỏ 1 matcha giúp tớ')
  assert.deepEqual(r.draft.items.map(t=>t.qty),[2,1,2])
})
test('do not remove drinks when user asks to remove ice',()=>{
  const r=room()
  assert.equal(request(r,'Bỏ đá giúp mình'),undefined)
  assert.equal(r.draft.revision,'v')
})
test('replay 221 with full prediction and private answer',async()=>{
  const {send}=session(lines('../v102/cases.jsonl')[220],dev())
  const {question}=await (await send()).json()
  assert.deepEqual(question.choices,['1','2'])
  const reply={request:question.id,choice:'2',revision:question.revision}
  assert.equal((await send('2','resolve',reply)).status,409)
  const {draft}=await (await send('1','resolve',reply)).json()
  assert.deepEqual(draft.items.map(t=>t.qty),[2,1,2])
  assert.equal((await send('1','resolve',reply)).status,409)
})
