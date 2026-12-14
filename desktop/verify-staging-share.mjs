import {readFileSync,mkdirSync,statSync,copyFileSync} from 'node:fs'
import {parseEnv} from 'node:util'
import {resolve} from 'node:path'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {once} from 'node:events'
import {setTimeout as wait} from 'node:timers/promises'
import {database,registerAccounts,marker,json,removeUsers,api} from '../server/cloudflare-api/staging-qa.mjs'
const cfg=parseEnv(readFileSync(process.env.SPACELESS_STAGING_ENV,'utf8'))
process.env.DATABASE_URL=cfg.DATABASE_URL
const db=database()
import {webcrypto} from 'node:crypto'
const mark=marker('gmed')
const clients=[]
const shot=n=>resolve('docs/qa/gpui/'+n+'.png')
const log=(...a)=>console.log(...a)
const ownerNames=[mark+'_0',mark+'_1']
const owned=async()=> (await db.query('select id::text from users where username=any($1::text[])',[ownerNames])).rows.map(r=>r.id)
let room,started=false
async function manage(method){
 const host=new URL(cfg.LIVEKIT_URL)
 if(!/^[a-z0-9-]+\.livekit\.cloud$/.test(host.host)||!room)throw Error('host')
 const enc=o=>Buffer.from(JSON.stringify(o)).toString('base64url')
 const now=Math.floor(Date.now()/1000)
 const name='room-'+room
 const video=method==='ListRooms'?{roomList:true}:method==='DeleteRoom'?{roomCreate:true}:{roomAdmin:true,room:name}
 const d=enc({alg:'HS256',typ:'JWT'})+'.'+enc({iss:cfg.LIVEKIT_API_KEY,sub:mark,nbf:now-5,exp:now+60,video})
 const key=await webcrypto.subtle.importKey('raw',Buffer.from(cfg.LIVEKIT_API_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign'])
 const signature=await webcrypto.subtle.sign('HMAC',key,Buffer.from(d))
 const token=d+'.'+Buffer.from(signature).toString('base64url')
 const res=await fetch('https://'+host.host+'/twirp/livekit.RoomService/'+method,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(method==='ListRooms'?{names:[name]}:{room:name}),signal:AbortSignal.timeout(10000)})
 if(res.status===404)return []
 if(!res.ok)throw Object.assign(Error('room'),{code:'LK'+res.status})
 const body=await res.json();return method==='ListRooms'?(body.rooms||[]).filter(r=>r.name===name):body.participants||[]
}
let fixture;
const reconnect=process.argv.includes('--reconnect');
const sound=process.argv.includes('--sound')
const pcm=resolve('desktop/target/'+mark+'-output.pcm')
function soundSteps(n) {
 const back='ctrl-shift-l sleep:3500 ctrl-k sleep:500 type:hoc%20nhom enter sleep:6000 ctrl-shift-m '
 return n
   ? 'ctrl-shift-m sleep:14000 '+back+'sleep:19000 '+back+'sleep:11000 ctrl-shift-l sleep:2000'
   : 'sleep:13000 shot:@-playing click:648,745 sleep:1300 shot:@-muted sleep:24000 shot:@-quiet click:648,745 sleep:1300 shot:@-on sleep:27000 shot:@-heard ctrl-shift-l sleep:2000'
}
async function checkSound() {
 const started=Date.now()
 const marks={}
 const peers=[]
 while(Date.now()-started<145000 && clients.some(c=>c.proc.exitCode===null)){
   await wait(1000)
   const offset=statSync(pcm,{throwIfNoEntry:false})?.size
   if(!offset) continue
   for(const step of ['muted','quiet']){
     if(!marks[step] && statSync(clientShot(0,step),{throwIfNoEntry:false})?.mtimeMs>started)
       marks[step]=offset
   }
   const active=(await manage('ListParticipants')).filter(p=>p.state==='ACTIVE')
   const count=active.length
   if(peers.at(-1)?.count!==count) peers.push({offset,count})
 }
 const data=readFileSync(pcm)
 const {muted,quiet}=marks
 log('speaker marks',marks,peers)
 if(!muted || !quiet || quiet-muted<48000*4*10) throw Object.assign(Error(),{code:'SHORT_MUTE'})
 const silence=data.subarray(muted,quiet-48000*4)
 const samples=measure(data.subarray(0,muted))
 const resumed=measure(data.subarray(quiet))
 const rejoined=peers.filter(p=>p.offset>muted && p.offset<quiet).map(p=>p.count)
 log('speaker output',{samples,resumed,rejoined,silent:silence.every(b=>b===0)})
 if(silence.some(b=>b!==0) || rejoined.join()!=='1,2' || samples.voice<20 || resumed.voice<20 ||
    samples.chimes!==2 || resumed.chimes!==1 || clients.some(c=>c.proc.exitCode!==0))process.exitCode=1
}

// Project 50 ms of the left channel onto the test tone and the second note of the join chime.
function measure(data){
 let voice=0,chimes=0,last=-10
 const frames=2400
 for(let n=0;(n+1)*frames*4<=data.length;n++){
   const level=hz=>{
     let x=0,y=0
     for(let i=0;i<frames;i++){
       const v=data.readInt16LE((n*frames+i)*4)
       const angle=2*Math.PI*hz*i/48000
       x+=v*Math.cos(angle)
       y+=v*Math.sin(angle)
     }
     return Math.hypot(x,y)*2/frames
   }
   if(level(440)>500) voice++
   if(level(880)>350){
     if(n-last>6) chimes++
     last=n
   }
 }
 return {voice,chimes}
}
const history=process.argv.includes('--history')
const sequences=[[],[]]
function historySteps(n){
 const input=n?'click:1490,34 ':'click:880,34 '
 const send=Array.from({length:101},(_,i)=>'type:'+(i+1)+' enter sleep:120').join(' ')
 const steps=n?'sleep:2500 shot:@-late type:102 enter sleep:4500':'sleep:900 '+send+' sleep:800 shot:@-sent sleep:40000'
 return input+steps+' shot:@-reply ctrl-shift-l sleep:2000'
}
async function checkHistory(second){
 const until=Date.now()+150000
 while(!sequences[0].length && clients[0].proc.exitCode===null && Date.now()<until) await wait(500)
 if(sequences[0][0]!==101) throw Object.assign(Error(),{code:'SENDER_HISTORY'})
 launch(second,1)
 await Promise.race([Promise.all(clients.map(c=>c.done)),wait(70000,undefined,{ref:false})])
 log('history',{sequences,exits:clients.map(c=>c.proc.exitCode)})
 if(sequences.some(seq=>seq.join()!=='101,102') || clients.some(c=>c.proc.exitCode!==0))process.exitCode=1
}
const wire=process.argv.includes('--wire')
const sent=[],received=[]
function wireSteps(n){
 return (n?'click:1490,34 sleep:23000 shot:@-limits sleep:27000 shot:@-resumed':'click:880,34 sleep:700 type:hello enter sleep:69000')+' ctrl-shift-l sleep:2200'
}
async function checkWire(){
 await Promise.race([Promise.all(clients.map(c=>c.done)),wait(120000,undefined,{ref:false})])
 const reconnectAt=received.indexOf('QA-LK reconnected')
 const valid='QA-WIRE merge 4 true false'
 const passed=sent.join()==='12000,12001,2000000,2000001,512' &&
    received.includes('QA-WIRE merge 1 false false') &&
    received.indexOf(valid)>=0 && received.indexOf(valid)<reconnectAt && received.lastIndexOf(valid)>reconnectAt &&
    !received.some(line=>line.endsWith(' true')) && clients.every(c=>c.proc.exitCode===0)
 log('wire',{sent,passed,exits:clients.map(c=>c.proc.exitCode)})
 if(!passed) process.exitCode=1
}
const conflict=process.argv.includes('--conflict')
const traces=[[],[]]
function sceneSteps(n){
 const a='click:772,34 sleep:6500 ctrl-shift-j sleep:9500 shot:@-version sleep:8000 shot:@-nonce sleep:3500 ctrl-a sleep:500 delete sleep:12500'
 const b='click:1375,34 sleep:11000 ctrl-shift-k sleep:3000 shot:@-version sleep:3000 ctrl-shift-u sleep:4500 shot:@-nonce sleep:12000 ctrl-shift-j sleep:4500'
 return (n?b:a)+' shot:@-deleted sleep:2000 ctrl-shift-l sleep:2000'
}
async function checkScene(){
 await Promise.race([Promise.all(clients.map(c=>c.done)),wait(110000,undefined,{ref:false})])
 const deletion=traces[1][3]
 const edits=['2 50 1','2 50 1','2 30 1']
 // A deletes via the editor. B receives the deletion before replaying the stale edit.
 const passed=/^3 [0-9]+ 0$/.test(deletion) &&
   traces[0].join()===[...edits,deletion].join() &&
   traces[1].join()===[...edits,deletion,deletion].join() &&
   clients.every(c=>c.proc.exitCode===0)
 log('scene',{traces,passed})
 if(!passed)process.exitCode=1
}
const layers=process.argv.includes('--layers')
const scenes=[[],[]]
function layerSteps(n){
 const a='click:772,34 sleep:4200 r click:657,177 click:365,290 sleep:800 o click:734,177 click:427,327 sleep:2400 shot:@-front '+
   'sleep:4000 ctrl-[ sleep:2500 shot:@-back sleep:4500 ctrl-z sleep:2400 shot:@-undo '+
   'd click:630,284 sleep:700 a click:861,340 sleep:700 l click:375,513 sleep:700 '+
   'p drag:403,564,533 sleep:800 f click:874,475 sleep:800 t click:634,555 sleep:800 type:SpaceLess ctrl-enter '+
   'sleep:2300 shot:@-tools hover:690,457 drop:logo.png sleep:7000 shot:@-objects sleep:10000'
 const b='click:1375,34 sleep:8000 shot:@-front sleep:7000 shot:@-back sleep:7500 shot:@-undo sleep:18000 shot:@-objects sleep:8000'
 return (n?b:a)+' ctrl-shift-l sleep:2000'
}
async function checkLayers(){
 await Promise.race([Promise.all(clients.map(c=>c.done)),wait(115000,undefined,{ref:false})])
 const expected=['rectangle,ellipse','ellipse,rectangle','rectangle,ellipse']
 const kinds='arrow,diamond,ellipse,frame,freedraw,image,line,rectangle,text'
 const matches=scenes.map(scene=>{
   let at=0
   return expected.map(order=>{
     while(at<scene.length && !scene[at].startsWith(order+' '))at++
     return scene[at++]
   })
 })
 const last=scenes[0].at(-1)
 const passed=last && last.split(' ')[0].split(',').sort().join()===kinds &&
   last===scenes[1].at(-1) && matches[0].every((s,i)=>s && s===matches[1][i]) &&
   clients.every(c=>c.proc.exitCode===0)
 log('layers',{passed,orders:scenes.map(scene=>scene.map(line=>line.split(' ')[0])),same:last===scenes[1].at(-1)})
 if(!passed)process.exitCode=1
}
const tag=layers?'stg122':conflict?'stg123':wire?'stg126':history?'stg112':sound?'stg105':reconnect?'stg101':'stg117';
const phases=[];
let joins=0;
mkdirSync(resolve('docs/qa/gpui'),{recursive:true});
const title='SpaceLess QA '+mark;
const clientShot=(n,s)=>shot(tag+'-'+(n?'b':'a')+'-'+s);
const fx = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$decoy = New-Object System.Windows.Forms.Form
$decoy.Show()
$decoy.Close()
$form = New-Object System.Windows.Forms.Form
$form.Text = '${title}'
$form.StartPosition = 'Manual'
$form.Location = New-Object System.Drawing.Point (60, 60)
$form.Size = New-Object System.Drawing.Size (1440,810)
$form.BackColor = [System.Drawing.Color]::FromArgb(160,30,170)
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 450
$timer.Add_Tick({ $form.BackColor = if ($form.BackColor.B -eq 170) { [System.Drawing.Color]::FromArgb(160,75,230) } else { [System.Drawing.Color]::FromArgb(160,30,170) } })
$timer.Start()
[System.Windows.Forms.Application]::Run($form)
`;
function launch(a,n){
 const name=tag+'-'+(n?'b':'a');
 const env={...process.env,USERNAME:mark+n,SPACELESS_DESKTOP_STAGING:'1',SPACELESS_QA_DATA:resolve('desktop/target/'+mark+n),SPACELESS_QA_DEVICES:n?'660':'440',SPACELESS_QA_SCALE:'100',SPACELESS_SCREENSHOT:clientShot(n,'end')};
 for(const key of ['SPACELESS_QA_CALL','SPACELESS_QA_KEEP','SPACELESS_DESKTOP_LOCAL_API','SPACELESS_DESKTOP_STAGING_TOKEN','DATABASE_URL','SPACELESS_STAGING_ENV','LIVEKIT_API_KEY','LIVEKIT_API_SECRET'])delete env[key];
 delete env.SPACELESS_QA_LAYERS
 if(layers){
   env.SPACELESS_QA_LAYERS='1'
   mkdirSync(env.SPACELESS_QA_DATA,{recursive:true})
   copyFileSync('packaging/logo.png',resolve(env.SPACELESS_QA_DATA,'logo.png'))
 }
 delete env.SPACELESS_QA_CONFLICT
 if(conflict) env.SPACELESS_QA_CONFLICT='1'
 delete env.SPACELESS_QA_WIRE
 if(wire) env.SPACELESS_QA_WIRE=n?'receive':'send'
 delete env.SPACELESS_QA_HISTORY
 if(history) env.SPACELESS_QA_HISTORY='1'
 delete env.SPACELESS_QA_SOUND
 if(sound && !n) env.SPACELESS_QA_SOUND=pcm
 if(sound && n) env.SPACELESS_QA_DEVICES='440'
 delete env.SPACELESS_QA_RECONNECT
 if(fixture) Object.assign(env,{SPACELESS_QA_CAPTURE_WINDOW:title,SPACELESS_QA_CAPTURE_PID:String(fixture.pid)})
 if(reconnect && !n) env.SPACELESS_QA_RECONNECT='1'
 const login='sleep:4200 ctrl-a type:'+a.username+' tab type:'+encodeURIComponent(a.password)+' enter sleep:5000 ctrl-k sleep:500 type:hoc%20nhom enter sleep:7300 shot:'+name+'-joined ';
 const start='click:544,745 sleep:2200 click:310,260 sleep:700 click:649,380 sleep:400 click:839,450 '
 const aSteps='sleep:2200 '+start+'sleep:10500 shot:@-live sleep:65000 shot:@-long sleep:8500 click:544,745 sleep:6700 shot:@-stopped '+start+'sleep:13000 shot:@-again sleep:8500 ctrl-shift-l sleep:5500 shot:@-left sleep:5500'
 const bSteps='sleep:15500 shot:@-receive sleep:1300 shot:@-frame sleep:61800 shot:@-long sleep:16200 shot:@-stopped sleep:15200 shot:@-again sleep:17000 shot:@-left ctrl-shift-l sleep:1200'
 env.SPACELESS_QA_KEYS=login+(layers?layerSteps(n):conflict?sceneSteps(n):wire?wireSteps(n):history?historySteps(n):sound?soundSteps(n):reconnect?'ctrl-shift-m sleep:9000 shot:@-resume sleep:17000 shot:@-full '+(n?'sleep:1000 ':'click:680,468 sleep:1000 ')+'sleep:12000 shot:@-return sleep:3000 ctrl-shift-l sleep:3000':n?bSteps:aSteps).replaceAll('@',name);
 const proc=spawn(resolve('desktop/target/debug/spaceless.exe'),n?['--maximized']:[],{env,stdio:['ignore','ignore',reconnect||history||wire||conflict||layers?'pipe':'ignore']});
 if(proc.stderr) {
   const lines=createInterface({input:proc.stderr})
   lines.on('line',line=>{
     if(layers && /^QA-LAYERS [a-z,]+ [a-f0-9]{64}$/.test(line))scenes[n].push(line.slice(10))
     if(conflict && /^QA-SCENE [0-9 ]+$/.test(line)){
       traces[n].push(line.slice(9))
       log(name,line)
     }
     if(wire && /^QA-WIRE [a-z0-9 ]+$/.test(line)){
       log(name,line)
       if(!n && line.endsWith(' true'))sent.push(Number(line.split(' ')[2]))
       if(n)received.push(line)
     }
     if(wire && n && line==='QA-LK reconnected')received.push(line)
     if(history && /^QA-HISTORY (101|102)$/.test(line)){
       sequences[n].push(Number(line.slice(11)))
       log(name,line)
     }
     if(/^QA-LK [a-zA-Z ]+$/.test(line)) log(name,line)
     if(!n && line==='QA-LK joined') joins++
     if(!n && /^QA-LK (reconnecting|reconnected)$/.test(line)) phases.push(line.slice(6))
   })
 }
 const done=once(proc,'exit');
 clients.push({proc,done});
}
log('run',mark);
let channelId;
try {
 await db.connect();
 if ((await owned()).length) throw Object.assign(Error(),{code:'COLLISION'});
 started=true;
 const [first,second]=await registerAccounts(mark,2,n=>({full_name:n?'Minh Bình':'Hoài An'}));
 const {channel}=await json('/channels',{token:first.token,body:{channel_name:'QA '+mark},status:201});
 channelId=channel.channel_id;
 const path='/channels/'+channelId;
 await json('/channel-links/'+channel.invite_code+'/join',{method:'POST',token:second.token});
 room=(await json(path+'/rooms',{token:first.token,body:{room_name:'Học nhóm',type:'VOICE',is_private:true,member_ids:[second.id]},status:201})).room_id;
 log('private voice created');
 if(!layers && !conflict && !wire && !history && !reconnect && !sound){
 fixture=spawn('powershell.exe',['-NoProfile','-Sta','-NonInteractive','-Command',fx],{windowsHide:true,stdio:'ignore'});
 await wait(1300);
 if(fixture.exitCode!==null) throw Object.assign(Error(),{code:'FIXTURE_EXIT'});
 }
 await json(path,{method:'PATCH',token:first.token,body:{join_mode:'PRIVATE'}});
 launch(first,0);
 if(!history){
   await wait(wire?13000:sound?4900:1100);
   launch(second,1);
 }
 if(layers){
   await checkLayers()
 } else if(conflict){
   await checkScene()
 } else if(wire){
   await checkWire()
 } else if(history){
   await checkHistory(second)
 } else if(sound){
   await checkSound()
 } else if(reconnect){
   const until=Date.now()+75000
   let restored=false
   while(Date.now()<until && clients.every(c=>c.proc.exitCode===null)){
     await wait(1800)
     const active=(await manage('ListParticipants')).filter(p=>p.state==='ACTIVE')
     log('active',active.length,'tracks',active.map(p=>p.tracks?.length||0))
     if((phases.length===4 || joins===2) && active.length===2) restored=true
   }
   await Promise.race([Promise.all(clients.map(c=>c.done)),wait(6000,undefined,{ref:false})])
   log('reconnect',{phases,joins,restored,exits:clients.map(c=>c.proc.exitCode)})
   const recovered=phases.join()==='reconnecting,reconnected,reconnecting,reconnected' ||
     (phases.join()==='reconnecting,reconnected,reconnecting' && joins===2)
   if(!restored || !recovered || clients.some(c=>c.proc.exitCode!==0))process.exitCode=1
 } else {
 let periods=[], previous=false;
 let tracks=0, peak=0, ended=false, firstTrackAt, lastTrackAt;
 for(let i=0;i<110&&clients.some(c=>c.proc.exitCode===null);i++){
   await wait(1800);
   const result=await manage('ListParticipants');
   const active=result.filter(p=>p.state==='ACTIVE');
   peak=Math.max(peak,active.length);
   const screen=active.flatMap(p=>(p.tracks||[]).filter(t=>t.source==='SCREEN_SHARE'));
   if(screen.length){
     tracks++
     lastTrackAt=Date.now()
     firstTrackAt??=lastTrackAt
     if(screen.length!==1 || screen[0].width!==1280 || screen[0].height!==720 || screen[0].layers?.length!==2) {
       throw Object.assign(Error(),{code:'UNEXPECTED_SCREEN_FORMAT'})
     }
     if(!previous) {
       periods.push({start:lastTrackAt})
       log('published',screen.map(t=>[t.width,t.height,t.mimeType,t.layers?.length]))
     }
     periods.at(-1).duration=lastTrackAt-periods.at(-1).start
   } else if(previous) {
     if(active.length!==3-periods.length)process.exitCode=1
     ended=true
     log('stopped',periods.at(-1).duration,'ms, active participants',active.length)
   }
   previous=!!screen.length
 }
 await Promise.race([Promise.all(clients.map(c=>c.done)),wait(6000,undefined,{ref:false})]);
 log('result',JSON.stringify({exits:clients.map(c=>c.proc.exitCode),peak,screenSamples:tracks,screenRemoved:ended,observedMs:lastTrackAt-firstTrackAt}));
 log('staging active sessions',(await db.query("select count(*) from voice_sessions where room_id=$1 and state in ('CONNECTING','ACTIVE','CONNECTED')",[room])).rows[0].count);
 if(periods.length!==2 || previous || periods[0].duration<60000 || peak<3 || !tracks || !ended || clients.some(c=>c.proc.exitCode!==0))process.exitCode=1;
 }
} catch(e) { log('failed',e.name,e.code,e.status,e.cause?.code); process.exitCode=1; }
finally {
 if(fixture?.exitCode===null)fixture.kill();
 for(const c of clients)if(c.proc.exitCode===null && c.proc.signalCode===null)c.proc.kill();
 await Promise.allSettled(clients.map(c=>c.done));
 if(room) try {
  await manage('DeleteRoom');
  const remaining=(await manage('ListRooms')).length;log('LiveKit rooms remaining',remaining);
  if(remaining)process.exitCode=1;
 }catch(e){log('room cleanup',e.code);process.exitCode=1;}
 if(started) try {
  const ids=await owned();
  const removed=ids.length?await removeUsers(db,ids):0;
  const remaining=(await owned()).length;
  const active=room?(await db.query('select count(*) from voice_sessions where room_id=$1',[room])).rows[0].count:'0';
  const channelLeft=channelId?(await db.query('select count(*) from channels where id=$1',[channelId])).rows[0].count:'0';
  log('staging cleanup',{accountsRemoved:removed,accountsRemaining:remaining,sessionsRemaining:active,channelsRemaining:channelLeft});
  if(remaining || active!=='0' || channelLeft!=='0')process.exitCode=1;
 }catch(e){log('cleanup failed',e.code);process.exitCode=1;}
 await db.end();
}
