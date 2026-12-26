import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {resolve,join} from 'node:path'
import {mkdirSync,mkdtempSync,writeFileSync,rmSync,readFileSync} from 'node:fs'

export async function verifyRooms({api,account,request}) {
  const a=await account({full_name:'Minh An'})
  const call=async (user,path,method='GET',body,status=200)=>(await request(method,path,{token:user.token,body,status})).body
  await call(a,'/channels','POST',{channel_name:'Studio'},201)
  mkdirSync('docs/qa/verify',{recursive:true})
  const dir=mkdtempSync(resolve('docs/qa/verify/auth-'))
  console.log(dir)
  async function drive(user,actions,name,extra={},origin=api) {
    const binary=resolve('desktop/target/debug/spaceless.exe')
    assert(readFileSync(binary).includes('SPACELESS_QA_KEYS'))
    assert.equal((await fetch(new URL('/api/v1/status',api))).status,200)
    const data=mkdtempSync(resolve('desktop/target/verify-'))
    try {
      const env={...process.env}
      for(const k of Object.keys(env)) if(/^SPACELESS_/i.test(k)) delete env[k]
      const keys='sleep:1800 ctrl-a type:'+user.username+' tab type:'+user.password+' enter sleep:3000 shot:'+name+'-home '+actions+' sleep:700'
      const child=spawn(binary,[],{stdio:'inherit',timeout:180000,env:{...env,
        USERNAME:'verify-'+process.pid+name,SPACELESS_QA_SCALE:'100',SPACELESS_QA_DATA:data,
        SPACELESS_DESKTOP_LOCAL_API:new URL('/api/v1',origin).href,SPACELESS_QA_DEVICES:'440',
        SPACELESS_SCREENSHOT:join(dir,name+'-end.png'),SPACELESS_QA_KEYS:keys,...extra}})
      const [exit]=await once(child,'exit')
      writeFileSync(join(dir,name+'.json'),JSON.stringify({actions,exit,pid:child.pid,data}))
      assert.equal(exit,0)
      for(const shot of [...keys.matchAll(/shot:([\w-]+)/g)].map(m=>m[1]).concat(name+'-end'))
        assert.equal(readFileSync(join(dir,shot+'.png')).toString('ascii',1,4),'PNG')
    } finally {rmSync(data,{recursive:true})}
  }
  async function mochi(){
    const {createServer,request}=await import('node:http')
    let starts=0
    const proxy=createServer((req,res)=>{
      if(req.url==='/api/v1/assistant/token'){
        starts++
        req.resume()
        setTimeout(()=>res.writeHead(503,{'content-type':'application/json'}).end('{}'),4500).unref()
        return
      }
      const upstream=request(new URL(api).origin+req.url,{method:req.method,headers:{...req.headers,host:new URL(api).host}},reply=>{
        res.writeHead(reply.statusCode,reply.headers)
        reply.pipe(res)
      })
      upstream.on('error',()=>res.destroy())
      req.pipe(upstream)
    })
    try {
      proxy.listen(0,'127.0.0.1')
      await once(proxy,'listening')
      const origin='http://127.0.0.1:'+proxy.address().port
      assert.equal((await fetch(origin+'/api/v1/status')).status,200)
      await drive(a,'click:1064,670 sleep:600 shot:hidden','hide',{},origin)
      assert.equal(starts,0)
      await drive(a,'click:1027,680 sleep:700 shot:expanded click:584,40 sleep:600 shot:compact sleep:4200 shot:unavailable','mochi',{},origin)
      assert.equal(starts,1)
      writeFileSync(join(dir,'mochi-starts.json'),JSON.stringify({starts}))
    } finally {
      proxy.close()
      proxy.closeAllConnections()
    }
  }
  await mochi()
}
