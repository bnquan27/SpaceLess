import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import path from 'node:path'
const base=fs.mkdtempSync('../target/replay108-')
const living=path.join(base,'server/living')
fs.mkdirSync(living,{recursive:true})
for(const version of ['meals','v101','v102','v103','v104','v105','v106','v107','v108','target']){
  const dir=path.join(living,version)
  fs.mkdirSync(dir)
  for(const f of fs.readdirSync('../'+version)){
    if(version==='target'?!['meal.json','heads101.wasm','encoder.wasm','patterns.json'].includes(f):!/\.(mjs|json|sha256|gz|py|txt)$/.test(f))continue
    fs.copyFileSync('../'+version+'/'+f,path.join(dir,f))
  }
}
for(const f of fs.readdirSync('..'))if(f.endsWith('.mjs'))fs.copyFileSync('../'+f,path.join(living,f))
for(const name of Object.keys(JSON.parse(fs.readFileSync('../v102/frozen.json')))){
  if(!name.includes('desktop/')){
    const dest=path.join(living,'v102',name)
    if(!fs.existsSync(dest)){
      fs.mkdirSync(path.dirname(dest),{recursive:true})
      fs.copyFileSync(path.join('../v102',name),dest)
    }
    continue
  }
  const file=name.slice(name.indexOf('desktop/'))
  fs.mkdirSync(path.dirname(path.join(base,file)),{recursive:true})
  fs.writeFileSync(path.join(base,file),fs.readFileSync('../v108.1/consent-617603c.rs'))
}
const cwd=path.join(living,'v108')
execFileSync(process.execPath,['evaluate.mjs'],{cwd,stdio:'inherit'})
for(const f of ['results.jsonl','summary.json'])fs.copyFileSync(path.join(cwd,f),f)
