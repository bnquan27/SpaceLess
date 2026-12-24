import {createHash} from 'node:crypto'
import {readFileSync as read,writeFileSync as write} from 'node:fs'
import assert from 'node:assert/strict'
export function lock(file,paths,create){
  const hashes=Object.fromEntries(paths.map(p=>[p,createHash('sha256').update(/\.(gz|wasm)$/.test(p)?read(p):read(p,'utf8').replaceAll('\r\n','\n')).digest('hex')]))
  if(create)write(file,JSON.stringify(hashes,null,2)+'\n',{flag:'wx'})
  assert.deepEqual(hashes,JSON.parse(read(file)))
}
lock('frozen.json',[
  'worker.mjs','decision.mjs','slots.mjs','network.mjs','calibration.json','intent.json','spans.json',
  'baselines.mjs','fixture.mjs','session.mjs','calibrate.mjs','intent.py','train.py',
  '../target/heads101.wasm','../target/encoder.wasm','../target/patterns.json','../target/meal.json',
  '../worker.mjs','../service.mjs','../draft.mjs','../model.mjs','../deadlines.mjs','../meal.mjs','../meals/context.mjs',
  '../v101/predict.mjs','../v101/policy.mjs','../v101/training.json','../v101/features.mjs','../v101/cache.mjs',
  '../v101/frozen.json','../audit400/frozen.json','../../../desktop/src/workspace/chat/consent.rs'
],process.argv.includes('--freeze'))
