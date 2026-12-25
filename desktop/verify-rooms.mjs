import {createServer as tlsServer} from 'node:tls'
import {connect} from 'node:net'
import {createServer, request as forward} from 'node:http'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { mkdir, stat, readFile, appendFile, unlink } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'

async function verifyLinks({api, account, request}) {
  const reader = await account({full_name:'Minh An'})
  const post = async (path,body,status=201) => (await request('POST',path,{token:reader.token,body,status})).body
  const {channel} = await post('/channels',{channel_name:'Lớp học'})
  const url = 'https://rust-lang.org/'
  const broken = 'https://example.org/broken'
  if (process.argv.includes('--links')) {
    const preview = await post('/link-previews',{url},200)
    assert.equal(preview.status,'unverified',JSON.stringify(preview))
    assert.match(preview.title,/Rust/)
    assert.ok(preview.description)
    assert.equal((await post('/link-previews',{url:broken},200)).status,'unavailable')
  }
  for (const [room_name,links] of [['Tài liệu',[url,broken]],['Chờ tải',['https://example.org/slow']],['Nội bộ dự án',[]]]) {
    const {room_id} = await post('/channels/'+channel.channel_id+'/rooms',{room_name,type:'TEXT',is_private:!links.length})
    for (const [i,content] of links.entries()) await post('/rooms/'+room_id+'/messages',{client_id:'fixture-'+room_id+'-'+i,content})
  }
  const dir = resolve('docs/qa/gpui')
  await mkdir(dir,{recursive:true})
  const open = name => ' ctrl-k sleep:400 type:'+name+' sleep:400 enter '
  if (process.argv.includes('--compact')) {
    for (const scale of ['100','125','150']) {
      const keys = 'sleep:3000 ctrl-a type:'+reader.username+' tab type:'+reader.password+' enter sleep:3500'+
        open('noi')+'sleep:1600 click:710,34 sleep:1000 escape sleep:900 quit'
      const env = {...process.env,USERNAME:'Compact'+scale,SPACELESS_QA_SCALE:scale,SPACELESS_QA_ROOM:'Nội bộ dự án',
        SPACELESS_QA_DATA:resolve('desktop/target/compact-'+Date.now()),
        SPACELESS_DESKTOP_LOCAL_API:new URL('/api/v1',api).href,SPACELESS_QA_KEYS:keys}
      delete env.SPACELESS_SCREENSHOT
      const child = spawn(resolve('desktop/target/debug/spaceless.exe'),['--small'],{
        env,stdio:['ignore','ignore','pipe'],timeout:45000})
      let log = ''
      child.stderr.setEncoding('utf8').on('data',chunk=>{ log+=chunk })
      assert.equal((await once(child,'close'))[0],0,log.slice(-500))
      const states = []
      for (const row of log.split(/\r?\n/).filter(line=>line.startsWith('ROOM_LAYOUT '))) {
        const [,width,height,dpi,shown,available,needed] = row.split(' ')
        if (dpi*100!==Number(scale)) continue
        if (shown !== states.at(-1)) console.log(row)
        assert.ok(Math.abs(width-760)<1 && Math.abs(height-700)<1,row)
        assert.ok(Number(available)>=Number(needed),row)
        if (shown !== states.at(-1)) states.push(shown)
      }
      assert.deepEqual(states,['false','true','false'])
    }
    return
  }
  for (const [scale,max,x] of (process.argv.includes('--layout') ?
    [['100',false,1020],['125',false,1020],['100',true,1640],['125',true,1640],['150',true,1640]] : [['100',false,1020]])) {
    const prefix = (max?'max':'std')+'29-'+scale
    const start = Date.now()
    const end = resolve(dir,prefix+'-members.png')
    const keys = 'sleep:3000 ctrl-a type:'+reader.username+' tab type:'+reader.password+' enter sleep:3400'+
      (process.argv.includes('--links') ? open('tai')+'sleep:5400 shot:std89-meta'+open('cho')+'sleep:600 shot:std89-loading' : '')+
      open('noi')+'sleep:3700 shot:'+prefix+'-room click:'+x+',35 sleep:900'
    const child = spawn(resolve('desktop/target/debug/spaceless.exe'),max?['--maximized']:[],{
      env:{...process.env,USERNAME:prefix,SPACELESS_QA_SCALE:scale,SPACELESS_QA_DATA:resolve('desktop/target/'+prefix+'-'+start),
        SPACELESS_DESKTOP_LOCAL_API:new URL('/api/v1',api).href,SPACELESS_SCREENSHOT:end,SPACELESS_QA_KEYS:keys},
      stdio:['ignore','ignore','inherit']})
    assert.equal((await once(child,'exit'))[0],0)
    assert.ok((await stat(end)).mtimeMs>=start)
  }
}

