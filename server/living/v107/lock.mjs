import {createHash} from 'node:crypto'
import {readFileSync as read,writeFileSync as write} from 'node:fs'
import assert from 'node:assert/strict'
export function lock(file,paths,create){
  const hashes=Object.fromEntries(paths.map(p=>[p,createHash('sha256').update(/\.(gz|wasm)$/.test(p)?read(p):read(p,'utf8').replaceAll('\r\n','\n')).digest('hex')]))
  if(create)write(file,JSON.stringify(hashes,null,2)+'\n',{flag:'wx'})
  assert.deepEqual(hashes,JSON.parse(read(file)))
}
for(const version of ['v102','v103','v104','v105','v106']){
  const prior=JSON.parse(read('../'+version+'/frozen.json'))
  for(const [path,expected] of Object.entries(prior)){
    const p='../'+version+'/'+path
    const data=/\.(gz|wasm)$/.test(p)?read(p):read(p,'utf8').replaceAll('\r\n','\n')
    assert.equal(createHash('sha256').update(data).digest('hex'),expected,p)
  }
}
lock('frozen.json',['../v106/frozen.json','worker.mjs','decision.mjs','session.mjs','lock.mjs','verify.mjs','pairs7.json','pairs7.gz','train.mjs','role.json'],process.argv.includes('--freeze'))
