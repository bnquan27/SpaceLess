import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {resolve,join} from 'node:path'
import {mkdirSync,mkdtempSync,writeFileSync,rmSync,readFileSync} from 'node:fs'

export async function verifyRooms({api,account,request,uploadSigned,query}) {
  const a=await account({full_name:'Minh An'}), b=await account({full_name:'Thanh Binh'})
  const call=async (user,path,method='GET',body,status=200)=>(await request(method,path,{token:user.token,body,status})).body
  if (process.env.VERIFY_FLOW!=='discovery') {
    await call(a,'/discovery/preferences','PUT',{topics:['Công nghệ']})
    await call(b,'/discovery/preferences','PUT',{topics:[]})
  }
  const {channel}=await call(a,'/channels','POST',{channel_name:'Studio'},201)
  const path='/channels/'+channel.channel_id
  await call(a,path,'PATCH',{join_mode:'PUBLIC_LINK'})
  await call(b,'/channel-links/'+channel.invite_code+'/join','POST')
  for (const [room_name,type] of [['Tài liệu','TEXT'],['Học nhóm','VOICE']])
    await call(a,path+'/rooms','POST',{room_name,type,is_private:false},201)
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
        USERNAME:'verify-'+process.pid+name,SPACELESS_QA_DATA:data,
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
      await drive(a,'click:45,710 sleep:500 click:76,571 sleep:650 shot:profile click:168,235 sleep:600 shot:display click:375,174 sleep:500 shot:unchecked click:945,67 sleep:600 shot:hidden','hide',{},origin)
      assert.equal(starts,0)
      await drive(a,'click:45,574 sleep:700 shot:compact click:696,35 sleep:500 shot:expanded click:649,35 sleep:500 shot:settings sleep:4000 shot:unavailable','mochi',{},origin)
      assert.equal(starts,1)
      writeFileSync(join(dir,'mochi-starts.json'),JSON.stringify({starts}))
    } finally {
      proxy.close()
      proxy.closeAllConnections()
    }
  }
  async function media(){
    const room=(await call(a,'/bootstrap')).rooms.find(r=>r.room_name==='Tài liệu')
    const url='/rooms/'+room.room_id
    const image=readFileSync('desktop/fixtures/poster.png')
    const grant=await call(b,url+'/uploads/presign','POST',{file_name:'poster.png',mime_type:'image/png',file_size_bytes:image.length})
    assert.equal((await uploadSigned(grant,image)).status,200)
    await call(b,url+'/messages','POST',{client_id:'preview-image',content:'',upload_ids:[grant.upload_id]},201)
    await drive(a,'ctrl-k sleep:500 type:tai sleep:500 enter sleep:2000 shot:room click:515,480 sleep:1000 shot:image escape sleep:650 click:450,692 type:https%3A%2F%2Fexample.org%2Fvideo enter sleep:4100 shot:link click:485,592 sleep:3200 shot:video sleep:1500 shot:later escape sleep:750 shot:dismissed click:480,518 sleep:900 shot:visit escape sleep:700 click:462,692 type:https%3A%2F%2Fexample.org%2Fbroken enter sleep:2600 shot:ordinary click:490,618 sleep:1150 shot:browser','media')
    const messages=(await call(b,url+'/messages')).items
    assert(messages.some(m=>m.content==='https://example.org/broken'))
    assert(messages.some(m=>m.content==='https://example.org/video'))
    writeFileSync(join(dir,'history.json'),JSON.stringify(messages.map(m=>({id:m.message_id,content:m.content}))))
  }
  async function callPeers(){
    const title='SpaceLess QA '+process.pid
    const script=`
Add-Type -AssemblyName System.Windows.Forms
$decoy=New-Object Windows.Forms.Form
$decoy.Show()
$decoy.Close()
$form=New-Object Windows.Forms.Form
$form.Text='${title}'
$form.Size=New-Object Drawing.Size(900,600)
$form.BackColor=[Drawing.Color]::Purple
$timer=New-Object Windows.Forms.Timer
$timer.Interval=700
$timer.Add_Tick({$form.BackColor=[Drawing.Color]::FromArgb(175,(($form.BackColor.G+39)%230),120)})
$timer.Start()
[Windows.Forms.Application]::Run($form)`
    const window=spawn('powershell.exe',['-NoProfile','-Sta','-NonInteractive','-Command',script],{windowsHide:true,stdio:'inherit'})
    try {
      const fixture={SPACELESS_QA_CAPTURE_WINDOW:title,SPACELESS_QA_CAPTURE_PID:String(window.pid)}
      const join='ctrl-k sleep:500 type:nhom sleep:500 enter sleep:7500 '
      const leave=' ctrl-shift-l sleep:1600'
      const first=join+'shot:joined click:544,745 sleep:2100 shot:picker click:310,260 sleep:700 click:649,380 sleep:500 click:839,450 sleep:9000 shot:live sleep:7500 click:544,745 sleep:3200 shot:stopped click:944,33 sleep:1700 shot:board drag:420,600,740 sleep:1500 shot:drawn sleep:10000'+leave
      const second=join+'shot:peer sleep:15500 shot:watch sleep:1100 shot:motion sleep:14000 shot:guestStopped sleep:1000 shot:invited click:944,33 sleep:1900 shot:received sleep:4200'+leave
      const results=await Promise.allSettled([drive(a,first,'host',fixture),drive(b,second,'guest',fixture)])
      for(const r of results) if(r.status==='rejected') throw r.reason
    } finally {window.kill()}
  }
  async function social(){
    const profile='click:45,710 sleep:500 click:76,571 sleep:700 shot:profile click:480,366 ctrl-a type:Quan%20QA sleep:400 click:416,659 sleep:1200 shot:saved click:945,67 sleep:500'
    const discover='click:45,626 sleep:900 shot:discover sleep:500 shot:feed click:205,103 sleep:1300 shot:suggestions click:995,175 sleep:1200 shot:removed click:225,158 sleep:1200 shot:restored click:930,175 sleep:1200 shot:invite'
    await drive(a,profile+' '+discover,'sender')
    const state=await call(a,'/bootstrap')
    const prefs=await call(a,'/discovery/preferences')
    assert.equal(state.profile.full_name,'Quan QA')
    assert(prefs.topics.includes('Công nghệ'))
    assert.equal(state.friend_requests.length,1,'expected one outgoing request after invite')
    assert.equal(state.friend_requests[0].user.user_id,b.id)
    await drive(b,'click:370,160 sleep:850 shot:requests click:652,257 sleep:1300 shot:accepted click:157,161 sleep:650 shot:friends','recipient')
    assert.deepEqual((await call(a,'/bootstrap')).friends.map(friend=>friend.user_id),[b.id])
    await drive(b,'click:652,216 sleep:750 shot:card click:437,326 sleep:650 shot:options up sleep:450 shot:choice enter sleep:650 shot:confirm tab enter sleep:1300 shot:blocked','block')
    const end=await call(b,'/bootstrap')
    writeFileSync(join(dir,'social.json'),JSON.stringify({name:state.profile.full_name,topics:prefs.topics,requests:state.friend_requests.length,blocks:end.blocks,friends:end.friends}))
    assert.deepEqual(end.blocks,[a.id])
    assert.equal(end.friends.length,0)
  }
  async function discovery(){
    const members=[b,await account({full_name:'Mai Linh'}),await account({full_name:'An Khoa'})]
    const {channel:c}=await call(b,'/channels','POST',{channel_name:'Rust Viet Nam'},201)
    const id=c.channel_id, base='/channels/'+id
    await call(b,base,'PATCH',{join_mode:'PUBLIC_LINK',description:'Cùng học Rust và GPUI'})
    for(const member of members.slice(1)) await call(member,'/channel-links/'+c.invite_code+'/join','POST')
    const config={enabled:true,topics:['Công nghệ'],tags:['rust','gpui']}
    await call(b,base+'/discovery','PUT',config,409)
    await query("UPDATE channels SET created_at=now()-interval '25 hours' WHERE id=$1",[id])
    assert.equal((await call(a,'/discovery/feed')).items.length,0)
    const samples=[]
    for(const [channel_name,description] of [['Góc lập trình','Cùng thảo luận về lập trình và chia sẻ những dự án nhỏ.'],['Thiết kế ứng dụng','Từ ý tưởng đến trải nghiệm trên máy tính.']]){
      const {channel:q}=await call(b,'/channels','POST',{channel_name},201)
      const url='/channels/'+q.channel_id
      await call(b,url,'PATCH',{join_mode:'PUBLIC_LINK',description})
      for(const member of members.slice(1)) await call(member,'/channel-links/'+q.invite_code+'/join','POST')
      await query("UPDATE channels SET created_at=now()-interval '25 hours' WHERE id=$1",[q.channel_id])
      await call(b,url+'/discovery','PUT',config)
      samples.push(q.channel_id)
    }
    const extra=await account({full_name:'Hà My'})
    await call(extra,'/channel-links/'+c.invite_code+'/join','POST')
    const bytes=readFileSync('desktop/fixtures/poster.png')
    for(const purpose of ['BACKGROUND','ICON']){
      const grant=await call(b,base+'/images/uploads/presign','POST',{purpose,file_name:'poster.png',mime_type:'image/png',file_size_bytes:bytes.length})
      assert.equal((await uploadSigned(grant,bytes)).status,200)
      await call(b,base,'PATCH',{[purpose.toLowerCase()+'_upload_id']:grant.upload_id})
    }
    await call(b,base+'/discovery','PUT',config)
    const before=await call(a,'/discovery/feed')
    assert.deepEqual(new Set(before.items.map(i=>i.id)),new Set([id,...samples]))
    const steps='click:728,215 sleep:400 shot:interests click:761,450 sleep:2800 shot:published click:343,569 sleep:1800 shot:preview click:175,574 sleep:2600 shot:joined'
    await drive(a,steps,'viewer')
    const {rows}=await query(`SELECT d.user_id,d.channel_id,p.topics,d.shown IS NOT NULL AS shown,
      d.preview,d.joined IS NOT NULL AS joined,d.via_feed,
      EXISTS(SELECT FROM channel_members m WHERE m.user_id=d.user_id AND m.channel_id=d.channel_id) AS member
      FROM discovery_daily d JOIN discovery_preferences p USING(user_id) WHERE d.user_id=$1 AND d.channel_id=$2`,[a.id,id])
    const after=(await call(a,'/discovery/feed')).items.map(i=>i.id)
    const people=(await call(a,'/discovery/people')).items
    writeFileSync(join(dir,'discovery.json'),JSON.stringify({before:before.items.map(({id,name,members})=>({id,name,members})),rows,after,people},null,2))
    assert.deepEqual(rows,[{user_id:a.id,channel_id:id,topics:['Công nghệ'],shown:true,preview:true,joined:true,via_feed:true,member:true}])
    assert.deepEqual(new Set(after),new Set(samples))
    assert.deepEqual((await call(a,'/discovery/popular')).items.map(i=>i.members),[3,3])
    await drive(a,'click:45,626 sleep:1900 shot:grid','returning')
    assert.equal(people[0].id,b.id)
    assert.equal(people[0].shared,2)
  }
  async function listing(){
    const third=await account({full_name:'Hà My'})
    await call(third,'/channel-links/'+channel.invite_code+'/join','POST')
    await call(a,path,'PATCH',{description:'Cùng học Rust'})
    await query("UPDATE channels SET created_at=now()-interval '25 hours' WHERE id=$1",[channel.channel_id])
    const settings=path+'/discovery', tags=['gpui','rust']
    await call(a,settings,'PUT',{enabled:true,topics:['Âm nhạc','Công nghệ','Trò chơi'],tags})
    const open='click:436,598 sleep:1100'
    await drive(a,'click:40,205 sleep:600 click:177,36 sleep:600 shot:menu click:202,259 sleep:800 shot:manage '+open+' shot:listing click:204,275 sleep:400 click:205,324 sleep:400 click:169,572 sleep:1400 shot:saved click:663,117 sleep:900 shot:back '+open+' shot:reopened click:169,572 sleep:1200','owner')
    const saved=await call(a,settings)
    assert.equal(saved.enabled,true)
    assert.deepEqual(saved.topics,['Công nghệ','Học tập','Âm nhạc'])
    assert.deepEqual(saved.tags,tags)
  }
  if(process.env.VERIFY_FLOW==='listing') await listing()
  else if(process.env.VERIFY_FLOW==='mochi') await mochi()
  else if(process.env.VERIFY_FLOW==='discovery') await discovery()
  else if(process.env.VERIFY_FLOW==='social') await social()
  else if(process.env.VERIFY_FLOW==='media') await media()
  else if(process.env.VERIFY_FLOW==='call') await callPeers()
  else throw Error('unknown flow')
}
