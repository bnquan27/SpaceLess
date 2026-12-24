import {createHash} from 'node:crypto'
import {readFileSync as read,writeFileSync as write} from 'node:fs'
import assert from 'node:assert/strict'
export function lock(file,paths,create){
  const hashes=Object.fromEntries(paths.map(p=>[p,createHash('sha256').update(/\.(gz|wasm)$/.test(p)?read(p):read(p,'utf8').replaceAll('\r\n','\n')).digest('hex')]))
  if(create)write(file,JSON.stringify(hashes,null,2)+'\n',{flag:'wx'})
  assert.deepEqual(hashes,JSON.parse(read(file)))
}
for(const version of ['v102','v103']){
  const prior=JSON.parse(read('../'+version+'/frozen.json'))
  for(const [path,expected] of Object.entries(prior)){
    const p='../'+version+'/'+path
    const data=/\.(gz|wasm)$/.test(p)?read(p):read(p,'utf8').replaceAll('\r\n','\n')
    assert.equal(createHash('sha256').update(data).digest('hex'),expected,p)
  }
}
lock('frozen.json',['../v103/frozen.json','worker.mjs','decision.mjs','units.mjs','session.mjs','recovery.json','train.py','lock.mjs'],process.argv.includes('--freeze'))
