import test from 'node:test'
import assert from 'node:assert/strict'
import {decode} from './expense.mjs'
import {session} from './session.mjs'

function check(text,n){
  return decode({kind:'request',op:'amount_add',operand:n,targetSource:'m2'},{latest:{text,key:'m2'},history:[{text:'Gửi xe 20k',key:'m1'}]})
}
test('full money spans including tails',()=>{
  for(const [s,n] of Object.entries({'1 triệu 2':1200000,'2 triệu 350':2350000,'2 triệu 035':2035000,'3 triệu 50 nghìn':3050000,'hai triệu 4':2400000})){
    assert.ok(!check(s,Math.floor(n/1e6)*1e6))
    assert.equal(check(s,n)?.quote,s)
  }
})
test('no partial matches or previous turn fallback',()=>{
  for(const [s,n] of [['cộng thêm 300k 2 lần nhé',300000],['thêm 1 củ nữa',20000],['ba củ',20000],['thêm 300k hai lần',300000],['300k x2',300000],['thêm 300k 2 củ',300000],['300k và hai trăm',300000],['tăng 2 người',20000],['cộng 4xyz',20000]]){
    assert.equal(check(s,n),undefined,s)
  }
})
const turns=['Ship hết 30k nha','Mai cậu trực không?','Để hỏi đã','Gửi xe 20k','Ừ tính phí ship vào luôn']
const run=mode=>session({s:'E',mode,turns,speakers:['2','3','1','2','1']},'v11',()=>({kind:'request',op:'amount_add',targetSource:'m5',operand:30000}))
test('show both originals privately on preview, replay and refreshed confirmation',async()=>{
  const s=run('v11')
  const q=(await (await s.send()).json()).question
  assert.deepEqual(q.sources.map(t=>t.text),[turns[4],turns[0]])
  assert.deepEqual((await (await s.send()).json()).question.sources,q.sources)
  assert.ok(!JSON.stringify(s.kv.get('room:3')).includes('Ship hết'))
  assert.ok(!(await (await s.send('2','status')).json()).question)
  Object.assign(s.kv.get('room:3').draft,{revision:'latest',amount:'700k'})
  const reply=q=>s.send('1','resolve',{request:q.id,choice:'confirm',revision:q.revision})
  const next=(await (await reply(q)).json()).question
  assert.deepEqual(next.sources,q.sources)
  assert.ok(next.prompt.includes('730000đ'))
  s.items[0].content='Thay tin gốc'
  assert.equal((await reply(next)).status,409)
})
test('shadow counts only, no offers or card changes',async()=>{
  const s=run('shadow'),before=structuredClone(s.kv.get('room:3'))
  const state=await (await s.send()).json()
  assert.ok(!state.question)
  assert.deepEqual(s.kv.get('room:3'),before)
  assert.deepEqual(s.kv.get('shadow-day:3:'+new Date().toISOString().slice(0,10)).counts,{amount_add:1})
})
test('reject multiple historical matches',()=>{
  const state={latest:{text:'Ừ tính vào',key:'m3'},history:[{text:'Ship 30k',key:'m1'},{text:'Xe 30k',key:'m2'}]}
  assert.ok(!decode({kind:'request',op:'amount_add',targetSource:'m3',operand:30000},state))
})
