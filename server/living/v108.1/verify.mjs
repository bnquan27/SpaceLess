import test from 'node:test'
import assert from 'node:assert/strict'
import {cases} from './cases.mjs'
import {cases as old} from '../v108/cases.mjs'
import {session} from './replay.mjs'
import {location} from './policy.mjs'
import {samePlace} from './gold.mjs'
import {paired} from './stats.mjs'
const sample=c=>session(c,'clef2',[1,10,'update',1,1,c.s==='O'?'resize':'place',1,'current',1,'none',1])
const send=async c=>{
  const response=await sample(c).send()
  assert.equal(response.status,200)
  return response.json()
}
test('location retains full span, case and diacritics',async()=>{
  for(const c of cases.filter(c=>c.task==='place')){
    const {draft}=await send(c)
    assert.equal(draft.place,c.slots.place)
  }
  assert.equal(location('Sửa nơi hẹn ở chè sương sa nhé ạ'),'chè sương sa')
  assert.equal(location('Đổi quán qua trà ô mai với'),'trà ô mai')
  assert.equal(location('Đổi quán qua A hay B'),undefined)
  assert.ok(samePlace('Quán Cacao Dừa','cacao dừa'))
  for(const [a,b] of [['chè sương','chè sương sa'],['trà','trà ô mai'],['cacao','cacao dừa'],['A','AB']])assert.ok(!samePlace(a,b))
})
test('reference is scoped to the sender and one cup',async()=>{
  for(const c of cases.filter(c=>[0,1,2,36].includes(c.g))){
    const {draft}=await send(c)
    const sizes=draft.items.filter(x=>x.owner==='1').flatMap(x=>Array(x.qty).fill(x.size))
    const expected=Array(4).fill('M')
    expected[c.n-1]=c.size
    assert.deepEqual(sizes,expected)
    assert.equal(draft.items.at(-1).size,'M')
  }
})
test('ambiguous, third party and unauthorized requests cannot write',async()=>{
  for(const c of cases.filter(c=>[3,5,15,37].includes(c.g)))assert.equal((await send(c)).draft.revision,'v')
})
test('400 unique dialogs, 150 nonowners, distinct validation templates',()=>{
  const words=[...new Set([...cases.flatMap(c=>[c.slots.person,c.slots.drink,c.slots.place]),'Duy','Vinh','Nhi','Trâm','Sơn','Hoàng','Phương','Uyên','Tú','Hiếu','xôi gà nấm','bánh cuốn chay','bún cá miền Tây','bánh mì pate','trà sen vàng','bánh căn tôm','bún bò cay','bánh canh cua','trà vải'])].sort((a,b)=>b.length-a.length)
  const norm=c=>words.reduce((s,w)=>s.replaceAll(w.toLowerCase(),' '),c.turns.at(-1).toLowerCase()).replace(/[^\p{L}]+/gu,' ').trim().replace(/ ạ$/u,'')
  const seen=new Set(old.filter(c=>c.split==='validation').map(norm))
  assert.equal(new Set(cases.map(c=>c.turns.join())).size,400)
  assert.equal(cases.filter(c=>c.member).length,150)
  for(const c of cases){
    assert.equal(c.turns.length,c.speakers.length)
    assert.ok(!seen.has(norm(c)),c.turns.at(-1))
  }
  for(let g=0;g<40;g++)assert.equal(cases.filter(c=>c.g===g).length,10)
})
test('sign flipping preserves family ties',()=>assert.equal(paired([1,1,0]).p,.5))
