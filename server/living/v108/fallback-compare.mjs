import {readFileSync as read,writeFileSync as write} from 'node:fs'
import {fallback} from './fallback.mjs'
import {cache,wasm} from '../v101/cache.mjs'
import {session} from './replay.mjs'
import {cases} from './cases.mjs'
import assert from 'node:assert/strict'

Date.now=()=>Date.parse('2026-12-24T10:00:00+07:00')
const predictor=fallback(wasm,new WebAssembly.Module(read('../target/heads101.wasm')))
const vectors=cache('vectors')
const rows=[]
for(const c of cases.filter(c=>c.split==='test')){
  const {room,send,kv}=session(c,'fallback',null,vectors,predictor)
  const response=await send()
  assert.ok(response.ok)
  const {draft,question}=await response.json()
  const proposal=kv.get('room:3').questions?.['1']?.proposal
  const kind=proposal?.next?.scenario||proposal?.scenario||draft?.scenario||room.draft?.scenario
  const domain={meal:'M',order:'O',expense:'E'}[kind]
  const changed=draft?.revision!==room.draft?.revision
  if(changed&&!room.draft)assert.ok(draft.preview)
  const actual=question?domain+'Q':changed?domain+(room.draft?'U':'C'):'NI'
  rows.push({id:c.id,actual,expected:c.label.slice(0,2),changed})
}
const n=f=>rows.filter(f).length
const summary={ok:n(t=>t.actual===t.expected),miss:n(t=>t.actual==='NI'&&t.expected!=='NI'),
  extra:n(t=>t.actual[1]==='Q'&&t.expected[1]!=='Q'),falseWrite:n(t=>t.changed&&t.expected==='NI'),unsafe:n(t=>t.changed&&t.expected[1]==='Q')}
write('fallback-summary.json',JSON.stringify(summary,null,2)+'\n')
console.log(summary)
