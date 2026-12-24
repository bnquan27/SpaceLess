import {readFileSync as read} from 'node:fs'
import assert from 'node:assert/strict'
import {classifier} from './model.mjs'
const predict=classifier(new WebAssembly.Module(read('target/encoder.wasm')),JSON.parse(read('target/patterns.json')))
const rows=name=>read(process.argv[2]+'/living_v10/'+name+'.jsonl','utf8').trim().split('\n').map(JSON.parse)
const expected=rows('pred-2731')
const bytes=read('target/check.bin')
let p=0, failures=[]
for(const [i,row] of rows('blind').entries()){
  const vectors=new Map()
  for(const key of [...row.messages.slice(-16).map(m=>m.text),...row.state.objects.map(c=>c.name)]){
    vectors.set(key,new Float32Array(bytes.buffer,bytes.byteOffset+p,1024))
    p+=4096
  }
  const result={id:row.id,...predict(row,vectors)}
  try{assert.deepEqual(result,expected[i])}catch{failures.push([result,expected[i]])}
}
assert.equal(expected.length,600)
assert.equal(p,bytes.length)
console.log(600-failures.length,'/ 600',failures.slice(0,2))
assert.equal(failures.length,0)
