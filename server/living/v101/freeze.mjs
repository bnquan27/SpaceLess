import {createHash} from 'node:crypto'
import {readFileSync as read,writeFileSync as write} from 'node:fs'
import assert from 'node:assert/strict'
const paths=['../model.mjs','../draft.mjs','../service.mjs','../meal.mjs','../deadlines.mjs','../worker.mjs','../meals/context.mjs',
  '../target/encoder.wasm','../target/heads101.wasm','../target/meal.json','../target/patterns.json',
  'worker.mjs','features.mjs','policy.mjs','predict.mjs','heads.rs','training.json','dev.json','dev.gz','data.mjs','train.py','families.txt']
const digest=p=>createHash('sha256').update(/\.wasm$|\.gz$/.test(p)?read(p):read(p,'utf8').replaceAll('\r\n','\n')).digest('hex')
const hashes=Object.fromEntries(paths.map(p=>[p,digest(p)]))
if(process.argv[2]==='--freeze')write('frozen.json',JSON.stringify(hashes,null,2)+'\n',{flag:'wx'})
assert.deepEqual(hashes,JSON.parse(read('frozen.json')))