export async function verifyRooms({api, account, request, connect: openSocket, uploadSigned, query, providerLines}) {
  if (process.argv.includes('--message-actions-ui')) {
    const reader=await account({full_name:'QA Reader'})
    const peer=await account({full_name:'QA Writer'})
    const {body:{channel}}=await request('POST','/channels',{token:reader.token,body:{channel_name:'Message QA'},status:201})
    await request('POST','/channel-links/'+channel.invite_code+'/join',{token:peer.token})
    const room=async name=>(await request('POST','/channels/'+channel.channel_id+'/rooms',{token:reader.token,body:{room_name:name,type:'TEXT',is_private:false},status:201})).body.room_id
    const replyRoom=await room('ReplyQA')
    const editRoom=await room('EditQA')
    const messagePath=id=>'/rooms/'+id+'/messages'
    const original=(await request('POST',messagePath(replyRoom),{token:peer.token,body:{client_id:'qa-reply-original',content:'NeedleOriginal'},status:201})).body
    const own=(await request('POST',messagePath(editRoom),{token:reader.token,body:{client_id:'qa-edit-original',content:'BeforeEdit'},status:201})).body
    const start=Date.now(),dir=resolve('docs/qa/gpui')
    await mkdir(dir,{recursive:true})
    const shot=name=>' shot:dec25-actions-'+name+' '
    const open=name=>' ctrl-k sleep:400 type:'+name+' sleep:400 enter sleep:2000 '
    const menu='f6 sleep:300 enter sleep:650 '
    const keys='sleep:3000 ctrl-a type:'+reader.username+' tab type:'+reader.password+' enter sleep:3500'+open('replyqa')+
      menu+shot('reply-menu')+'click:965,455 sleep:650'+shot('reply-compose')+'type:ReplyQA enter sleep:1600'+shot('replied')+
      'ctrl-f sleep:600 type:NeedleOriginal sleep:1200'+shot('search')+'enter sleep:750'+shot('search-hit')+'escape'+open('editqa')+
      menu+shot('edit-menu')+'click:965,493 sleep:700'+shot('edit-compose')+'ctrl-a type:EditedQA enter sleep:1800'+shot('edited')+
      menu+'click:965,535 sleep:650'+shot('react-picker')+'enter sleep:1300'+shot('reacted')
    const data=resolve('desktop/target/actions-'+start)
    const env={...process.env,USERNAME:'ActionsQA'+start,SPACELESS_QA_DATA:data,SPACELESS_QA_SCALE:'100',
      SPACELESS_DESKTOP_LOCAL_API:new URL('/api/v1',api).href,SPACELESS_SCREENSHOT:resolve(dir,'dec25-actions-end.png'),SPACELESS_QA_KEYS:keys}
    delete env.SPACELESS_QA_KEEP
    const app=spawn(resolve('desktop/target/debug/spaceless.exe'),[],{env,timeout:55000,stdio:['ignore','ignore','inherit']})
    assert.equal((await once(app,'exit'))[0],0)
    const replies=(await request('GET',messagePath(replyRoom),{token:reader.token})).body.items
    assert.equal(replies.length,2)
    assert.equal(replies.find(m=>m.content==='ReplyQA')?.reply_context?.message_id,original.message_id)
    const items=(await request('GET',messagePath(editRoom),{token:reader.token})).body.items
    assert.equal(items.length,1)
    assert.equal(items[0].message_id,own.message_id)
    assert.equal(items[0].content,'EditedQA')
    assert.ok(items[0].time_edited)
    assert.equal(Object.values(items[0].reaction_counts||{}).reduce((n,v)=>n+v,0),1)
    console.log('PASS native reply, edit and reaction; search screenshots captured')
    return
  }
  if (process.argv.includes('--dm-ui')) {
    const reader = await account({full_name:'Minh An'})
    const peer = await account({full_name:'QA Peer'})
    const {body:pending} = await request('POST','/friends/requests',{token:peer.token,body:{target_user_id:reader.id},status:201})
    await request('PATCH','/friends/requests/'+pending.request_id,{token:reader.token,body:{decision:'ACCEPT'}})
    const {body:dm} = await request('POST','/dms',{token:peer.token,body:{target_user_id:reader.id},status:201})
    const messages = '/rooms/'+dm.room_id+'/messages'
    const bytes = Buffer.from('Attachment-only DM fixture')
    const {body:grant} = await request('POST','/rooms/'+dm.room_id+'/uploads/presign',{token:peer.token,body:{file_name:'qa-dm.txt',mime_type:'text/plain',file_size_bytes:bytes.length}})
    assert.equal((await uploadSigned(grant,bytes)).status,200)
    const {body:first} = await request('POST',messages,{token:peer.token,body:{client_id:'qa-dm-fixture',content:'',upload_ids:[grant.upload_id]},status:201})
    const start = Date.now()
    const dir = resolve('docs/qa/gpui')
    await mkdir(dir,{recursive:true})
    const shot = name=>resolve(dir,'dec25-dm-'+name+'.png')
    const keys = 'sleep:3000 ctrl-a type:'+reader.username+' tab type:'+reader.password+
      ' enter sleep:3500 shot:dec25-dm-preview ctrl-k sleep:500 type:peer sleep:500 enter sleep:2000 shot:dec25-dm-open '+
      ' type:HelloDM enter sleep:2600 shot:dec25-dm-sent sleep:3100 shot:dec25-dm-revoked type:ShouldNotSend enter sleep:1600'
    const env = {...process.env,USERNAME:'DmQA'+start,SPACELESS_QA_SCALE:'100',SPACELESS_QA_DATA:resolve('desktop/target/dm-'+start),
      SPACELESS_DESKTOP_LOCAL_API:new URL('/api/v1',api).href,SPACELESS_SCREENSHOT:shot('end'),SPACELESS_QA_KEYS:keys}
    delete env.SPACELESS_QA_KEEP
    const app = spawn(resolve('desktop/target/debug/spaceless.exe'),[],{env,timeout:45000,stdio:['ignore','ignore','inherit']})
    const done = once(app,'exit')
    try {
      while(app.exitCode===null && app.signalCode===null && Date.now()-start<35000){
        if((await stat(shot('sent')).catch(()=>null))?.mtimeMs>=start)break
        await wait(100)
      }
      assert.ok((await stat(shot('sent'))).mtimeMs>=start)
      const history = (await request('GET',messages,{token:reader.token})).body.items
      assert.equal(history.length,2)
      assert.equal(history.find(m=>m.message_id===first.message_id).attachments[0].file_name,'qa-dm.txt')
      assert.equal(history.find(m=>m.sender_id===reader.id).content,'HelloDM')
      await request('DELETE','/friends/'+peer.id,{token:reader.token,status:204})
      assert.equal((await done)[0],0)
      const snapshot = (await request('GET','/bootstrap',{token:reader.token})).body
      assert.equal(snapshot.dms.find(room=>room.room_id===dm.room_id).is_read_only,true)
      assert.deepEqual((await request('GET',messages,{token:reader.token})).body.items.map(m=>m.message_id),history.map(m=>m.message_id))
      assert.ok((await stat(shot('revoked'))).mtimeMs>=start)
      console.log('PASS GPUI attachment-only DM startup, quick search, send and read-only after unfriend')
    } finally { if(app.exitCode===null)app.kill() }
    return
  }
  if (process.argv.includes('--register-ui')) {
    const stamp = Date.now()
    const username = 'qa_register_' + stamp
    const fullName = 'QA Registration'
    const email = username + '@example.invalid'
    const password = 'QaPreview123!'
    const dir = resolve('docs/qa/gpui')
    await mkdir(dir,{recursive:true})
    const fields = [username,fullName,email,'0900000001','01/01/2000',password,password]
    const keys = 'sleep:3000 click:890,602 sleep:900 shot:dec25-register-form ' +
      fields.map(v=>'ctrl-a type:'+encodeURIComponent(v)).join(' tab ') +
      ' shot:dec25-register-filled enter sleep:5500'
    const screenshot = resolve(dir,'dec25-register-connected.png')
    const env = {...process.env,USERNAME:'RegisterQA'+stamp,SPACELESS_QA_SCALE:'100',
      SPACELESS_DESKTOP_LOCAL_API:new URL('/api/v1',api).href,SPACELESS_QA_DATA:resolve('desktop/target/register-'+stamp),
      SPACELESS_SCREENSHOT:screenshot,SPACELESS_QA_KEYS:keys}
    delete env.SPACELESS_QA_KEEP
    const child = spawn(resolve('desktop/target/debug/spaceless.exe'),[],{env,timeout:45000,stdio:['ignore','ignore','inherit']})
    assert.equal((await once(child,'exit'))[0],0)
    const {rows} = await query('SELECT u.username,u.full_name,d.email,d.phone,d.date_of_birth::text AS birth,(SELECT count(*)::int FROM auth_sessions s WHERE s.user_id=u.id) AS sessions FROM users u JOIN user_details d ON d.user_id=u.id WHERE u.username=$1',[username])
    assert.deepEqual(rows,[{username,full_name:fullName,email,phone:'0900000001',birth:'2000-01-01',sessions:1}])
    assert.ok((await stat(screenshot)).mtimeMs>=stamp)
    console.log('PASS GPUI registration and automatic login on the isolated Worker')
    return
  }
  if (process.argv.includes('--spelling')) {
    const reader = await account({full_name:'Minh An'})
    const post = async(path,body)=>(await request('POST',path,{token:reader.token,body,status:201})).body
    const {channel} = await post('/channels',{channel_name:'QA'})
    await post('/channels/'+channel.channel_id+'/rooms',{room_name:'Ghi chú',type:'TEXT',is_private:false})
    const shot = name => ' sleep:850 shot:std134-'+name+' '
    const settings = 'click:45,710 sleep:550 click:76,571 sleep:1000 '
    const keys = 'sleep:3000 ctrl-a type:'+reader.username+' tab type:'+reader.password+
      ' enter sleep:3300 ctrl-k sleep:500 type:ghi sleep:500 enter sleep:2400 type:Thisss%20example%20has%20erorrs.'+
      shot('before')+settings+shot('profile')+'click:170,326'+shot('messages')+
      'click:366,108'+shot('off')+'click:170,240'+shot('language')+'escape'+shot('draft')+
      settings+'click:170,240 sleep:700 click:366,108'+shot('on')+'click:170,326'+shot('shared')+'escape sleep:1000'
    const child = spawn(resolve('desktop/target/debug/spaceless.exe'),[],{
      env:{...process.env,USERNAME:'std134',SPACELESS_QA_DATA:resolve('desktop/target/spell-'+Date.now()),SPACELESS_QA_SCALE:'100',
        SPACELESS_DESKTOP_LOCAL_API:new URL('/api/v1',api).href,SPACELESS_SCREENSHOT:resolve('docs/qa/gpui/std134-end.png'),SPACELESS_QA_KEYS:keys},
      timeout:60000,stdio:['ignore','ignore','inherit']})
    assert.equal((await once(child,'exit'))[0],0)
    // Check the red underline in the draft at 100% scale with the Windows English dictionary.
    const pixels = spawn('powershell.exe',['-NoProfile','-Command',`
Add-Type -AssemblyName System.Drawing
foreach ($name in 'before','draft','end') {
$b=[Drawing.Bitmap]::new((Resolve-Path "docs/qa/gpui/std134-$name.png").Path)
$count=0
foreach($x in 365..565){foreach($y in 680..715){$p=$b.GetPixel($x,$y); if($p.R -gt $p.G+110 -and $p.R -gt $p.B+110){$count++}}}
$b.Dispose()
if (($name -eq 'draft') -ne ($count -eq 0)) { throw "Unexpected underline in $name" }
Write-Output "$name $count"
}
    `],{windowsHide:true,stdio:'inherit'})
    assert.equal((await once(pixels,'exit'))[0],0)
    return
  }
  if (process.argv.includes('--browser')) {
    const reader=await account({full_name:'Minh An'})
    const {token}=reader
    const post=async(path,body)=>(await request('POST',path,{token,body,status:201})).body
    const {channel}=await post('/channels',{channel_name:'QA'})
    const marker='gpui-'+Date.now()
    // Chromium resolves *.localhost locally. Stop after ClientHello without installing a test CA.
    const hostname = marker + '.localhost'
    let received=false, hello=false
    const tls = tlsServer({
      SNICallback(name, done) {
        if (name === hostname) hello = true
        done(new Error('End of browser navigation probe'))
      },
      handshakeTimeout: 3000
    })
    const local=createServer((req,res)=>{
      if (req.url!=='/'+marker) return res.writeHead(404).end()
      received=req.headers['sec-fetch-mode']==='navigate'
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'})
      res.end('<title>SpaceLess QA</title>Đã mở liên kết thử. Bạn có thể đóng tab này.')
    })
    await new Promise(resolve=>local.listen(0,'127.0.0.1',resolve))
    try {
      await new Promise(resolve=>tls.listen(0,'127.0.0.1',resolve))
      for (const secure of [false,true]) {
        const scheme=secure?'https':'http'
        const url=secure?'https://'+hostname+':'+tls.address().port+'/'+marker:'http://127.0.0.1:'+local.address().port+'/'+marker
        const room_name=secure?'Tài liệu':'Ghi chú'
        const {room_id}=await post('/channels/'+channel.channel_id+'/rooms',{room_name,type:'TEXT',is_private:false})
        await post('/rooms/'+room_id+'/messages',{content:url,client_id:'test-'+scheme})
        const label='std88-'+scheme
        const keys='sleep:3000 ctrl-a type:'+reader.username+' tab type:'+reader.password+' enter sleep:3300 ctrl-k sleep:500 type:'+
          (secure?'tai':'ghi')+' sleep:500 enter sleep:2400 shot:'+label+'-before click:477,611 sleep:5000'
        const app=spawn(resolve('desktop/target/debug/spaceless.exe'),[],{env:{...process.env,
          USERNAME:label,SPACELESS_QA_DATA:resolve('desktop/target/'+marker+scheme),SPACELESS_QA_SCALE:'100',
          SPACELESS_DESKTOP_LOCAL_API:new URL('/api/v1',api).href,SPACELESS_QA_BROWSER_URL:url,
          SPACELESS_SCREENSHOT:resolve('docs/qa/gpui/'+label+'-after.png'),SPACELESS_QA_KEYS:keys},
          timeout:45000,stdio:['ignore','ignore','inherit']})
        assert.equal((await once(app,'exit'))[0],0)
        if(!secure) assert.ok(received,'No HTTP browser navigation')
        else assert.ok(hello,'No TLS ClientHello for test hostname')
        console.log(scheme,'verified')
      }
    } finally { tls.close(); local.close(); local.closeAllConnections() }
    return
  }
  if (process.argv.includes('--motion')) {
    const reader = await account({full_name:'Minh An'})
    const max = process.argv.includes('--maximized')
    const dir = resolve('docs/qa/gpui')
    await mkdir(dir,{recursive:true})
    for (const still of [false,true]) {
      const prefix=(max?'max':'std')+'132-'+(still?'still':'normal')
      const data=resolve('desktop/target/'+prefix+'-'+Date.now())
      await mkdir(data,{recursive:true})
      await appendFile(resolve(data,'preferences.json'),JSON.stringify({still}))
      const shot=name=>' shot:'+prefix+'-'+name+' '
      const file=name=>resolve(dir,prefix+'-'+name+'.png')
      const keys='sleep:3000 ctrl-a type:'+reader.username+' tab type:'+reader.password+
        ' enter sleep:3500'+shot('home')+'f1'+shot('opening')+'sleep:700'+shot('open')+'escape'+shot('closing')+'sleep:750'
      const child=spawn(resolve('desktop/target/debug/spaceless.exe'),max?['--maximized']:[],{
        env:{...process.env,USERNAME:prefix,SPACELESS_QA_DATA:data,SPACELESS_QA_SCALE:'100',
          SPACELESS_DESKTOP_LOCAL_API:new URL('/api/v1',api).href,SPACELESS_SCREENSHOT:file('closed'),SPACELESS_QA_KEYS:keys},
        timeout:45000,stdio:['ignore','ignore','inherit']})
      assert.equal((await once(child,'exit'))[0],0)
      const same=async (a,b)=>(await readFile(file(a))).equals(await readFile(file(b)))
      const opened=await same('opening','open')
      const closed=await same('closing','closed')
      console.log(prefix,{opened,closed})
      assert.equal(await same('open','closed'),false)
      if(still) assert.ok(opened && closed)
    }
    return
  }
  if (process.argv.includes('--keyboard')) {
    const reader = await account({full_name:'Minh An'})
    const max = process.argv.includes('--maximized')
    const prefix = (max?'max':'std')+'28'
    const dir = resolve('docs/qa/gpui')
    await mkdir(dir,{recursive:true})
    const shot = name => ' sleep:600 shot:'+prefix+'-'+name+' '
    const keys = 'sleep:3000 ctrl-a type:'+reader.username+' tab type:'+reader.password+' enter sleep:3500 '+
      'shift-tab'+shot('first')+'shift-tab'+shot('second')+'shift-tab'+shot('third')+'tab'+shot('fourth')+
      'f1 sleep:650 shift-tab'+shot('help')+'escape'+shot('back')+'enter sleep:800'
    const child = spawn(resolve('desktop/target/debug/spaceless.exe'),max?['--maximized']:[],{
      env:{...process.env,USERNAME:prefix,SPACELESS_QA_SCALE:'100',SPACELESS_QA_DATA:resolve('desktop/target/'+prefix+'-'+Date.now()),
        SPACELESS_DESKTOP_LOCAL_API:new URL('/api/v1',api).href,SPACELESS_SCREENSHOT:resolve(dir,prefix+'-end.png'),SPACELESS_QA_KEYS:keys},
      stdio:['ignore','ignore','inherit'],timeout:60000})
    assert.equal((await once(child,'exit'))[0],0)
    return
  }
  if (process.argv.includes('--links') || process.argv.includes('--layout') || process.argv.includes('--compact')) return verifyLinks({api,account,request})
  if (process.argv.includes('--drops')) return verifyDrops({api,account,request,uploadSigned})
  if (process.argv.includes('--clipboard')) return verifyClipboard({api,account,request})
  if (process.argv.includes('--board')) return verifyBoard({api, account, request, query, providerLines})
  if (process.argv.includes('--invite')) return verifyInvite({api, account, request})
  const reader = await account({ full_name: 'Minh An' })
  const owner = await account({ full_name: 'Bình' })
  const {body:pending} = await request('POST','/friends/requests',{token:reader.token,body:{target_user_id:owner.id},status:201})
  await request('PATCH','/friends/requests/'+pending.request_id,{token:owner.token,body:{decision:'ACCEPT'}})
  const call = async (method, path, body, status = 200, token = owner.token) =>
    (await request(method, path, {body, status, token})).body
  const {channel} = await call('POST', '/channels', {channel_name:'Nhóm thử'}, 201)
  const base = '/channels/' + channel.channel_id
  await call('POST', '/channel-links/' + channel.invite_code + '/join', undefined, 200, reader.token)
  const moderator = await account({full_name:'Điều hành'})
  await call('POST', '/channel-links/' + channel.invite_code + '/join', undefined, 200, moderator.token)
  await call('PATCH', base + '/members/' + moderator.id + '/role', {role:'MODERATOR'})
  const {category_id} = await call('POST', base + '/categories', {category_name:'Trước đổi'}, 201)
  const {room_id} = await call('POST', base + '/rooms', {room_name:'Ghi chú', type:'TEXT', is_private:false, category_id}, 201)
  const room = base + '/rooms/' + room_id
  const messages = '/rooms/' + room_id + '/messages'
  await call('POST', messages, {client_id:'fixture-before', content:'Lịch sử đầu tiên'}, 201)
  const max = process.argv.includes('--maximized')
  const noClipboard = process.argv.includes('--no-system-clipboard')
  const prefix = (max ? 'max74' : 'std74') + (noClipboard ? '-local' : '')
  const dir = resolve('docs/qa/gpui')
  await mkdir(dir, {recursive:true})
  const shot = name => resolve(dir, prefix + '-' + name + '.png')
  const capture = name => ' shot:' + prefix + '-' + name + ' '
  const boundary = 'a'.repeat(3999) + '👋'
  const loginClipboard = noClipboard ? '' : ' ctrl-a type:Thu ctrl-a ctrl-c end ctrl-v' + capture('login-copy') +
    'ctrl-a ctrl-x' + capture('login-cut') + 'ctrl-v' + capture('login-paste')
  const composerClipboard = noClipboard ? ' ' : ' type:Thu ctrl-a ctrl-c end ctrl-v' + capture('copy') +
    'ctrl-a ctrl-x' + capture('cut') + 'ctrl-v' + capture('paste')
  const keys = 'sleep:2500' + loginClipboard + ' ctrl-a type:' + reader.username + ' tab type:' + reader.password +
    ' enter sleep:3300 ctrl-k sleep:500 type:ghi sleep:500 enter sleep:1200' + capture('before') +
    'sleep:2900' + capture('renamed') + 'sleep:2900' + capture('moved') +
    'click:720,' + (max ? 790 : 690) + composerClipboard +
    'ctrl-a backspace mark:' + boundary + 'x unmark enter sleep:500' + capture('over') +
    'backspace enter sleep:1800' + capture('sent') + 'sleep:3200' + capture('private') + 'sleep:3100' + capture('revoked') +
    'sleep:3000' + capture('deleted') +
    'sleep:2700' + capture('one') + 'sleep:2800' + capture('none') + 'sleep:2700' + capture('back')
  const start = Date.now()
  const env = { ...process.env, USERNAME:prefix + 'Rooms', SPACELESS_QA_SCALE:'100',
    SPACELESS_DESKTOP_LOCAL_API: new URL('/api/v1', api).href,
    SPACELESS_QA_DATA:resolve('desktop/target/' + prefix + '-' + start),
    SPACELESS_SCREENSHOT:shot('end'), SPACELESS_QA_KEYS:keys }
  delete env.SPACELESS_QA_KEEP
  const child = spawn(resolve('desktop/target/debug/spaceless.exe'), max ? ['--maximized'] : [], {
    env, stdio:['ignore','ignore','inherit'] })
  const done = once(child,'exit')
  async function checkpoint(name) {
    while (child.exitCode === null && Date.now()-start < 130000) {
      if ((await stat(shot(name)).catch(() => null))?.mtimeMs >= start) return
      await wait(100)
    }
    throw Error('Missing screenshot ' + name)
  }
  try {
    await checkpoint('before')
    await call('PATCH', base + '/categories/' + category_id, {category_name:'Sau đổi'})
    await checkpoint('renamed')
    const moved = await call('PATCH', room, {category_id:null})
    assert.equal(moved.category_id, null)
    await checkpoint('sent')
    const history = (await call('GET', messages)).items
    console.log('message lengths', history.map(m => Array.from(m.content).length))
    const visible = async user => (await call('GET','/bootstrap',undefined,200,user.token)).rooms.some(r => r.room_id === room_id)
    assert(await visible(moderator))
    await call('PATCH', room, {is_private:true, member_ids:[reader.id], room_mod_ids:[reader.id], denied_moderator_ids:[moderator.id]})
    assert(!await visible(moderator))
    await call('PATCH', room, {room_name:'Tên do quản trị phòng đặt'}, 200, reader.token)
    await checkpoint('private')
    await call('PATCH', room, {member_ids:[], room_mod_ids:[], denied_moderator_ids:[]})
    assert(await visible(moderator))
    assert(!await visible(reader))
    await checkpoint('revoked')
    await call('DELETE', base, undefined, 204)
    const snapshot = await call('GET', '/bootstrap', undefined, 200, reader.token)
    assert(!snapshot.channels.some(c => c.channel_id === channel.channel_id))
    await checkpoint('deleted')
    const presence = async () => (await call('GET','/bootstrap',undefined,200,reader.token)).friend_presence[owner.id]
    const first = await openSocket(owner.token)
    const other = await call('POST','/auth/login',{username:owner.username,password:owner.password})
    const second = await openSocket(other.access_token)
    first.close()
    await first.closed
    const one = await presence()
    assert(one.online)
    await checkpoint('one')
    second.close()
    await second.closed
    await wait(350)
    const none = await presence()
    assert(!none.online)
    await checkpoint('none')
    const third = await openSocket(owner.token)
    const back = await presence()
    assert(back.online)
    assert(BigInt(back.version) > BigInt(none.version) && BigInt(none.version) > BigInt(one.version))
    assert.equal((await done)[0], 0)
    third.close()
    assert.equal(history.length, 2)
    assert.equal(history.filter(m => m.content === boundary).length, 1)
    assert(history.some(m => m.content === 'Lịch sử đầu tiên'))
  } finally {
    if (child.exitCode === null) child.kill()
  }
}

