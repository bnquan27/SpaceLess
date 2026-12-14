import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {resolve} from 'node:path'
import {once} from 'node:events'
import {stat,mkdir} from 'node:fs/promises'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
const dir=resolve('docs/qa/gpui')
await mkdir(dir,{recursive:true})
let ready=false,probes=0
const server=createServer((req,res)=>{
  probes++
  res.writeHead(ready?200:503,{'content-type':'application/json','connection':'close'})
  res.end(ready?'{"status":"ready"}':'{"error":{"code":"MAINTENANCE"}}')
})
const listen=port=>new Promise(r=>server.listen(port,'127.0.0.1',r))
await listen(0)
const port=server.address().port
const start=Date.now()
function run(keys,end){
  const child=spawn(resolve('desktop/target/debug/spaceless.exe'),[],{
    env:{...process.env,USERNAME:'Startup80',SPACELESS_QA_SCALE:'100',
      SPACELESS_DESKTOP_LOCAL_API:'http://127.0.0.1:'+port+'/api/v1',
      SPACELESS_QA_DATA:resolve('desktop/target/qa-startup-'+start),
      SPACELESS_SCREENSHOT:resolve(dir,'std80-'+end+'.png'),SPACELESS_QA_KEYS:keys},stdio:['ignore','ignore','inherit']})
  return once(child,'exit')
}
async function check(name){
  while(Date.now()-start<60000){
    if((await stat(resolve(dir,'std80-'+name+'.png')).catch(()=>null))?.mtimeMs>=start)return
    await wait(80)
  }
  throw Error(name)
}
try{
  const done=run('sleep:2800 shot:std80-maint sleep:1200 click:693,460 sleep:4000 shot:std80-down sleep:1200 click:693,460 sleep:2800','ready')
  await check('maint')
  await new Promise(r=>server.close(r))
  await check('down')
  ready=true
  await listen(port)
  assert.equal((await done)[0],0)
  assert(probes>=2)
  await new Promise(r=>server.close(r))
  const exit=run('sleep:4600 shot:std80-exit sleep:500 click:810,460 sleep:2500','unexpected')
  assert.equal((await exit)[0],0)
  await check('exit')
  assert(!((await stat(resolve(dir,'std80-unexpected.png')).catch(()=>null))?.mtimeMs>=start))
  console.log('PASS 503, closed TCP port, retry and exit')
}finally{server.close()}
