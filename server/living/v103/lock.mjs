import {createHash} from 'node:crypto'
import {readFileSync as read,writeFileSync as write} from 'node:fs'
import assert from 'node:assert/strict'
export function lock(file,paths,create){
  const hashes=Object.fromEntries(paths.map(p=>[p,createHash('sha256').update(/\.(gz|wasm)$/.test(p)?read(p):read(p,'utf8').replaceAll('\r\n','\n')).digest('hex')]))
  if(create)write(file,JSON.stringify(hashes,null,2)+'\n',{flag:'wx'})
  assert.deepEqual(hashes,JSON.parse(read(file)))
}
const prior=JSON.parse(read('../v102/frozen.json'))
const reference=Object.fromEntries(Object.entries(prior).map(([k,v])=>['../v102/'+k,v]))
for(const [p,v] of Object.entries(reference)){
  const data=/\.(gz|wasm)$/.test(p)?read(p):read(p,'utf8').replaceAll('\r\n','\n')
  assert.equal(createHash('sha256').update(data).digest('hex'),v,p)
}
lock('frozen.json',['../v102/frozen.json','worker.mjs','decision.mjs','extract.mjs','session.mjs','weights.json','train.py','lock.mjs'],process.argv.includes('--freeze'))