function forwardSockets(proxy,api) {
  const sockets = new Set()
  proxy.on('upgrade', (req, client, head) => {
    const upstream = connect(api.port, api.hostname, () => {
      const headers = Object.entries({ ...req.headers, host: api.host }).map(([k,v]) => k + ': ' + v)
      upstream.write(['GET ' + req.url + ' HTTP/1.1', ...headers, '', ''].join('\r\n'))
      upstream.write(head)
      client.pipe(upstream).pipe(client)
    })
    for (const socket of [client, upstream]) {
      sockets.add(socket)
      socket.on('error', () => socket.destroy())
    }
  })
  return sockets
}

async function verifyBoard({api, account, request, query, providerLines}) {
  const reader = await account({full_name:'Minh An'})
  const {token} = reader
  const {body:{channel}} = await request('POST','/channels',{token,body:{channel_name:'Lớp học'},status:201})
  const {body:room} = await request('POST','/channels/'+channel.channel_id+'/rooms',{
    token,status:201,body:{room_name:'Học nhóm',type:'VOICE',is_private:false}})
  const max = process.argv.includes('--maximized')
  const delayed = process.argv.includes('--delayed')
  const prefix = (max ? 'max':'std') + (delayed ? '88':'76')
  const dir = resolve('docs/qa/gpui')
  const data = resolve('desktop/target/' + prefix + '-' + Date.now())
  await mkdir(data,{recursive:true})
  await mkdir(dir,{recursive:true})
  const bus = resolve(data,'spaceless-bus-'+room.room_id+'.jsonl')
  function stagedCall(mode,label,keys) {
    const env = {...process.env,USERNAME:label,SPACELESS_QA_DATA:data,TMP:data,TEMP:data,SPACELESS_QA_SCALE:'100',
      SPACELESS_QA_CALL:mode,SPACELESS_QA_DEVICES:'440',SPACELESS_DESKTOP_LOCAL_API:new URL('/api/v1',api).href,
      SPACELESS_SCREENSHOT:resolve(dir,label+'-end.png'),SPACELESS_QA_KEYS:keys}
    delete env.SPACELESS_QA_CAPTURE_PID
    delete env.SPACELESS_QA_CAPTURE_WINDOW
    delete env.SPACELESS_QA_KEEP
    return spawn(resolve('desktop/target/debug/spaceless.exe'),max?['--maximized']:[],{
      timeout:60000,stdio:['ignore','ignore','pipe'],env})
  }
  if (process.argv.includes('--preview')) {
    const label = (max ? 'max':'std')+'109'
    const shot = name => ' shot:'+label+'-'+name+' '
    const bottom = max?' scroll:845,546,-1200 ':' scroll:542,536,-1200 '
    const preview = max?' click:707,524 ':' click:404,514 '
    const change = max?' click:646,479 ':' click:343,469 '
    const keys = 'sleep:2800 ctrl-a type:'+reader.username+' tab type:'+reader.password+
      ' enter sleep:3500 ctrl-k sleep:500 type:nhom sleep:500 enter sleep:3100 '+
      (max?'click:1055,831':'click:752,735')+' sleep:1000'+bottom+'sleep:800 '+shot('devices')+
      preview+'sleep:300'+change+'sleep:300'+preview+'sleep:1500'+shot('opening')+
      'sleep:900'+bottom+'sleep:300'+shot('on')+'sleep:2100'+shot('lost')+'escape sleep:400 ctrl-shift-l sleep:1000'
    const child = stagedCall('preview',label,keys)
    let log = ''
    child.stderr.setEncoding('utf8').on('data',chunk=>{ log+=chunk })
    assert.equal((await once(child,'close'))[0],0)
    const states = log.split(/\r?\n/).filter(row=>row.startsWith('QA-PREVIEW ')).map(row=>row.slice(11))
    assert.deepEqual(states.filter((row,i)=>row!==states[i-1]),['off','opening','off','opening','on','Missing'])
    console.log('PASS preview: stopped attempt ignored, retry opened and reported disconnection')
    return
  }
  if (process.argv.includes('--sources')) {
    const label = (max ? 'max':'std')+'113'
    const shot = name => ' sleep:800 shot:'+label+'-'+name+' '
    const click = (x,y) => ' click:'+(x+(max?303:0))+','+(y+(max?10:0))+' '
    const pick = click(310,260), reload = click(825,163)
    const windows = click(260,163), screens = click(385,163)
    const keys = 'sleep:2800 ctrl-a type:'+reader.username+' tab type:'+reader.password+
      ' enter sleep:3500 ctrl-k sleep:500 type:nhom sleep:500 enter sleep:3100 '+
      (max?'click:850,841':'click:544,745')+shot('windows')+pick+shot('chosen')+
      click(233,540)+shot('audio')+screens+shot('screens')+pick+shot('screen')+
      reload+shot('no-screens')+windows+shot('no-windows')+reload+shot('new-windows')+
      pick+shot('new-window')+screens+shot('new-screens')+pick+shot('new-screen')+
      'escape sleep:400 ctrl-shift-l sleep:1000'
    const child = stagedCall('sources',label,keys)
    let log = ''
    child.stderr.setEncoding('utf8').on('data',chunk=>{ log+=chunk })
    assert.equal((await once(child,'close'))[0],0)
    const frames = log.split(/\r?\n/).filter(row=>row.startsWith('QA-PICKER ')).map(row=>row.slice(10))
    const changes = frames.filter((row,i)=>row!==frames[i-1])
    assert.deepEqual(changes,[
      'windows 4 None false','windows 4 Some(Window(0)) false','windows 4 Some(Window(0)) true',
      'screens 2 None true','screens 2 Some(Monitor(0)) true','screens 0 None true','windows 0 None true',
      'windows 1 None true','windows 1 Some(Window(7)) true','screens 1 None true','screens 1 Some(Monitor(8)) true'])
    console.log('PASS picker: windows, monitors, audio, empty + replacement lists and selection reset')
    return
  }
  const sharing = process.argv.includes('--share-volume')
  if (sharing || process.argv.includes('--volume')) {
    const peers = []
    const path = '/rooms/'+room.room_id+'/voice'
    const label = (max ? 'max':'std')+(sharing?'118':'106')
    const start = Date.now()
    try {
      for (const full_name of ['Bình','Chi']) {
        const {token} = await account({full_name})
        await request('POST','/channel-links/'+channel.invite_code+'/join',{token})
        const {body} = await request('POST',path+'/join',{token})
        peers.push({token,id:body.voice_session_id})
      }
      const shot = name => ' sleep:850 shot:'+label+'-'+name+' '
      const click = (x,y) => 'click:'+(x+(max?303:0))+','+(y+(max?10:0))+' '
      const mute = click(548,300)
      const join = 'sleep:2800 ctrl-a type:'+reader.username+' tab type:'+reader.password+
        ' enter sleep:3500 ctrl-k sleep:500 type:nhom sleep:500 enter sleep:3100'+shot('call')
      if (sharing) {
        const slider = x => ' click:'+(x+(max?391:0))+','+(max?755:656)+' '
        const keys = join+slider(846)+shot('lower')+slider(807)+shot('zero')+
          slider(752)+shot('restore')+click(865,137)+shot('next')+slider(752)+shot('muted')+
          'ctrl-shift-l sleep:1000'
        const child = stagedCall('share-volume',label,keys)
        let log = ''
        child.stderr.setEncoding('utf8').on('data',chunk=>{ log+=chunk })
        assert.equal((await once(child,'close'))[0],0)
        const peaks = type => log.split(/\r?\n/).filter(row=>row.startsWith(type+' '))
          .map(row=>row.slice(type.length+1)).filter((row,i,rows)=>row!==rows[i-1])
        console.log('Share peaks',peaks('QA-SHARE'))
        assert.deepEqual(peaks('QA-VOLUME'),['4000 4000'])
        assert.deepEqual(peaks('QA-SHARE'),['4000 4000','1400 4000','0 4000','1400 4000','1400 0'])
        return
      }
      const keys = join+
        'click:'+(max?960:865)+',165 '+shot('profile')+mute+shot('silent')+mute+shot('normal')+
        click(704,261)+shot('double')+click(520,261)+shot('reset')+
        ' sleep:2500 '+shot('left')+' sleep:3000 '+shot('rejoined')+mute+shot('remuted')+
        'escape sleep:400 ctrl-shift-l sleep:1000'
      const child = stagedCall('volume',label,keys)
      let log = ''
      child.stderr.setEncoding('utf8').on('data',chunk=>{ log+=chunk })
      const done = once(child,'close')
      const mark = async name => {
        while (child.exitCode === null && child.signalCode === null) {
          const shot = await stat(resolve(dir,label+'-'+name+'.png')).catch(()=>null)
          if (shot?.mtimeMs >= start) return
          await wait(80)
        }
        throw Error('Missing '+label+'-'+name)
      }
      await mark('reset')
      const first = peers.shift()
      await request('DELETE',path+'/leave?voice_session_id='+first.id,{token:first.token,status:204})
      await mark('left')
      const {body} = await request('POST',path+'/join',{token:first.token})
      peers.push({token:first.token,id:body.voice_session_id})
      assert.notEqual(first.id,body.voice_session_id)
      assert.equal((await done)[0],0)
      const levels = log.split(/\r?\n/).filter(row=>row.startsWith('QA-VOLUME ')).map(row=>row.slice(10))
      const changes = levels.filter((row,i)=>row!==levels[i-1])
      console.log('Volume peaks (500 Hz / 750 Hz)',changes)
      assert.deepEqual(changes,['4000 4000','0 4000','4000 4000','8000 4000','4000 4000','0 4000'])
    } finally {
      for (const {token,id} of peers) await request('DELETE',path+'/leave?voice_session_id='+id,{token,status:204})
    }
    return
  }
  if (process.argv.includes('--cancel-connect')) {
    const holdGrant = process.argv.includes('--hold-grant')
    const label = (max?'max':'std')+'98'+(holdGrant?'-grant':'')
    const keys = 'sleep:3000 ctrl-a type:'+reader.username+' tab type:'+reader.password+
      ' enter sleep:3500 ctrl-k sleep:500 type:nhom sleep:500 enter sleep:1600 shot:'+label+'-joining ctrl-shift-l sleep:700 shot:'+label+'-cancel sleep:6800'
    const env = {...process.env,USERNAME:label,SPACELESS_QA_DATA:data,SPACELESS_QA_SCALE:'100',TMP:data,TEMP:data,
      SPACELESS_QA_DEVICES:'440',SPACELESS_DESKTOP_LOCAL_API:new URL('/api/v1',api).href,
      SPACELESS_SCREENSHOT:resolve(dir,label+'-late.png'),SPACELESS_QA_KEYS:keys}
    delete env.SPACELESS_QA_CALL
    let started = 0, late = 0, cleared = 0, pending = false, attempts = 0
    const trace = line => {
      if (line==='rtc-pending') { attempts++; started ||= Date.now() }
      if (line==='rtc-late') late=Date.now()
    }
    const leaves = []
    const gateway = createServer((req,res)=>{
      if (req.method==='DELETE' && req.url.includes('/voice/leave?')) {
        leaves.push(new URL(req.url,api).searchParams.get('voice_session_id'))
        if (leaves.length===1) return req.socket.destroy()
        if (leaves.length===2) {
          res.writeHead(503,{'content-type':'application/json'})
          return res.end(JSON.stringify({message:'QA temporary outage'}))
        }
      }
      const upstream = forward({hostname:api.hostname,port:api.port,path:req.url,method:req.method,
        headers:{...req.headers,host:api.host}},async response=>{
        if (req.url.endsWith('/voice/join') && response.statusCode===200) {
          started = Date.now()
          await wait(5500)
          late = Date.now()
        }
        res.writeHead(response.statusCode,response.headers)
        response.pipe(res)
      })
      upstream.on('error',()=>res.destroy())
      req.pipe(upstream)
    })
    const sockets = forwardSockets(gateway,api)
    if (holdGrant) {
      await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve))
      env.SPACELESS_DESKTOP_LOCAL_API='http://127.0.0.1:'+gateway.address().port+'/api/v1'
    }
    providerLines.on('line',trace)
    const app = spawn(resolve('desktop/target/debug/spaceless.exe'),max?['--maximized']:[],{
      env,stdio:['ignore','ignore','inherit'],timeout:50000})
    const done = once(app,'exit')
    const sessions = async () => (await query('SELECT state FROM voice_sessions WHERE room_id=$1',[room.room_id])).rows
    try {
      while (app.exitCode===null && !app.signalCode && !cleared) {
        if (started) {
          const live = await sessions()
          if (live.some(s=>s.state==='ISSUED')) pending=true
          if (pending && !live.length) cleared=Date.now()
        }
        await wait(100)
      }
      assert.equal((await done)[0],0)
      console.log({started,pending,cleared,late,attempts})
      assert.equal(attempts,holdGrant?0:1)
      const cancelled = (await stat(resolve(dir,label+'-cancel.png'))).mtimeMs
      assert.ok(started && pending && cleared>started && started<cancelled && cancelled<late)
      assert.ok(holdGrant ? cleared>=late : late>cleared)
      assert.deepEqual(await sessions(),[])
      assert.equal((await request('GET','/bootstrap',{token})).body.voice_states.length,0)
      if (holdGrant) {
        assert.equal(leaves.length,3)
        assert.equal(new Set(leaves).size,1)
        const base = '/rooms/'+room.room_id+'/voice'
        const {body:next} = await request('POST',base+'/join',{token})
        const leave = id => request('DELETE',base+'/leave?voice_session_id='+id,{token,status:204})
        try {
          assert.notEqual(next.voice_session_id,leaves[0])
          await leave(leaves[0])
          const {body} = await request('GET','/bootstrap',{token})
          assert.deepEqual(body.voice_states.map(state=>state.voice_session_id),[next.voice_session_id])
        } finally { await leave(next.voice_session_id) }
        assert.deepEqual(await sessions(),[])
      }
    } finally {
      providerLines.off('line',trace)
      for (const socket of sockets) socket.destroy()
      if (holdGrant) { gateway.close(); gateway.closeAllConnections() }
      if (app.exitCode===null) app.kill()
    }
    return
  }
  if (process.argv.includes('--thumb')) {
    const label=(max?'max':'std')+'114'
    const title='SpaceLess QA '+Date.now()
    const file=name=>resolve(dir,label+'-'+name+'.png')
    const denied=resolve(data,'denied')
    const source=spawn('powershell.exe',['-NoProfile','-STA','-Command',`
      Add-Type -AssemblyName System.Windows.Forms
      # Consume the hidden startup window before showing the capture fixture.
      $initial=[Windows.Forms.Form]::new()
      $initial.Show()
      $initial.Close()
      $form=[Windows.Forms.Form]::new()
      $form.Text=$env:QA_TITLE
      $form.Size=[Drawing.Size]::new(720,440)
      $form.BackColor=[Drawing.Color]::RoyalBlue
      $timer=[Windows.Forms.Timer]::new()
      $timer.Interval=100
      $timer.Add_Tick({
        if (Test-Path -LiteralPath $env:QA_CHANGED) { $form.BackColor=[Drawing.Color]::Gold }
      })
      $timer.Start()
      [Windows.Forms.Application]::Run($form)
    `],{env:{...process.env,QA_TITLE:title,QA_CHANGED:resolve(data,'changed')},windowsHide:true,stdio:'inherit'})
    const shot=name=>' sleep:1700 shot:'+label+'-'+name+' sleep:1500 '
    const click=(x,y)=>' click:'+(x+(max?303:0))+','+(y+(max?10:0))+' '
    const reload=click(825,163)
    const keys='sleep:3000 ctrl-a type:'+reader.username+' tab type:'+reader.password+
      ' enter sleep:3500 ctrl-k sleep:500 type:nhom sleep:500 enter sleep:3000 click:'+(max?'850,841':'544,745')+
      shot('blue')+reload+shot('gold')+reload+' sleep:1400 '+click(310,260)+shot('denied')+reload+shot('again')+'escape sleep:450 ctrl-shift-l sleep:500'
    const start=Date.now()
    const app=spawn(resolve('desktop/target/debug/spaceless.exe'),max?['--maximized']:[],{
      env:{...process.env,USERNAME:label,SPACELESS_QA_DATA:data,TMP:data,TEMP:data,SPACELESS_QA_SCALE:'100',
        SPACELESS_QA_CALL:'board',SPACELESS_QA_DEVICES:'440',SPACELESS_QA_CAPTURE_WINDOW:title,
        SPACELESS_QA_CAPTURE_PID:String(source.pid),SPACELESS_QA_CAPTURE_DENIED:denied,
        SPACELESS_DESKTOP_LOCAL_API:new URL('/api/v1',api).href,SPACELESS_SCREENSHOT:file('end'),SPACELESS_QA_KEYS:keys},
      stdio:['ignore','ignore','inherit'],timeout:60000})
    const done=once(app,'exit')
    const checkpoint=async name=>{
      while (((await stat(file(name)).catch(()=>null))?.mtimeMs ?? 0)<start) {
        assert.ok(app.exitCode===null && Date.now()-start<55000,name)
        await wait(80)
      }
    }
    try {
      await checkpoint('blue')
      await appendFile(resolve(data,'changed'),'1')
      await checkpoint('gold')
      await appendFile(denied,'1')
      await checkpoint('denied')
      await unlink(denied)
      await checkpoint('again')
      assert.equal((await done)[0],0)
      const check=spawn('powershell.exe',['-NoProfile','-Command',`
        Add-Type -AssemblyName System.Drawing
        foreach ($name in 'blue','gold','denied','again') {
          $bmp=[Drawing.Bitmap]::new("$env:QA_PREFIX-$name.png")
          try {
            $p=$bmp.GetPixel([int]$env:QA_X,[int]$env:QA_Y)
            Write-Output "$name $p"
            $blue=$p.B -gt 170 -and $p.R -lt 120
            $gold=$p.R -gt 200 -and $p.G -gt 160 -and $p.B -lt 90
            if ($blue -ne ($name -eq 'blue') -or $gold -ne ($name -in 'gold','again')) { exit 1 }
          } finally { $bmp.Dispose() }
        }
      `],{windowsHide:true,stdio:'inherit',env:{...process.env,QA_PREFIX:resolve(dir,label),QA_X:max?'620':'317',QA_Y:max?'275':'265'}})
      assert.equal((await once(check,'exit'))[0],0)
    } finally {
      if (source.exitCode===null) source.kill()
      if (app.exitCode===null) app.kill()
    }
    return
  }
  if (process.argv.includes('--permissions')) {
    const label = (max?'max':'std')+'110'
    const shot = name=>' shot:'+label+'-'+name+' '
    const click = (x,y)=>' click:'+x+','+y+' sleep:950 '
    const controls = click(max?1055:752,max?831:735)
    const toggle = ' ctrl-shift-m sleep:1000 '+click(max?744:440,max?831:735)
    const login = 'sleep:3000 ctrl-a type:'+reader.username+' tab type:'+reader.password+
      ' enter sleep:3500 ctrl-k sleep:500 type:nhom sleep:500 enter sleep:3200 '
    async function run(keys,name) {
      const app = spawn(resolve('desktop/target/debug/spaceless.exe'), max?['--maximized']:[],{
        env:{...process.env,USERNAME:label,SPACELESS_QA_DATA:data,SPACELESS_QA_SCALE:'100',TMP:data,TEMP:data,
          SPACELESS_QA_CALL:'board',SPACELESS_QA_DEVICES:'440',SPACELESS_DESKTOP_LOCAL_API:new URL('/api/v1',api).href,
          SPACELESS_SCREENSHOT:resolve(dir,label+'-'+name+'.png'),SPACELESS_QA_KEYS:login+keys},
        stdio:['ignore','ignore','inherit'],timeout:65000})
      assert.equal((await once(app,'exit'))[0],0)
    }
    const block = click(max?647:343,max?222:212)+click(max?647:343,max?312:302)
    await run(toggle+shot('on')+controls+shot('settings')+block+shot('off')+'escape sleep:1300'+shot('stopped')+'ctrl-shift-l sleep:1200','left')
    const saved = JSON.parse(await readFile(resolve(data,'account-'+reader.id+'.json'),'utf8'))
    assert.ok(saved.no_camera && saved.no_microphone)
    await run(controls+shot('reopened')+'escape sleep:900 ctrl-shift-m sleep:900'+shot('mic')+click(max?744:440,max?831:735)+shot('camera')+'ctrl-shift-l sleep:1000','end')
    return
  }
  if (process.argv.includes('--board-paste')) {
    const name = (max ? 'max' : 'std')+'125'+(process.argv.includes('--board-files')?'-files':'')
    if (process.argv.includes('--board-files')) {
      const webp = resolve(data,'pixel.webp')
      await appendFile(webp,Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==','base64'))
      const files = spawn('powershell.exe',['-NoProfile','-STA','-Command',`
        Add-Type -AssemblyName System.Windows.Forms
        $paths = [Collections.Specialized.StringCollection]::new()
        $paths.AddRange([string[]]@($env:BOARD_WEBP, $env:BOARD_JPG))
        [Windows.Forms.Clipboard]::SetFileDropList($paths)
      `],{windowsHide:true,stdio:'inherit',env:{...process.env,BOARD_WEBP:webp,BOARD_JPG:resolve('desktop/fixtures/avatars.jpg')}})
      assert.equal((await once(files,'exit'))[0],0)
    } else {
      const fixture = spawn('powershell.exe',['-NoProfile','-STA','-Command',`
        Add-Type -AssemblyName System.Windows.Forms
        $bmp = [Drawing.Bitmap]::new(160,100)
        $g = [Drawing.Graphics]::FromImage($bmp)
        try {
          $g.Clear([Drawing.Color]::RoyalBlue)
          $g.FillEllipse([Drawing.Brushes]::Gold,50,20,60,60)
          [Windows.Forms.Clipboard]::SetImage($bmp)
        } finally { $g.Dispose(); $bmp.Dispose() }
      `],{windowsHide:true,stdio:'inherit'})
      assert.equal((await once(fixture,'exit'))[0],0)
    }
    const keys = 'sleep:2700 ctrl-a type:'+reader.username+' tab type:'+reader.password+
      ' enter sleep:3200 ctrl-k sleep:500 type:nhom sleep:500 enter sleep:3000 click:'+(max?1368:770)+',33 sleep:1300 shot:'+name+'-empty ctrl-v sleep:1800 shot:'+name+'-paste ctrl-v sleep:1300 ctrl-shift-l sleep:1000'
    const app = spawn(resolve('desktop/target/debug/spaceless.exe'),max?['--maximized']:[],{
      env:{...process.env,USERNAME:name,TMP:data,TEMP:data,SPACELESS_QA_SCALE:'100',SPACELESS_QA_CALL:'board',
        SPACELESS_QA_DEVICES:'440',SPACELESS_DESKTOP_LOCAL_API:new URL('/api/v1',api).href,SPACELESS_QA_DATA:data,
        SPACELESS_SCREENSHOT:resolve(dir,name+'-end.png'),SPACELESS_QA_KEYS:keys},stdio:['ignore','ignore','inherit']})
    assert.equal((await once(app,'exit'))[0],0)
    const events = (await readFile(bus,'utf8')).trim().split('\n').map(line=>JSON.parse(JSON.parse(line)[2]))
    const images = events.filter(event=>event.image).map(event=>event.image)
    const types = process.argv.includes('--board-files') ? ['image/jpeg','image/webp'] : ['image/png']
    assert.deepEqual(images.map(image=>image.mimeType).sort(),types)
    const placed = events.flatMap(event=>event.scene || []).filter(element=>element.type==='image')
    for (const image of images) {
      const ids = placed.filter(element=>element.fileId===image.id).map(element=>element.id)
      assert.equal(new Set(ids).size,2,'Each repeated paste should reference the same upload')
    }
    return
  }

  const shot = name => resolve(dir, prefix + '-' + name + '.png')
  const capture = name => ' shot:' + prefix + '-' + name + ' '
  const keys = 'sleep:2700 ctrl-a type:' + reader.username + ' tab type:' + reader.password +
    ' enter sleep:3200 ctrl-k sleep:500 type:nhom sleep:500 enter ' + (delayed ? 'sleep:450'+capture('joining')+'ctrl-shift-l sleep:450'+capture('cancel')+'ctrl-k sleep:500 type:nhom sleep:500 enter sleep:4700'+capture('ready')+'ctrl-shift-l sleep:400' : 'sleep:2600' + capture('call') +
    'sleep:5000 click:' + (max ? 1490 : 880) + ',34 sleep:850' + capture('chat') +
    'click:45,' + (max ? 810 : 710) + ' sleep:550 click:76,' + (max ? 670 : 571) + ' sleep:1000' + capture('settings') +
    'ctrl-shift-m sleep:1200' + capture('mic') + 'ctrl-shift-m sleep:750' + capture('muted') +
    'escape sleep:750' + capture('returned') + 'sleep:10000 ctrl-shift-l sleep:1400')
  const child = spawn(resolve('desktop/target/debug/spaceless.exe'), max ? ['--maximized'] : [], {
    env:{ ...process.env, USERNAME:prefix+'Board', SPACELESS_QA_SCALE:'100', TMP:data,TEMP:data,
      SPACELESS_QA_CALL:delayed ? 'slow':'quiet',SPACELESS_QA_DEVICES:'440',
      SPACELESS_DESKTOP_LOCAL_API:new URL('/api/v1',api).href,SPACELESS_QA_DATA:data,
      SPACELESS_SCREENSHOT:shot('end'),SPACELESS_QA_KEYS:keys },stdio:['ignore','ignore','inherit'] })
  if (delayed) {
    assert.equal((await once(child,'exit'))[0],0)
    return
  }
  const done = once(child,'exit')
  try {
    const start = Date.now()
    while (child.exitCode === null && Date.now()-start < 65000 && !await stat(bus).catch(()=>null)) await wait(150)
    assert(await stat(bus).catch(()=>null),'No staged call')
    await wait(2000)
    const element = n => ({id:String(n),type:'rectangle',version:1,versionNonce:1,isDeleted:false,
      x:(n%40)*12,y:Math.floor(n/40)*12,width:10,height:10})
    let sequence = 90000
    async function test(scene,check,events=[]) {
      const peer = String(++sequence)
      const lines = [...events,[peer,false,JSON.stringify({scene,boardStarter:'Bình'}),null],[peer,true,'{"kind":"sync"}',null]]
      await appendFile(bus,lines.map(v => JSON.stringify(v)+'\n').join(''))
      for (let i=0;i<28;i++) {
        await wait(140)
        const records = (await readFile(bus,'utf8')).split('\n').slice(0,-1).map(line=>JSON.parse(line))
        const reply = records.find(v=>v[3]==='voice-'+peer && !v[1])
        if (reply) {
          const result = JSON.parse(reply[2]).scene
          console.log(scene.length,JSON.stringify(scene).length,'=>',result.length,JSON.stringify(result).length)
          return check(result,JSON.parse(reply[2]).messages)
        }
      }
      throw Error('No response to sync')
    }
    const heavy = size => {
      const e = {...element(0),extra:''}
      e.extra = 'x'.repeat(size - JSON.stringify([e]).length)
      return [e]
    }
    await test(heavy(650000),s=>assert.equal(JSON.stringify(s).length,650000))
    await test([{...element(0),version:2}],s=>assert.equal(s[0].version,2))
    await test(heavy(650001).map(e=>({...e,version:3})),s=>assert.equal(s[0].version,2))
    await test([{...element(1),x:1000001},{...element(2),y:-1000001}],s=>assert.equal(s.length,1))
    const many = count => Array.from({length:count},(_,i)=>element(i))
    await test(many(801),s=>assert.equal(s.length,1))
    await test(many(800),s=>assert.equal(s.length,800))
    await test([element(800)],s=>assert.equal(s.length,800))
    const line = clock => ({id:'chat-'+clock,clock,name:'Bình',text:'Tin '+clock})
    const padded = (obj,limit) => {
      const text = JSON.stringify(obj)
      return text + ' '.repeat(limit - (obj.kind ? Buffer.byteLength(text) : text.length))
    }
    const event = n => ['101',true,padded({kind:'chat',...line(n)},n===102?12001:12000),null]
    const snapshot = (n,len) => ['102',false,padded({messages:[line(n)]},len),null]
    const batch = Array.from({length:100},(_,i)=>line(i+1))
    const packet = ['101',false,JSON.stringify({messages:batch}),null]
    await test([],(_,messages)=>assert.deepEqual(messages,batch),[packet,packet])
    await test([],(_,messages)=>{
      assert.equal(messages.length,100)
      assert.deepEqual(messages.map(m=>m.clock),[...batch.slice(2).map(m=>m.clock),101,103])
    },[event(101),event(102),snapshot(103,2000000),snapshot(104,2000001)])
    assert.equal((await done)[0],0)
  } finally {
    if (child.exitCode === null) child.kill()
  }
}

