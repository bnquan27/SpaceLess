import test from 'node:test'
import assert from 'node:assert/strict'
import {parseValue} from './numbers.mjs'
import {decode} from './expense.mjs'
import {session} from './session.mjs'

for(const [s,n] of Object.entries({'1tr2':1200000,'mười lăm nghìn':15000,'một trăm linh bốn ngàn':104000,'3,25 triệu':3250000,'7.500.000 đồng':7500000,'bảy mươi hai k':72000,'24 000':undefined,'1,5':undefined,'hai mươi mốt triệu':21000000,'một triệu':1000000,'4.25k':4250})){
  test('amount '+s,()=>assert.equal(parseValue('amount',s),n))
}
test('people variations',()=>{
  for(const [s,n] of Object.entries({'chia đôi':2,'bốn người':4,'mười một bạn':11,'hai mươi tư suất':24,'năm mươi lăm':55,'ba trăm lẻ bảy':307}))assert.equal(parseValue('people',s),n)
})
function setup(text,op,operand,quote,history=[]){
  const turns=[...history,text],key='m'+turns.length
  const answer={kind:'request',op,operand,targetSource:key}
  let calls=0
  const s=session({turns,speakers:turns.map((_,i)=>i===history.length?'1':'2')},()=>{calls++;return answer})
  const ask=async()=> (await (await s.send()).json()).question
  const resolve=(q,user='1')=>s.send(user,'resolve',{revision:q.revision,request:q.id,choice:'confirm'})
  return {...s,ask,resolve,calls:()=>calls,roomNow:()=>s.kv.get('room:3')}
}
for(const [text,op,operand,quote,key,expected] of [
 ['Bớt 50k khỏi tổng tiền vé đi','amount_subtract',50000,'50k','amount','450000đ'],
 ['Cộng thêm 38k vào bill đó cho anh','amount_add',38000,'38k','amount','538000đ'],
 ['Thêm 2 người vào bill đang chia giúp chị','people_add',2,'2 người','people','8 người'],
 ['Bớt một người đi','people_subtract',1,'một người','people','5 người'],
 ['Chia đôi','people_set',2,'chia đôi','people','2 người'],
 ['Đổi thành bốn trăm nghìn','amount_set',400000,'bốn trăm nghìn','amount','400000đ']
]){
  test(op+' duplicate delivery and confirmation',async()=>{
    const s=setup(text,op,operand,quote)
    const q=await s.ask()
    assert.ok(q.prompt.includes(expected))
    assert.equal((await s.ask()).id,q.id)
    assert.equal(s.calls(),1)
    assert.equal(s.roomNow().draft.revision,'v')
    assert.equal((await s.resolve(q,'2')).status,403)
    const replies=await Promise.all([s.resolve(q),s.resolve(q)])
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,409])
    assert.equal(s.roomNow().draft[key],expected)
    assert.equal(await s.ask(),undefined)
    assert.equal(s.calls(),1)
  })
}
test('rebase requires another confirmation',async()=>{
  const s=setup('Bớt 50k','amount_subtract',50000,'50k')
  const q=await s.ask()
  Object.assign(s.roomNow().draft,{revision:'new',amount:'700k'})
  const next=(await (await s.resolve(q)).json()).question
  assert.ok(next.prompt.includes('650000đ'))
  assert.equal(s.roomNow().draft.amount,'700k')
  assert.equal((await s.resolve(q)).status,409)
  assert.equal((await s.resolve(next)).status,200)
  assert.equal(s.roomNow().draft.amount,'650000đ')
})
test('cancel and replay',async()=>{
  const s=setup('Hủy cả hóa đơn','cancel',0,'')
  const q=await s.ask()
  assert.ok(s.roomNow().draft)
  assert.equal((await s.resolve(q)).status,200)
  assert.ok(!s.roomNow().draft)
  assert.equal((await s.resolve(q)).status,409)
})
test('separate evidence, stale source, permission, lock, expiry',async()=>{
  for(const change of [s=>s.items[0].time_edited='x',s=>s.roomNow().draft.owner='2',s=>s.roomNow().draft.locked=true,s=>Object.values(s.roomNow().expenseRequests)[0].expires=0,s=>s.roomNow().draft.id='replacement']){
    const s=setup('Cộng đúng phần đó nhé','amount_add',27000,'27k',['Phí xe 27k'])
    const q=await s.ask()
    assert.ok(q)
    change(s)
    assert.ok(!(await s.resolve(q)).ok)
    assert.equal(s.roomNow().draft.amount,'500k')
  }
})
test('invented number and underflow',async()=>{
  for(const [op,n] of [['amount_subtract',5000]])assert.ok(!await setup('Bớt 50k',op,n,'50k').ask())
  assert.ok(!await setup('Trừ 600k','amount_subtract',600000,'600k').ask())
  assert.ok(!decode({op:'resize'},{}))
})
test('duplicate after undo cannot reapply, and stale cancellation requires renewed consent',async()=>{
  const s=setup('Thêm 3 người','people_add',3,'3 người')
  const q=await s.ask()
  await s.resolve(q)
  assert.equal((await s.send('1','undo',{revision:s.roomNow().draft.revision})).status,200)
  assert.equal(s.roomNow().draft.people,'6 người')
  assert.equal(await s.ask(),undefined)
  assert.equal((await s.resolve(q)).status,409)
  const b=setup('Hủy cả thẻ','cancel',0,'')
  const cancel=await b.ask()
  b.roomNow().draft.revision='edited'
  assert.ok((await (await b.resolve(cancel)).json()).recalculated)
  assert.ok(b.roomNow().draft)
})
test('partial monetary evidence is rejected',async()=>{
  assert.ok(!await setup('Bớt 50 k','amount_subtract',50,'50').ask())
})
import {payload} from '../v11-context/model.mjs'
test('model fields and speech act gate',()=>{
  const state={latest:{key:'m1',text:'Cộng 20k?'},history:[]}
  const schema=payload(state).response_format.json_schema
  assert.deepEqual(Object.keys(schema.properties),['kind','op','operand','targetSource'])
  for(const kind of ['question','report','plan',undefined,'unexpected']){
    for(const op of ['cancel','amount_add'])assert.ok(!decode({kind,op,operand:op==='cancel'?0:20000,targetSource:'m1'},state))
  }
})
for(const [text,n] of Object.entries({'hai chục ngàn':20000,'bốn trăm rưỡi ngàn':450000,'1 triệu rưỡi':1500000,'sáu triệu rưỡi':6500000,'ba chục rưỡi nghìn':35000,'tám trăm rưỡi ngàn':850000})){
  test(text,async()=>{
    assert.equal(parseValue('amount',text),n)
    const q=await setup('Cộng '+text+' vào quỹ','amount_add',n,'').ask()
    assert.ok(q.prompt.includes((500000+n)+'đ'))
  })
}
test('evidence independent of direction words',async()=>{
  assert.ok((await setup('Cộng thêm 30k lên tổng','amount_add',30000,'').ask()).prompt.includes('530000đ'))
  assert.ok((await setup('Trừ 20k tiền về xe','amount_subtract',20000,'').ask()).prompt.includes('480000đ'))
})
test('one operand per type, no partial digits or fallback over explicit values',async()=>{
  for(const text of ['20k hoặc 30k','120k','30k'])assert.ok(!await setup(text,'amount_add',20000,'',['20k']).ask())
  assert.ok(!await setup('Cộng 15k','people_add',15,'').ask())
  assert.ok(!await setup('Tính 2 người','amount_add',2,'').ask())
})
test('approval still required if model chooses wrong direction',async()=>{
  for(const op of ['amount_set','amount_add']){
    const s=setup('Bớt 50k',op,50000,'50k')
    const q=await s.ask()
    assert.ok(q.prompt.includes('500000đ'))
    assert.equal(s.roomNow().draft.amount,'500k')
  }
})

test('general and expense predictions share duplicate and daily usage limits',async()=>{
  for(const expense of [false,true]){
    let calls=0
    const {kv,send}=session({turns:['Cộng 30k'],speakers:['1']},()=>{calls++;return {op:'none'}})
    if(!expense)delete kv.get('room:3').draft
    const day=new Date().toISOString().slice(0,10)
    kv.put('global',{day,used:4000})
    assert.equal((await (await send()).json()).limited,true)
    kv.put('global',{day,used:3999})
    kv.put('usage:3',{day,count:100,seen:[]})
    assert.equal((await (await send()).json()).limited,true)
    kv.put('usage:3',{day,count:99,seen:[]})
    assert.equal((await (await send()).json()).used,100)
    assert.ok(!(await (await send()).json()).limited)
    assert.equal(kv.get('global').used,4000)
    assert.equal(calls,1)
  }
})
