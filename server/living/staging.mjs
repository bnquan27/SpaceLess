import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {fileURLToPath} from 'node:url'
import {mkdir,access} from 'node:fs/promises'
import {database,registerAccounts,channelWithRooms,clientId,cleanupRun,json,marker,tool} from '../cloudflare-api/staging-qa.mjs'

const desktop=fileURLToPath(new URL('../../desktop/',import.meta.url))
const mark=marker('lcqa')
const db=database()
const url='https://spaceless-staging-living.whgaming200.workers.dev/rooms/'
const sample='Mở đơn trà sữa cho cả nhóm'
let owner,member,room,other,huy,minh
const call=async(op,who=owner,status=200,id=room,body)=>{
  const r=await fetch(url+id+'/'+op,{method:'POST',body:body?JSON.stringify(body):undefined,headers:{authorization:'Bearer '+who.token,'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(20000)})
  console.log(op,r.status)
  assert.equal(r.status,status)
  return status===200?r.json():null
}
const send=async (content,who=owner)=>json('/rooms/'+room+'/messages',{token:who.token,status:201,body:{content,client_id:clientId(),upload_ids:[]}})
const gui=async(keys,shot,actor=owner)=>{
  const data=desktop+'target/'+mark
  await mkdir(data+'/'+actor.id,{recursive:true})
  const env={...process.env,USERNAME:actor.username,SPACELESS_DESKTOP_STAGING:'1',SPACELESS_QA_LIVING:'1',SPACELESS_QA_LIVING_USER:actor.username,
    SPACELESS_QA_LIVING_PASSWORD:actor.password,SPACELESS_QA_LIVING_ROOM:room,SPACELESS_QA_DATA:data+'/'+actor.id,
    SPACELESS_QA_KEYS:keys,SPACELESS_SCREENSHOT:data+'/'+shot+'.png',SPACELESS_QA_SCALE:'100'}
  for(const key of ['SPACELESS_QA_KEEP','SPACELESS_DESKTOP_LOCAL_API','SPACELESS_QA_CONSENT'])delete env[key]
  const child=spawn(desktop+'target/debug/spaceless.exe',['--small'],{cwd:desktop,env,timeout:130000,stdio:['ignore','ignore','pipe']})
  child.stderr.on('data',chunk=>console.error(String(chunk).split('\n').filter(x=>/panicked at|^thread/.test(x)).join('').slice(0,160)))
  assert.equal((await once(child,'exit'))[0],0)
  await access(env.SPACELESS_SCREENSHOT)
}

const WebSocket=tool('ws')
function observe(base,room,token){
  const authorization='Bearer '+token
  const ws=new WebSocket(base.replace(/^http/,'ws')+room+'/stream',{headers:{authorization},handshakeTimeout:15000})
  let last,waiting,started,elapsed
  const history=[]
  const fail=e=>waiting?.reject(e)
  ws.on('error',fail)
  ws.on('close',()=>fail(new Error('socket closed')))
  ws.on('message',raw=>{
    const data=JSON.parse(raw)
    if(data.changed!==undefined){
      started=performance.now()
      ws.send(authorization)
      return
    }
    const {state}=data
    if(last&&state.version<last.version)return
    if(started)elapsed=Math.round(performance.now()-started)
    last=state
    history.push(state.version)
    if(waiting?.check(state))waiting.resolve(state)
  })
  return {
    history,latency:()=>elapsed,
    close:()=>ws.close(),
    async until(check,timeout=12000){
      if(last&&check(last))return last
      let timer
      try{
        return await new Promise((resolve,reject)=>{
          waiting={check,resolve,reject}
          timer=setTimeout(()=>reject(new Error('timeout waiting for snapshot after '+history.join(','))),timeout)
        })
      }finally{clearTimeout(timer);waiting=null}
    }
  }
}

async function checkMeal(say){
  const peer=observe(url,room,member.token)
  const separate=observe(url,other,member.token)
  let rejoined
  try{
    await Promise.all([peer.until(s=>s.active),separate.until(s=>!s.enabled)])
    const expected=new Date(Date.now()+7*3600000)
    const day=expected.toISOString().slice(0,10).split('-').reverse().join('/')
    const samples=['Tối nay đi ăn lẩu nhé ae','Mấy giờ vậy','7h nhé','Hẹn ở đâu','Tối nay đi ăn gì đi',
      'Ăn lẩu nhé','mấy giờ','8h được không','Thôi 8h bận rồi 9h đi','được 9h nhé','Ở đâu thế','hmm đi ăn chỗ quán gần nhà t đi']
    for(const text of samples){
      const state=await say(text)
      assert.equal(state.draft?.title,'Ăn lẩu',text)
      assert.equal(state.draft.place,undefined,text)
      const seen=await peer.until(s=>s.version===state.version)
      assert.deepEqual(seen.draft,state.draft)
      console.log('WS',state.version,seen.draft.time,peer.latency())
    }
    const current=await call('status')
    assert.equal(current.draft.time,'21:00, '+day)
    assert.equal(current.used,samples.length)
    rejoined=observe(url,room,owner.token)
    await rejoined.until(s=>s.draft?.time===current.draft.time)
    const message=encodeURIComponent('Chốt ở quán gần nhà t nhé')
    await Promise.all([
      gui('sleep:4000 shot:peer-before sleep:14500','peer-after',member),
      gui('sleep:7500 click:228,597 type:'+message+' enter sleep:8500','owner-after')
    ])
    const confirmed=await peer.until(s=>s.draft?.place==='quán gần nhà t')
    assert.equal(confirmed.draft.title,'Ăn lẩu')
    console.log('confirmed',confirmed.draft.time,peer.latency())
    const deadline=Math.ceil((Date.now()+25000)/60000)*60000
    const local=new Date(deadline+7*3600000).toISOString()
    const target=local.slice(11,16)+', '+local.slice(0,10).split('-').reverse().join('/')
    const update=await say('Đổi sang '+target.replace(', ',' ngày '))
    assert.equal(update.draft.expiresAt,deadline)
    assert.equal(update.draft.time,target)
    const received=await peer.until(s=>s.version===update.version)
    assert.deepEqual(received.draft,update.draft)
    const wait=deadline-Date.now()
    console.log('deadline',target,wait)
    const [expired]=await Promise.all([
      peer.until(s=>s.version>update.version&&!s.draft,wait+18000),
      rejoined.until(s=>s.version>update.version&&!s.draft,wait+18000),
      gui('sleep:4500 shot:scheduled sleep:'+wait,'expired',member)
    ])
    assert.equal(expired.active,true)
    assert.equal(expired.used,update.used)
    assert.equal(separate.history.length,1)
    assert.ok(!(await call('status')).draft)
    await call('withdraw',member)
    await rejoined.until(s=>!s.active)
    assert.equal((await call('status')).used,update.used)
    console.log('expired and revoked',expired.version,expired.used)
  }finally{
    peer.close()
    separate.close()
    rejoined?.close()
  }
}

async function checkDecisions(say){
  const peer=observe(url,room,member.token)
  try{
    await peer.until(s=>s.active)
    const day=new Date(Date.now()+31*3600000).toISOString().slice(0,10).split('-').reverse().join('/')
    const steps=[
      ['Tối mai ăn bún đeee'],
      ['Mấy giờ nhỉ',member],
      ['7h sáng mai đi'],
      ['7h sáng ai lại đi ăn bún',member],
      ['Ừ ha 7h tối nhé'],
      ['Mà quán nào v',member],
      ['Quán Bún Ba Miền nhé'],
      ['Ăn bún nhiều cũng chán hay đi ăn cơm'],
      ['Ok vậy ăn cơm nhé']
    ]
    for(const [i,[text,actor]] of steps.entries()){
      const state=await say(text,actor)
      assert.equal(state.used,i+1)
      const seen=await peer.until(s=>s.version===state.version)
      assert.deepEqual(seen.draft,state.draft)
      assert.equal(seen.draft.title,i<8?'Ăn bún':'Ăn cơm')
      assert.equal(seen.draft.place,i<6?undefined:'Quán Bún Ba Miền')
      if(i>=2)assert.equal(seen.draft.time,(i<4?'07:00, ':'19:00, ')+day)
      console.log('WS',i+1,seen.draft.title,seen.draft.place,seen.draft.time)
    }
    await call('withdraw',member)
    assert.ok(!(await call('status')).draft)
  }finally{
    peer.close()
  }
}

async function checkAttendance(say){
  const peer=observe(url,room,member.token)
  const sync=async state=>{
    const seen=await peer.until(s=>s.version===state.version)
    assert.deepEqual(seen.draft,state.draft)
    return state.draft
  }
  try{
    await peer.until(s=>s.active)
    const start=await say('Tối mai 7h ăn lẩu nhé')
    const first=await sync(start)
    assert.equal(first.participants?.length||0,0)
    await gui('sleep:5000 shot:empty sleep:500 click:689,210 sleep:8200','joined')
    const mine=await sync(await call('status'))
    assert.deepEqual(mine.participants,[owner.id])
    const both=await sync(await say('Cho mình đi với',member))
    assert.deepEqual(both.participants,[owner.id,member.id])
    assert.equal((await say('+1',member)).draft.revision,both.revision)
    await gui('sleep:4800 shot:both sleep:500 click:700,170 sleep:8200','left',member)
    const after=await call('status')
    assert.deepEqual((await sync(after)).participants,[owner.id])
    assert.equal(after.used,start.used)
    const back=await call('join',member,200,room,{revision:after.draft.revision,user:owner.id})
    assert.deepEqual((await sync(back)).participants,[owner.id,member.id])
    const out=await say('Mình không đi nữa',owner)
    assert.deepEqual((await sync(out)).participants,[member.id])
    assert.equal(out.used,start.used)
    await say('Nay bận rồi để hôm khác đi',member)
    await say('Dời sang 20h')
    const kept=await say('Vậy thôi hôm khác nhé')
    assert.equal((await sync(kept)).time.slice(0,5),'20:00')
    assert.deepEqual(kept.draft.participants,[member.id])
    await say('Nay bận rồi để hôm khác đi',member)
    for(let i=1;i<=20;i++)await send('Tin xen giữa '+i,i%2?owner:member)
    const watched=await say('Mình tham gia nhé')
    assert.deepEqual((await sync(watched)).participants,[member.id,owner.id])
    const blocked=await say('Vậy thôi hôm khác nhé',member)
    assert.deepEqual(blocked.draft,watched.draft)
    const final=await say('Vậy thôi hôm khác nhé')
    assert.ok(!(await sync(final)))
    assert.equal(final.used,kept.used)
    assert.ok(!(await call('status',member)).draft)
    console.log('attendance + cancellation after 22 intervening messages',start.used,after.used,kept.used,final.used)
    await call('withdraw',member)
    await peer.until(s=>!s.active)
  }finally{
    peer.close()
  }
}

async function checkCancel(say){
  const peer=observe(url,room,member.token)
  try{
    await peer.until(s=>s.active)
    const sync=async state=>{
      const seen=await peer.until(s=>s.version===state.version)
      assert.deepEqual(seen.draft,state.draft)
      assert.ok(seen.active)
    }
    const direct='Thôi hủy nhé'
    const later='Vậy thôi hôm khác nhé'
    const first=await say('Tối mai 7h ăn lẩu nhé')
    assert.ok(first.draft.expiresAt)
    await sync(first)
    const proposed=await say('Nay bận rồi để hôm khác đi',member)
    assert.deepEqual(proposed.draft,first.draft)
    await sync(proposed)
    const cancelled=await say(later)
    assert.ok(!cancelled.draft)
    assert.equal(cancelled.used,first.used)
    await sync(cancelled)
    console.log('postponement confirmed',first.used,cancelled.used)
    const second=await say('Tối mai 8h ăn nướng nhé')
    assert.equal(second.draft.title,'Ăn nướng')
    assert.notEqual(second.draft.id,first.draft.id)
    for(const [text,actor] of [[later,owner],[direct,member],['Thôi hủy nhé?',owner],['Đừng hủy nhé',owner]]){
      assert.deepEqual((await say(text,actor)).draft,second.draft)
    }
    const locked=await say('Ok vậy chốt nhé')
    assert.equal(locked.draft.locked,true)
    await sync(locked)
    const removed=await say(direct)
    assert.ok(!removed.draft)
    assert.equal(removed.used,locked.used)
    await sync(removed)
    assert.ok(!(await call('status',member)).draft)
    console.log('locked meal cancelled',locked.used,removed.used)
    await call('withdraw',member)
    await peer.until(s=>!s.active)
  }finally{
    peer.close()
  }
}

async function checkClosing(say){
  const peer=observe(url,room,member.token)
  try{
    await peer.until(s=>s.active)
    await say('Tối mai 7h ăn lẩu nhé')
    const venue=await say('Chốt ở Quán Mộc nhé')
    assert.equal(venue.draft.place,'Quán Mộc')
    const first=venue.draft.revision
    for(const [text,actor] of [['Ok vậy chốt nhé',member],['Ok vậy chốt nhé?'],['Chưa chốt nhé']]){
      const state=await say(text,actor)
      assert.equal(state.draft.revision,first)
    }
    const review=await say('Ok vậy ăn nướng nhé')
    assert.ok(review.draft.placeReview)
    const blocked=await say('Ok vậy chốt nhé')
    assert.equal(blocked.draft.revision,review.draft.revision)
    assert.equal(blocked.used,review.used)
    const ready=await call('keep-place',owner,200,room,{revision:review.draft.revision})
    const final=await say('Ok vậy chốt nhé')
    assert.equal(final.draft.locked,true)
    assert.equal(final.used,ready.used)
    assert.equal(final.draft.time,venue.draft.time)
    assert.equal(final.draft.place,venue.draft.place)
    assert.equal(final.draft.title,'Ăn nướng')
    const seen=await peer.until(s=>s.version===final.version)
    assert.deepEqual(seen.draft,final.draft)
    console.log('Locked on both accounts',seen.draft.title,seen.draft.place,seen.draft.time,'AI before/after',ready.used,final.used)
    await call('withdraw',member)
    await peer.until(s=>!s.active&&!s.draft)
  }finally{
    peer.close()
  }
}

async function checkVenue(say){
  const peer=observe(url,room,member.token)
  try{
    await peer.until(s=>s.active)
    const {draft}=await say('Tối mai 7h ăn lẩu nhé')
    for(const [name,expected] of [
      ['Lẩu tự do được không',undefined],['Hay là Lẩu tự do',undefined],
      ['Lẩu tự do nhé','Lẩu tự do'],['Quán Lẩu tự do','Quán Lẩu tự do'],['Lẩu tự do','Lẩu tự do']
    ]){
      const question=await say('Mà quán nào v',member)
      const state=await say(name)
      assert.equal(state.draft.place,expected)
      assert.equal(state.draft.time,draft.time)
      assert.equal(state.draft.title,draft.title)
      if(!expected)assert.equal(state.draft.revision,question.draft.revision)
      assert.deepEqual((await peer.until(s=>s.version===state.version)).draft,state.draft)
      console.log(name,'=>',state.draft.place)
    }
    await gui('sleep:5000 shot:expanded click:698,68 sleep:800 shot:folded click:707,68 sleep:1000','reopened')
    const changed=await say('Ok vậy ăn nướng nhé')
    assert.equal(changed.draft.placeReview,'Ăn lẩu')
    assert.equal(changed.draft.place,'Lẩu tự do')
    assert.equal(changed.used,12)
    await gui('sleep:4500','review')
    await call('withdraw',member)
    await peer.until(s=>!s.active)
  }finally{
    peer.close()
  }
}

async function checkPlaces(say){
  const peer=observe(url,room,member.token)
  const sync=async state=>{
    const seen=await peer.until(s=>s.version===state.version)
    assert.deepEqual(seen.draft,state.draft)
    return state.draft
  }
  try{
    await peer.until(s=>s.active)
    await say('Tối mai 7h ăn lẩu nhé')
    await say('Chọn quán nào nhỉ',member)
    const original=await sync(await say('Quán Lẩu Mộc nhé'))
    assert.equal(original.place,'Quán Lẩu Mộc')
    assert.ok(original.expiresAt)
    assert.equal((await say('Hay đi ăn nướng đi')).draft.revision,original.revision)
    const change=await say('Ok vậy ăn nướng nhé')
    const review=await sync(change)
    assert.equal(review.placeReview,'Ăn lẩu')
    assert.equal(review.title,'Ăn nướng')
    assert.equal(review.place,original.place)
    assert.equal(review.expiresAt,original.expiresAt)
    const body={revision:review.revision}
    await call('close',owner,409,room,body)
    await call('keep-place',member,403,room,body)
    await gui('sleep:4500','peer-review',member)
    await gui('sleep:4500 shot:confirm-place sleep:300 click:418,203 sleep:3600','place-kept')
    const kept=await call('status')
    const same=await sync(kept)
    assert.equal(same.placeReview,undefined)
    assert.equal(same.place,original.place)
    assert.equal(kept.used,change.used)
    await call('change-place',owner,409,room,body)
    const next=await say('Ok vậy ăn cơm gà nhé')
    assert.equal((await sync(next)).placeReview,'Ăn nướng')
    const save=process.argv.includes('--enter')?'enter':'click:428,245'
    await gui('sleep:4500 shot:second-change click:532,203 sleep:3000 shot:choose-place type:'+encodeURIComponent('Quán Hoa Mai')+' sleep:600 shot:entered-place '+save+' sleep:4000','place-saved')
    const saved=await call('status')
    const done=await sync(saved)
    assert.equal(done.place,'Quán Hoa Mai')
    assert.equal(done.placeReview,undefined)
    assert.equal(done.selectingPlaceAt,undefined)
    assert.equal(done.title,'Ăn cơm gà')
    assert.equal(done.expiresAt,original.expiresAt)
    assert.equal(saved.used,next.used)
    const third=await say('Đổi sang ăn mì nhé')
    assert.equal((await sync(third)).placeReview,'Ăn cơm gà')
    await gui('sleep:4500 click:532,203 sleep:3000 shot:previous-place click:530,244 sleep:3600','restored-place')
    const restored=await call('status')
    assert.equal((await sync(restored)).place,done.place)
    assert.equal(restored.draft.selectingPlaceAt,undefined)
    assert.equal(restored.draft.previousPlace,undefined)
    assert.equal(restored.draft.title,'Ăn mì')
    assert.equal(restored.used,third.used)
    const closed=await call('close',owner,200,room,{revision:restored.draft.revision})
    assert.equal((await sync(closed)).locked,true)
    console.log('place review passed',closed.used,'predictions',peer.history.length,'snapshots')
    await call('withdraw',member)
    await peer.until(s=>!s.active&&!s.draft)
  }finally{
    peer.close()
  }
}

async function checkOrder(say){
  await gui('sleep:4500 click:218,598 type:'+encodeURIComponent(sample)+' enter sleep:7500','start')
  const first=await call('status')
  assert.equal(first.draft.title,'Đơn trà sữa')
  assert.equal(first.used,1)
  await say('Cho mình 1 ly Matcha Latte size M ít đá',member)
  await say('Mình lấy Matcha Latte size L ít đá',huy)
  const {draft}=await say('2 ly Trân châu đường đen',minh)
  assert.deepEqual(draft.items.map(i=>i.qty),[1,1,2])
  assert.deepEqual((await call('status',member)).draft,draft)
  await call('close',member,403,room,{revision:draft.revision})
  await gui('sleep:4500 shot:order click:420,266 sleep:700 type:Cacao sleep:400 shot:input click:540,302 sleep:4500','added')
  const next=await say('Đổi sang L',member)
  assert.deepEqual(next.draft.items[0],{id:draft.items[0].id,owner:member.id,name:'Matcha Latte',size:'L',qty:1,notes:'ít đá'})
  await call('close',owner,409,room,{revision:draft.revision})
  const added=await call('status')
  assert.equal(added.draft.items.length,4)
  assert.ok(added.draft.items.some(t=>t.owner===owner.id&&t.name==='Cacao'&&t.qty===1))
  const finish=await say('Chốt đơn nhé')
  assert.equal(finish.draft.pending,'close')
  assert.equal(finish.draft.locked,false)
  await gui('sleep:4500 shot:prompt click:511,266 sleep:4000','closed')
  const locked=await call('status')
  assert.equal(locked.draft.locked,true)
  assert.deepEqual(locked.draft.items,added.draft.items)
  await call('add',member,409,room,{revision:locked.draft.revision,name:'Cacao',qty:1})
  await call('remove',owner,200,room,{revision:locked.draft.revision})
  assert.ok(!(await call('status')).draft)
}

await db.connect()
console.log(mark)
try{
  const decisions=process.argv.includes('--decisions')
  const places=process.argv.includes('--places')
  const venue=process.argv.includes('--venue')
  const closing=process.argv.includes('--closing')
  const cancel=process.argv.includes('--cancel')
  const attendance=process.argv.includes('--attendance')
  const meal=attendance||cancel||closing||venue||decisions||places||process.argv.includes('--meal')
  const privateUi=process.argv.includes('--private-ui')
  const privateTest=privateUi||process.argv.includes('--private')
  const accounts=await registerAccounts(mark,privateTest?3:meal?2:4,i=>({full_name:['Quân','Nam','Huy','Minh'][i]}))
  ;[owner,member,huy,minh]=accounts
  const fixture=await channelWithRooms(mark,accounts,{chat:'TEXT',other:'TEXT'})
  room=fixture.rooms.chat
  other=fixture.rooms.other
  assert.equal((await call('status')).enabled,false)
  await call('enable',member,403)
  assert.equal((await call('enable')).active,false)
  assert.equal((await call('accept',member)).count,1)
  const before=await send('Tin thử trước khi đủ quyền')
  assert.equal((await call('predict/'+before.message_id)).used,0)

  assert.equal((await call('status',owner,200,other)).enabled,false)
  for(const actor of accounts.slice(2))await call('accept',actor)
  await call('accept')
  const say=async (text,actor=owner)=>{
    const m=await send(text,actor)
    return call('predict/'+m.message_id,actor)
  }
  if(privateUi){
    await say(sample)
    await say('Matcha Latte size M',member)
    const initial=await say('Thêm trà đào size M',member)
    assert.equal(initial.draft.items.length,2)
    const compose=text=>'click:218,598 type:'+encodeURIComponent(text)+' enter sleep:6000'
    const reply='matcha ấy'
    const steps=[
      'sleep:4500 shot:before',compose('Đổi sang L'),'shot:choice click:550,171 sleep:3500 shot:button',
      compose('Đổi sang XL'),'click:490,206 type:'+encodeURIComponent(reply)+' sleep:500 shot:text enter sleep:4000',
    ]
    await gui(steps.join(' '),'resolved',member)
    const done=await call('status',huy)
    assert.equal(done.question,undefined)
    assert.equal(done.used,initial.used+2)
    assert.deepEqual(done.draft.items.map(t=>[t.id,t.size]),[[initial.draft.items[0].id,'XL'],[initial.draft.items[1].id,'L']])
    const history=await json('/rooms/'+room+'/messages?limit=32',{token:huy.token})
    assert.deepEqual(history.items.filter(m=>m.sender_id===member.id).map(m=>m.content).sort(),
      ['Matcha Latte size M','Thêm trà đào size M','Đổi sang L','Đổi sang XL'].sort())
    await gui('sleep:4500','peer',huy)
  }else if(privateTest){
    await say(sample)
    await say('Matcha Latte size M',member)
    await say('Thêm trà đào size M',member)
    const ask=async()=>say('Đổi sang L',member)
    const answer=q=>({request:q.id,revision:q.revision,choice:q.choices[0]})
    let peer=observe(url,room,huy.token)
    try{
      await peer.until(s=>s.active)
      const first=await ask()
      const snapshot=await peer.until(s=>s.version>=first.version)
      assert.equal(snapshot.question,undefined)
      assert.ok(!JSON.stringify(snapshot).includes(first.question.id))
      peer.close()
      assert.equal(first.question.choices.length,2)
      for(const who of [owner,huy]){
        assert.equal((await call('status',who)).question,undefined)
        await call('resolve',who,409,room,answer(first.question))
      }
      await say('Mình lấy Matcha Latte size S',huy)
      await call('resolve',member,409,room,answer(first.question))
      const second=await ask()
      const body=answer(second.question)
      const done=await call('resolve',member,200,room,body)
      peer=observe(url,room,huy.token)
      assert.deepEqual((await peer.until(s=>s.version>=done.version)).draft,done.draft)
      assert.equal(done.used,second.used)
      assert.deepEqual(done.draft.items.map(t=>t.size),['L','M','S'])
      await call('resolve',member,409,room,body)
      assert.deepEqual((await call('status',huy)).draft,done.draft)
      assert.equal((await call('status',member,200,other)).active,false)
      const last=await say('Bỏ một ly',member)
      await call('withdraw',huy)
      await call('resolve',member,403,room,answer(last.question))
      assert.equal((await peer.until(s=>!s.active)).question,undefined)
    }finally{peer.close()}
  }else if(attendance)await checkAttendance(say)
  else if(cancel)await checkCancel(say)
  else if(closing)await checkClosing(say)
  else if(venue)await checkVenue(say)
  else if(places)await checkPlaces(say)
  else if(decisions)await checkDecisions(say)
  else if(meal)await checkMeal(say)
  else await checkOrder(say)
  if(!meal)assert.equal((await call('withdraw',member)).active,false)
  console.log('staging passed')
} finally {
  try {if(room) await call('disable')} finally {console.log(await cleanupRun(db,mark))}
}