async function verifyInvite({api,account,request}) {
  const reader = await account({full_name:'Minh An'})
  const owner = await account({full_name:'Bình'})
  const {body:{channel}} = await request('POST','/channels',{token:owner.token,body:{channel_name:'Kênh đích'},status:201})
  const code = channel.invite_code
  const {body:room} = await request('POST','/channels/'+channel.channel_id+'/rooms',{
    token:owner.token,status:201,body:{room_name:'Nhật ký',type:'TEXT',is_private:false}})
  const messages = '/rooms/' + room.room_id + '/messages'
  const send = async (client_id,content) => (await request('POST',messages,{
    token:owner.token,body:{client_id,content},status:201})).body.message_id
  const edit = await send('old','Tin cũ')
  const remove = await send('remove','Tin cần xóa')
  let offline = false
  let retry = false, attempts = 0, created = 0
  const links = []
  const proxy = createServer((req,res) => {
    if (offline) return res.destroy()
    const path = req.url.split('?')[0]
    if (path.endsWith('/bootstrap')) {
      attempts++
      if (!retry) {
        res.writeHead(503, {'content-type':'application/json'})
        return res.end('{"message":"Offline"}')
      }
    }
    if (path.includes('/channel-links/')) links.push(path.split('/').at(-1))
    if (path.endsWith('/channels') && req.method === 'POST') created++
    const upstream = forward({ hostname:api.hostname, port:api.port, path:req.url, method:req.method,
      headers:{...req.headers,host:api.host} }, response => {
      res.writeHead(response.statusCode, response.headers)
      response.pipe(res)
    })
    upstream.on('error', () => res.destroy())
    req.pipe(upstream)
  })
  const sockets = new Set()
  proxy.on('upgrade', (req, client, head) => {
    if (offline) return client.destroy()
    const upstream = connect(api.port, api.hostname, () => {
      const headers = Object.entries({ ...req.headers, host: api.host }).map(([k,v]) => k + ': ' + v)
      upstream.write(['GET ' + req.url + ' HTTP/1.1', ...headers, '', ''].join('\r\n'))
      upstream.write(head)
      client.pipe(upstream).pipe(client)
    })
    for (const socket of [client, upstream]) {
      sockets.add(socket)
      socket.on('error', () => socket.destroy())
    }
  })
  await new Promise(r => proxy.listen(0,'127.0.0.1',r))
  const max = process.argv.includes('--maximized')
  const prefix = max ? 'max75' : 'std75'
  const dir = resolve('docs/qa/gpui')
  await mkdir(dir, {recursive:true})
  const shot = name => resolve(dir, prefix + '-' + name + '.png')
  const capture = name => ' shot:' + prefix + '-' + name + ' '
  const center = (x,y) => ' click:' + (x + (max ? 303 : 0)) + ',' + (y + (max ? 10 : 0)) + ' '
  const add = ' click:45,' + (max ? 742 : 640) + ' sleep:600 '
  const keys = 'sleep:2800 ctrl-a type:' + reader.username + ' tab type:' + reader.password +
    ' enter sleep:3000' + capture('error') + 'sleep:500 click:' + (max ? '805,488' : '500,438') + ' sleep:2500' + capture('home') +
    'hover:45,' + (max ? 742 : 640) + ' sleep:1200' + capture('hover') + add + capture('add') +
    'type:Test' + center(728,390).repeat(2) + 'sleep:1800' + capture('created') + add +
    center(470,342) + 'sleep:500' + capture('join') +
    'mark:' + 'a'.repeat(257) + ' unmark enter sleep:500' + capture('long') +
    'ctrl-a mark:' + 'b'.repeat(256) + ' unmark enter sleep:800' + capture('limit') +
    'ctrl-a mark:https://spaceless.whgaming200.workers.dev/invite/' + code + ' unmark enter sleep:1000' + capture('preview') +
    center(712,308) + 'sleep:1700 ctrl-k sleep:450 type:nhat sleep:450 enter sleep:1700' + capture('before') +
    'sleep:2600' + capture('offline') + 'sleep:9500' + capture('after') +
    'sleep:2400' + capture('offline2') + 'sleep:10500' + capture('removed') +
    'f1 sleep:500 shift-tab sleep:600' + capture('help') + 'escape sleep:600' + capture('escape')
  const start = Date.now()
  const child = spawn(resolve('desktop/target/debug/spaceless.exe'), ['spacelessapp://invite/' + code + '?join=true', ...(max ? ['--maximized'] : [])], {
    env:{ ...process.env, USERNAME:prefix + 'Invite', SPACELESS_QA_SCALE:'100',
      SPACELESS_DESKTOP_LOCAL_API:'http://127.0.0.1:' + proxy.address().port + '/api/v1',
      SPACELESS_QA_DATA:resolve('desktop/target/' + prefix + '-' + start),
      SPACELESS_SCREENSHOT:shot('end'), SPACELESS_QA_KEYS:keys }, stdio:['ignore','ignore','inherit'] })
  const done = once(child,'exit')
  try {
    while (child.exitCode === null && Date.now()-start < 45000) {
      if ((await stat(shot('error')).catch(() => null))?.mtimeMs >= start) break
      await wait(100)
    }
    assert(attempts > 0)
    retry = true
    async function reached(name) {
      while (child.exitCode === null && Date.now()-start < 150000) {
        if ((await stat(shot(name)).catch(() => null))?.mtimeMs >= start) return
        await wait(100)
      }
      throw Error('Missing ' + name)
    }
    await reached('before')
    offline = true
    for (const socket of sockets) socket.destroy()
    await request('PATCH',messages+'/'+edit,{token:owner.token,body:{content:'Đã sửa'}})
    await request('DELETE',messages+'/'+remove,{token:owner.token,status:204})
    await send('new1','Tin mới một')
    await send('new2','Tin mới hai')
    await reached('offline')
    offline = false
    await reached('after')
    offline = true
    for (const socket of sockets) socket.destroy()
    await request('DELETE','/channels/'+channel.channel_id+'/members/'+reader.id,{token:owner.token,status:204})
    await reached('offline2')
    offline = false
    assert.equal((await done)[0],0)
    console.log({attempts,created,links:links.map(s=>s.length)})
    assert(attempts >= 2)
    assert.equal(created,1)
    assert.deepEqual(links,['b'.repeat(256),code,'join'])
    const {body} = await request('GET','/bootstrap',{token:reader.token})
    assert.equal(body.channels.length,1)
    assert.equal(body.channels.find(c => c.channel_name === 'Test').role,'CREATOR')
  } finally {
    if (child.exitCode === null) child.kill()
    for (const socket of sockets) socket.destroy()
    proxy.close()
    proxy.closeAllConnections()
  }
}

