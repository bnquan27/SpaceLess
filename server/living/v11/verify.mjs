import test from 'node:test'
import assert from 'node:assert/strict'
import {apply,resolve,edit,undo,split,money} from './policy.mjs'
import {fixture} from '../v108.1/cases.mjs'
const room=s=>fixture({s,member:s==='O',turns:[]}).room
const proposal=(op,value,targets=[])=>({op,value,targets,qty:1,at:Date.now(),card:'d',revision:'v',source:'11'})
for(const [i,expected] of [[0,'MMLMMM'],[1,'MMMLMM']])test('case 83 branch '+i,()=>{
  const r=room('O'),before=structuredClone(r.draft)
  const q=apply(r,'1',false,proposal('resize','L',['u3','u4']))
  assert.deepEqual(q.labels,{u3:'Cacao · 1/2',u4:'Cacao · 2/2'})
  assert.deepEqual(r.draft,before)
  assert.equal(resolve(r,'2',false,q,{choice:'u3'}),false)
  const reply={choice:q.choices[i]}
  assert.equal(resolve(r,'1',false,q,reply),true)
  assert.equal(r.draft.items.flatMap(t=>Array(t.qty).fill(t.size)).join(''),expected)
  assert.equal(resolve(r,'1',false,q,reply),false)
  assert.ok(undo(r,'1',r.draft.revision))
  assert.deepEqual(r.draft.items,before.items)
})
test('money conservation, permission and confirmation',()=>{
  const r=room('E'),p=proposal('amount','1tr2')
  assert.equal(apply(r,'2',false,p),false)
  const q=apply(r,'1',false,p)
  assert.equal(r.draft.amount,'500k')
  assert.equal(resolve(r,'1',false,q,{choice:'confirm'}),true)
  assert.equal(r.draft.amount,'1200000đ')
  assert.equal(money('50.000đ'),50000)
  for(let n=1;n<60;n++)assert.equal(split(100000,n).reduce((a,b)=>a+b),100000)
})
test('shared edit invalidates pending proposal',()=>{
  const r=room('M'),q=apply(r,'1',false,proposal('place','trà ô mai'))
  assert.ok(!r.draft.place)
  assert.equal(edit(r,'2',false,'leave',{revision:'v'}),200)
  assert.equal(resolve(r,'1',false,q,{choice:'confirm'}),false)
})
test('create, update, cancel, undo',()=>{
  for(const [type,op,v] of [['meal','time','19h30'],['expense','people','7'],['order','add','trà ô mai']]){
    const r=room('-')
    assert.equal(apply(r,'1',false,proposal('create_'+type,'')),true)
    const next=(k,val)=>apply(r,'1',false,{...proposal(k,val),revision:r.draft.revision,card:r.draft.id})
    const q=next(op,v)
    if(q!==true)assert.equal(resolve(r,'1',false,q,{choice:'confirm'}),true)
    assert.equal(resolve(r,'1',false,next('cancel',''),{choice:'confirm'}),true)
    assert.ok(!r.draft&&undo(r,'1',null))
  }
})
import {session} from './session.mjs'
test('private roundtrip through Worker, duplicate and forged request',async()=>{
  const s=session({s:'O',turns:['Bạn chọn cacao thứ nhất hay thứ hai?','Đổi thành L'],speakers:['2','1']},'v11',()=>({op:'resize',intent:'request',value:'L',targets:['u3','u4'],valueSource:'m2',targetSource:'m1'}))
  const q=(await (await s.send()).json()).question
  const body={request:q.id,revision:q.revision,choice:'u4'}
  assert.equal((await s.send('2','resolve',body)).status,409)
  const final=await (await s.send('1','resolve',body)).json()
  assert.equal(final.draft.items.flatMap(t=>Array(t.qty).fill(t.size)).join(''),'MMMLMM')
  assert.equal((await s.send('1','resolve',body)).status,409)
  assert.equal((await (await s.send()).json()).draft.revision,final.draft.revision)
})
test('ungrounded venue is dropped',async()=>{
  const s=session({s:'M',turns:['Ăn ở đâu?','Đổi sang Cơm Niêu'],speakers:['2','1']},'v11',()=>({op:'place',intent:'request',value:'Bếp Tre',targets:[],valueSource:'m2'}))
  const r=await (await s.send()).json()
  assert.ok(!r.question&&r.draft.revision==='v')
})

test('conflicting proposed time cannot replace agreed time',()=>{
  const r=room('M')
  const q=apply(r,'2',false,proposal('available_after','19h00'))
  assert.equal(resolve(r,'2',false,q,{choice:'confirm'}),true)
  const k=apply(r,'1',true,{...proposal('time','17h30'),revision:r.draft.revision})
  assert.ok(resolve(r,'1',true,k,{choice:'confirm'}))
  assert.ok(r.draft.time.startsWith('18:00'))
  assert.deepEqual(r.draft.proposedTime.affected,['2'])
})
