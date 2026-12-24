import test from 'node:test'
import assert from 'node:assert/strict'
import {apply} from './decision.mjs'
import {extract} from '../v103/extract.mjs'
import {fixture,now} from '../v102/fixture.mjs'
const make=(s='O')=>fixture({s,turns:[],menu:['Trà đào','Matcha','Cacao']}).room
function run(r,text,field='size',selection='pair'){
  const scenario=r.draft.scenario
  return apply(r,'1',true,text,{action:'update',scenario,field,selection,confidence:.99,support:.99,intent:.99,fieldScore:.99,targetScore:.99,data:extract(text,scenario)},now)
}
for(const text of ['Mình rút khỏi danh sách bữa mai nhe','Bỏ tên tớ khỏi buổi hẹn này nha']){
  test(text,()=>{
    const r=make('M')
    run(r,text,'leave')
    assert.deepEqual(r.draft.participants,['2'])
  })
}
for(const text of ['Đừng rút mình khỏi danh sách','Không xóa tên mình khỏi cuộc hẹn','Khỏi cần bỏ tên tớ nhé','Mình không rút khỏi nhóm đâu']){
  test(text,()=>{
    const r=make('M')
    assert.equal(run(r,text,'leave'),undefined)
    assert.equal(r.draft.revision,'v')
  })
}
test('remove a quantity from my order',()=>{
  const r=make()
  run(r,'Trừ 1 ly trà đào khỏi phần tớ với','quantity','named')
  assert.deepEqual(r.draft.items.map(t=>t.qty),[1,2,2])
})
for(const [text,sizes] of [
  ['Hai ly đầu của tui lên size XL nha',['XL','M','M']],
  ['Hai dòng đầu sửa size XL',['XL','XL','M']],
  ['Đổi dòng thứ hai sang size XL',['M','XL','M']],
  ['Hai ly cuối đổi sang XL',['M','XL','M']]
]){
  test(text,()=>{
    const r=make()
    run(r,text)
    assert.deepEqual(r.draft.items.map(t=>t.size),sizes)
  })
}
test('single unit may split a row without changing the other units',()=>{
  const r=make()
  run(r,'Ly thứ hai đổi sang XL','size','second')
  assert.deepEqual(r.draft.items.map(t=>[t.name,t.qty,t.size]),[['Trà đào',1,'M'],['Trà đào',1,'XL'],['Matcha',2,'M'],['Cacao',2,'M']])
})
test('negated and out of range edits never change a row',()=>{
  for(const t of ['Khỏi đổi hai ly đầu size XL','Đừng đổi ly đầu sang XL','Sửa ly thứ năm sang XL']){
    const r=make()
    run(r,t)
    assert.equal(r.draft.revision,'v')
  }
})

import {resolve} from './decision.mjs'
test('delete one unit or confirm a whole row',()=>{
  const r=make()
  run(r,'Bỏ ly thứ hai khỏi đơn của tớ','remove')
  assert.deepEqual(r.draft.items.map(t=>t.qty),[1,2,2])
  const q=run(r,'Xóa dòng thứ hai','remove')
  assert.deepEqual(q.choices,['confirm'])
  assert.equal(resolve(r,'2',false,q,{choice:'confirm'}),false)
  assert.ok(resolve(r,'1',true,q,{choice:'confirm'}))
  assert.deepEqual(r.draft.items.map(t=>t.name),['Trà đào','Cacao'])
})
test('split preserves metadata, order, IDs and total across rows',()=>{
  const r=make()
  r.draft.items[1].notes='ít đá'
  run(r,'Đổi ba ly đầu sang XL')
  assert.deepEqual(r.draft.items.map(t=>t.qty),[2,1,1,2])
  assert.deepEqual(r.draft.items.map(t=>t.size),['XL','XL','M','M'])
  assert.equal(r.draft.items[2].notes,'ít đá')
  assert.equal(new Set(r.draft.items.map(t=>t.id)).size,4)
})
test('line limit aborts the whole change',()=>{
  const r=make()
  for(let i=3;i<50;i++)r.draft.items.push({id:String(i+1),owner:'2',name:'Nước',qty:1})
  run(r,'Ly thứ nhất đổi sang XL')
  assert.equal(r.draft.revision,'v')
  assert.equal(r.draft.items.length,50)
})