async function verifyDrops({api,account,request,uploadSigned}) {
  const reader = await account({full_name:'Minh An'})
  const {token} = reader
  const {body:{channel}} = await request('POST','/channels',{token,body:{channel_name:'Lớp học'},status:201})
  const {body:room} = await request('POST','/channels/'+channel.channel_id+'/rooms',{
    token,status:201,body:{room_name:'Tài liệu',type:'TEXT',is_private:false}})
  const max = process.argv.includes('--maximized')
  const discard = process.argv.includes('--discard')
  const media = discard || process.argv.includes('--mp4') ? 'mp4' : process.argv.includes('--mp3') ? 'mp3' : null
  const previews = process.argv.includes('--previews')
  const prefix = (max ? 'max' : 'std') + (media || (previews ? '87':'79'))
  const dir = resolve('docs/qa/gpui')
  const data = resolve('desktop/target/' + prefix + '-' + Date.now())
  await mkdir(data,{recursive:true})
  await mkdir(dir,{recursive:true})
  const {writeFile,truncate} = await import('node:fs/promises')
  await writeFile(resolve(data,'large.txt'),'')
  await truncate(resolve(data,'large.txt'),25000001)
  await writeFile(resolve(data,'test.txt'),'SpaceLess QA')
  await writeFile(resolve(data,'test.bin'),'SpaceLess QA')
  await writeFile(resolve(data,'test.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMw0Qj4DwAC7AGs0MTr5gAAAABJRU5ErkJggg==','base64'))
  if ((media === 'mp4' || previews) && !(await stat('desktop/target/colors.mp4').catch(()=>null))?.size) {
    const fixture = spawn('powershell.exe',['-NoProfile','-File',resolve('desktop/qa-media.ps1')],{windowsHide:true,stdio:'inherit'})
    assert.equal((await once(fixture,'exit'))[0],0)
  }
  if (media) {
    const silence = Buffer.alloc(417)
    silence.set([255,251,144,0])
    const clip = media === 'mp4' ? await readFile('desktop/target/colors.mp4') : Buffer.concat(Array(300).fill(silence))
    await writeFile(resolve(data,'clip.'+media),clip)
  }
  const poster = previews && await readFile('desktop/fixtures/poster.png')
  if (previews) await writeFile(resolve(data,'test.png'),poster)
  const capture = name => ' shot:' + prefix + '-' + name + ' '
  const keys = 'sleep:3000 ctrl-a type:' + reader.username + ' tab type:' + reader.password +
    ' enter sleep:3500 ctrl-k sleep:500 type:tai sleep:500 enter sleep:1800 ' + (media ?
      'hover:750,420 drop:clip.'+media+' sleep:800 enter sleep:850'+capture('uploading')+'sleep:4000'+capture('sent')+
      'click:'+(max?'688,697':'460,595')+' sleep:1200'+capture('playing')+
      'sleep:1700'+capture('later')+
      (media==='mp4' ? (max ? 'click:380,735 sleep:400 drag:600,690,1140' : 'click:95,665 sleep:400 drag:230,621,830') :
        (max ? 'click:620,201 sleep:400 drag:675,145,1045' : 'click:320,191 sleep:400 drag:395,136,740'))+
      ' sleep:700'+capture('seek')+
      (media==='mp4' ?
        (max?'drag:1200,735,1150':'drag:860,665,810')+' sleep:500'+capture('level')+
        'click:610,350 sleep:70 double:610,350 sleep:900'+capture('full')+
        'sleep:2600'+capture('hidden')+'hover:720,390 sleep:400'+capture('awake')+
        'click:720,390 sleep:720'+capture('surface-play')+'click:720,390 sleep:720'+capture('surface-pause')+
        'click:610,350 sleep:70 double:610,350 sleep:1100'+capture('restored')+
        (max?'click:1232,735':'click:912,665')+' sleep:1100'+capture('button')+
        'click:1583,930 sleep:1000'+capture('minimize')+'double:610,350 sleep:1000 escape sleep:1100'+capture('escape') :
        (max?'drag:1010,190,960':'drag:695,180,650')+' sleep:500'+capture('level'))+
      (media==='mp4' ? (max ? 'click:1290,735' : 'click:978,665') :
        (max ? 'click:1055,201' : 'click:754,191'))+
      ' sleep:1000'+capture('saved')+'escape sleep:900 '+
      (media==='mp4' ? 'click:'+(max?'688,697':'460,595')+' sleep:900'+capture('failure')+
        'click:'+(max?'415,198':'122,188')+' sleep:1500'+capture('retry')+'escape sleep:400' : '') :
      'hover:750,420 drop:large.txt,test.bin sleep:1100' + capture('bad') +
    'hover:750,420 drop:test.txt,test.png sleep:1200' + capture('files') + (previews ? 'type:https://example.org/video sleep:300 ' : '') + (previews ? 'enter sleep:550'+capture('uploading')+'sleep:3100' : 'enter sleep:3500') + capture('sent') + (previews ? 'f6 sleep:500 enter sleep:700'+capture('actions')+'escape sleep:600 click:'+(max?'795,520':'540,420')+' sleep:700'+capture('picture')+'click:'+(max?'1510,120':'935,112')+' sleep:1500 escape sleep:450 click:'+(max?'750,393':'501,305')+' sleep:2200'+capture('visit')+'click:'+(max?'1300,735':'978,665')+' sleep:1100'+capture('link-download') : ''))
  let previewRequests = 0
  let imageDownloads = 0
  let saveRequests = 0
  const saveAs = process.argv.includes('--save-as')
  let videoLoads = 0
  const icons = process.argv.includes('--icons')
  let creates=0, patches=0, saved=0
  const iconTargets = new Set()
  let expectedIcon
  const grants = new Map()
  const rejected = []
  const proxy = createServer(async (req,res) => {
    if (discard && req.method === 'POST' && req.url.endsWith('/uploads/presign')) {
      let body = ''
      for await (const chunk of req) body += chunk
      rejected.push(JSON.parse(body).mime_type)
      res.writeHead(400, {'content-type':'application/json'})
      return res.end(JSON.stringify({error:{code:'BAD_REQUEST',message:'Định dạng tệp không được hỗ trợ.'}}))
    }
    if (icons && req.method==='POST' && req.url.endsWith('/channels')) creates++
    const save = icons && req.method==='PATCH' && /\/channels\/\d+$/.test(req.url)
    if (save) iconTargets.add(req.url)
    if (save && ++patches===1) {
      req.resume()
      res.writeHead(503,{'content-type':'application/json'})
      return res.end(JSON.stringify({message:'Temporary QA outage'}))
    }
    if (media === 'mp4' && req.url.startsWith('/files/') && ++videoLoads === 3) {
      res.writeHead(503, {'Content-Type':'application/json'})
      return res.end(JSON.stringify({message:'Temporary QA outage'}))
    }
    if (previews && req.url.endsWith('/link-previews')) {
      previewRequests++
    }
    if (req.method === 'PUT' && grants.has(req.url)) {
      if (previews || media) await wait(1500)
      const grant = grants.get(req.url)
      const bytes = []
      for await (const chunk of req) bytes.push(chunk)
      for (const [key,value] of Object.entries(grant.required_headers)) assert.equal(req.headers[key],value)
      if (icons) assert.ok(Buffer.concat(bytes).equals(expectedIcon))
      const result = await uploadSigned(grant,Buffer.concat(bytes))
      res.writeHead(result.status)
      return res.end()
    }
    const upstream = forward({hostname:api.hostname,port:api.port,path:req.url,method:req.method,
      headers:{...req.headers,host:api.host,'accept-encoding':'identity'}},async response=>{
      if (save && response.statusCode===200) saved++
      if (previews && req.url.startsWith('/files/') && response.statusCode === 200) imageDownloads++
      if ((media || previews || saveAs) && req.url.includes('/attachments/') && req.url.endsWith('/url') && response.statusCode === 200) {
        const chunks = []
        for await (const chunk of response) chunks.push(chunk)
        const grant = JSON.parse(Buffer.concat(chunks))
        if (saveAs) saveRequests++
        const url = new URL(grant.url, origin)
        assert(url.pathname.startsWith('/files/'))
        res.setHeader('Content-Type','application/json')
        return res.end(JSON.stringify({...grant,url:origin+url.pathname+url.search}))
      }
      if (req.url.endsWith('/uploads/presign') && response.statusCode === 200) {
        const chunks = []
        for await (const chunk of response) chunks.push(chunk)
        const grant = JSON.parse(Buffer.concat(chunks))
        const path = '/upload/'+grant.upload_id
        grants.set(path,grant)
        res.setHeader('Content-Type','application/json')
        return res.end(JSON.stringify({...grant,put_url:origin+path}))
      }
      res.writeHead(response.statusCode,response.headers)
      response.pipe(res)
    })
    upstream.on('error',()=>res.destroy())
    req.pipe(upstream)
  })
  const sockets = forwardSockets(proxy,api)
  await new Promise(r => proxy.listen(0,'127.0.0.1',r))
  const origin = 'http://127.0.0.1:'+proxy.address().port
  if (discard) {
    const label = max?'max78':'std78'
    const start = Date.now()
    const shot = name => ' shot:'+label+'-'+name+' '
    const remove = max?'click:789,741 sleep:800 ':'click:550,642 sleep:800 '
    const keep = max?'click:970,253 sleep:950 ':'click:667,243 sleep:950 '
    const confirm = max?'click:1038,253 sleep:1200 ':'click:735,243 sleep:1200 '
    const sequence = 'sleep:3000 ctrl-a type:'+reader.username+' tab type:'+reader.password+
      ' enter sleep:3500 ctrl-k sleep:500 type:tai sleep:500 enter sleep:1800 '+
      'hover:750,420 drop:clip.mp4 sleep:1150 enter sleep:3000'+shot('failed')+
      remove+shot('confirm')+keep+shot('kept')+remove+confirm+shot('cleared')+
      'sleep:850 type:AfterDiscard enter sleep:2600'
    const env = {...process.env,USERNAME:label,SPACELESS_QA_SCALE:'100',SPACELESS_QA_DATA:data,
      SPACELESS_QA_DEVICES:'440',SPACELESS_DESKTOP_LOCAL_API:origin+'/api/v1',
      SPACELESS_SCREENSHOT:resolve(dir,label+'-sent.png'),SPACELESS_QA_KEYS:sequence,
      RUST_BACKTRACE:'1'}
    delete env.SPACELESS_QA_KEEP
    const app = spawn(resolve('desktop/target/debug/spaceless.exe'),max?['--maximized']:[],{
      env,timeout:45000,stdio:['ignore','ignore','pipe']})
    let log = ''
    app.stderr.setEncoding('utf8').on('data',chunk=>{ log+=chunk })
    try {
      const done = once(app,'close')
      const queue = async () => {
        const saved = JSON.parse(await readFile(resolve(data,'account-'+reader.id+'.json'),'utf8'))
        return saved.outbox[room.room_id] || []
      }
      const states = []
      for (const name of ['kept','cleared']) {
        const path = resolve(dir,label+'-'+name+'.png')
        while (app.exitCode === null && app.signalCode === null && !((await stat(path).catch(()=>null))?.mtimeMs>=start)) await wait(80)
        if (app.exitCode === null) states.push((await queue()).length)
      }
      const [code] = await done
      if (code !== 0) console.log(log.split(/\r?\n/).filter(row=>/panicked|already being updated|workspace::chat|workspace::act/.test(row)).slice(0,12).join('\n'))
      assert.equal(code,0)
      assert.deepEqual(rejected,['video/mp4'])
      assert.deepEqual(states,[1,0])
      for (const name of ['failed','confirm','kept','cleared','sent']) assert.ok((await stat(resolve(dir,label+'-'+name+'.png'))).mtimeMs>=start)
      assert.equal((await queue()).length,0)
      const {body} = await request('GET','/rooms/'+room.room_id+'/messages',{token})
      assert.deepEqual(body.items.map(item=>item.content),['AfterDiscard'])
      console.log('PASS rejected MP4, confirmed discard, empty outbox and subsequent send')
      return
    } finally {
      for(const socket of sockets) socket.destroy()
      proxy.close()
      proxy.closeAllConnections()
    }
  }
  if (saveAs) {
    const label = max?'max92':'std92'
    const other = resolve(data,'other','chosen.txt')
    await mkdir(resolve(data,'other'))
    const shot = name=>' shot:'+label+'-'+name+' '
    const file = ' click:'+(max?'720,710':'470,610')+' sleep:600 '
    const choose = ' click:'+(max?'735,805':'485,704')+' sleep:4500 '
    const sequence = 'sleep:3000 ctrl-a type:'+reader.username+' tab type:'+reader.password+
      ' enter sleep:3500 ctrl-k sleep:500 type:tai sleep:500 enter sleep:1800 hover:750,420 drop:test.txt sleep:1200 enter sleep:3000'+
      shot('sent')+file+shot('menu')+choose+shot('cancel')+file+choose
    const app = spawn(resolve('desktop/target/debug/spaceless.exe'),max?['--maximized']:[],{
      env:{...process.env,USERNAME:label,SPACELESS_QA_SCALE:'100',SPACELESS_QA_DATA:data,
        SPACELESS_DESKTOP_LOCAL_API:origin+'/api/v1',SPACELESS_SCREENSHOT:resolve(dir,label+'-saved.png'),SPACELESS_QA_KEYS:sequence},
      timeout:55000,stdio:['ignore','ignore','inherit']})
    const helper = spawn('powershell.exe',['-NoProfile','-File',resolve('desktop/qa-save.ps1'),'-AppId',String(app.pid),'-Destination',other],
      {windowsHide:true,stdio:'inherit',timeout:50000})
    try {
      const [done,handled] = await Promise.all([once(app,'exit'),once(helper,'exit')])
      assert.equal(done[0],0)
      assert.equal(handled[0],0)
      assert.equal(saveRequests,1)
      assert.equal(await readFile(other,'utf8'),'SpaceLess QA')
      assert.equal(await stat(resolve(data,'test (1).txt')).catch(()=>null),null)
      return
    } finally {
      for(const socket of sockets) socket.destroy()
      proxy.close()
      proxy.closeAllConnections()
    }
  }
  if (icons) {
    try {
      const click = (x,y) => ' click:'+(x+(max?303:0))+','+(y+(max?10:0))+' sleep:750 '
      for (const ext of ['jpg','webp','png','large']) {
        const prefix = (max?'max':'std')+'31-'+ext
        const shot = name=>' shot:'+prefix+'-'+name+' '
        const file = resolve(data,ext==='large'?'large.txt':'test.'+ext)
        if (ext==='jpg') await writeFile(file,await readFile('desktop/fixtures/avatars.jpg'))
        if (ext==='webp') await writeFile(file,Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==','base64'))
        if (ext==='large') await truncate(file,2000001)
        expectedIcon = await readFile(file)
        const pick = click(495,281)
        const before = creates
        const keys='sleep:2800 ctrl-a type:'+reader.username+' tab type:'+reader.password+' enter sleep:3500 click:45,'+(max?742:640)+' sleep:800 type:Icon'+ext+
          pick+shot('picked')+(ext==='large'?'escape':pick+shot('clear')+pick+click(720,392)+'sleep:1500'+shot('result')+
            (ext==='jpg'?click(700,405)+'sleep:1800':''))+' sleep:600'
        const app = spawn(resolve('desktop/target/debug/spaceless.exe'),max?['--maximized']:[],{
          env:{...process.env,USERNAME:prefix,SPACELESS_QA_SCALE:'100',SPACELESS_QA_FILE:file,SPACELESS_QA_DATA:resolve(data,ext),
            SPACELESS_DESKTOP_LOCAL_API:origin+'/api/v1',SPACELESS_SCREENSHOT:resolve(dir,prefix+'-end.png'),SPACELESS_QA_KEYS:keys},
          stdio:['ignore','ignore','inherit'],timeout:65000})
        assert.equal((await once(app,'exit'))[0],0)
        console.log(ext,creates,patches,saved,grants.size)
        assert.equal(creates-before,ext==='large'?0:1)
        assert.equal(saved,creates)
      }
      assert.equal(patches,4)
      assert.equal(iconTargets.size,3)
      assert.equal(grants.size,4)
      return
    } finally {
      for (const socket of sockets) socket.destroy()
      proxy.close()
      proxy.closeAllConnections()
    }
  }
  const child = spawn(resolve('desktop/target/debug/spaceless.exe'), max ? ['--maximized'] : [], {
    env:{ ...process.env, USERNAME:prefix+'Drop', SPACELESS_QA_SCALE:'100',
      SPACELESS_DESKTOP_LOCAL_API:origin+'/api/v1',SPACELESS_QA_DATA:data,
      SPACELESS_SCREENSHOT:resolve(dir,prefix+'-end.png'),SPACELESS_QA_KEYS:keys },stdio:['ignore','ignore','inherit'] })
  try {
    assert.equal((await once(child,'exit'))[0],0)
  } finally {
    for(const socket of sockets) socket.destroy()
    proxy.close()
    proxy.closeAllConnections()
  }
  const {body} = await request('GET','/rooms/'+room.room_id+'/messages',{token})
  assert.equal(body.items.length,1)
  if (media) {
    assert.deepEqual(body.items[0].attachments.map(f=>f.file_name), ['clip.'+media])
    assert((await readFile(resolve(data,'clip (1).'+media))).equals(await readFile(resolve(data,'clip.'+media))))
    return
  }
  assert.deepEqual(body.items[0].attachments.map(f=>f.file_name).sort(),['test.png','test.txt'])
  if (previews) {
    assert(imageDownloads > 0, 'Missing signed image download')
    assert.deepEqual(await readFile(resolve(data,'test (1).png')), poster)
    assert(previewRequests >= 2, 'Expected metadata and media requests')
    assert((await readFile(resolve(data,'video.mp4'))).equals(await readFile('desktop/target/colors.mp4')))
  }
}

async function verifyClipboard({api,account,request}) {
  const reader = await account()
  const {token} = reader
  await request('POST','/channels',{token,body:{channel_name:'Nhóm học'},status:201})
  const dir = resolve('docs/qa/gpui')
  await mkdir(dir,{recursive:true})
  const start = Date.now()
  const keys = 'sleep:3100 ctrl-a type:' + reader.username + ' tab type:' + reader.password +
    ' enter sleep:3600 click:44,255 sleep:650 click:295,32 sleep:550 shot:std86-menu sleep:4200 click:194,172 sleep:600 shot:std86-error' +
    ' sleep:5500 click:295,32 sleep:550 click:194,172 sleep:750 shot:std86-ok sleep:550'
  const child = spawn(resolve('desktop/target/debug/spaceless.exe'),[],{
    env:{...process.env, USERNAME:'Clipboard85', SPACELESS_QA_SCALE:'100',
      SPACELESS_DESKTOP_LOCAL_API:new URL('/api/v1',api).href,SPACELESS_QA_DATA:resolve('desktop/target/clip-'+start),
      SPACELESS_SCREENSHOT:resolve(dir,'std86-end.png'),SPACELESS_QA_KEYS:keys },stdio:['ignore','ignore','inherit'] })
  const done = once(child,'exit')
  const command = `Add-Type -AssemblyName System.Windows.Forms
Add-Type -Name ClipboardProbe -Namespace QA -MemberDefinition '
[DllImport("user32.dll")] static extern bool OpenClipboard(IntPtr w);
[DllImport("user32.dll")] static extern bool CloseClipboard();
public static void Hold(string path, IntPtr hwnd) {
 if(!OpenClipboard(hwnd))throw new Exception("Clipboard busy");
 try {
  Console.WriteLine("locked "+DateTime.Now.ToString("T"));
  var start = DateTime.UtcNow;
  for(int i=0;i<160 && System.IO.File.GetLastWriteTimeUtc(path)<start.AddMilliseconds(1);i++)System.Threading.Thread.Sleep(60);
  Console.WriteLine("released "+DateTime.Now.ToString("T"));
 } finally { CloseClipboard(); }
}'
$form = New-Object System.Windows.Forms.Form
try { [QA.ClipboardProbe]::Hold($env:SPACELESS_QA_CHECKPOINT,$form.Handle) } finally { $form.Dispose() }`
  try {
    while (child.exitCode === null && Date.now()-start < 40000) {
      if ((await stat(resolve(dir,'std86-menu.png')).catch(()=>null))?.mtimeMs >= start) break
      await wait(60)
    }
    assert.equal(child.exitCode,null)
    const lock=spawn('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(command,'utf16le').toString('base64')],{windowsHide:true,stdio:'inherit',env:{...process.env,SPACELESS_QA_CHECKPOINT:resolve(dir,'std86-error.scale')}})
    assert.equal((await once(lock,'exit'))[0],0)
    assert.equal((await done)[0],0)
  } finally {
    if(child.exitCode===null) child.kill()
  }
}
