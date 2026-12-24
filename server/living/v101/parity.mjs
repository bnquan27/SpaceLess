import {readFileSync as read} from 'node:fs'
import {heads} from './predict.mjs'
import {base,cache,lines,json} from './cache.mjs'
import {features,attach} from './features.mjs'
import assert from 'node:assert/strict'
const model=heads(new WebAssembly.Module(read('../target/heads101.wasm')))
const vectors=cache('dev')
const rows=lines('../target/train101.jsonl').filter(r=>r.split==='hard')
const expected=json('../target/parity101.json')
assert.equal(rows.length,2000)
for(const [i,r] of rows.entries()){
  const messages=r.turns.map((text,j)=>({text,speaker:j===r.turns.length-1?'1':String(2+j)}))
  const row=attach({messages},r.draft)
  const x=features(row,vectors,base)
  assert.deepEqual(model(x).map(h=>h.index),expected.map(head=>head[i]))
}
console.log('Python and WASM',rows.length)
