import './lock.mjs'
import {writeFileSync as write} from 'node:fs'
import {lines,cache} from '../v101/cache.mjs'
import {session} from './session.mjs'
import assert from 'node:assert/strict'

const vectors=new Map([...cache('../v101/dev'),...cache('freshA'),...cache('freshB')])
const cases=lines('cases.jsonl')
const output=[]
for(const r of lines('results.jsonl').filter(r=>r.expected==='OQ')){
  const c=cases[r.id-1]
  const {send}=session(c,vectors)
  const q=(await (await send()).json()).question
  const all=r.label.endsWith('x')
  const data={request:q.id,revision:q.revision,choice:all?'confirm':'2'}
  const peer=await send('2','status')
  assert.equal((await peer.json()).question,undefined)
  assert.equal((await send('2','resolve',data)).status,409)
  const reply=await send('1','resolve',data)
  assert.equal(reply.status,200)
  const items=(await reply.json()).draft.items
  const target=items.find(t=>t.id==='2')
  const raw=c.turns.at(-1)
  const value=all?items.length===1:r.label[2]==='s'?target?.size===raw.match(/\b(XL|S|L)\b/)?.[0]:
    target?.qty===2+(/Bỏ|Giảm|bớt/u.test(raw)?-1:raw.includes('2 ly')?2:1)
  assert.deepEqual(items.at(-1),{name:'Cacao',id:'3',qty:2,size:'M',owner:'2'})
  assert.equal((await send('1','resolve',data)).status,409)
  output.push({id:r.id,choice:data.choice,value,qty:target?.qty,size:target?.size})
}
console.log(output)
write('followup.json',JSON.stringify(output,null,2)+'\n')
