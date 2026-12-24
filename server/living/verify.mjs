import test from 'node:test'
import assert from 'node:assert/strict'
import {expireDue,saveRoom,nextDeadline} from './deadlines.mjs'
import {handle} from './service.mjs'

function fixture(){
  const kv=new Map()
  kv.put=(key,value)=>kv.set(key,structuredClone(value))
  kv.list=({prefix,limit})=>[...kv].filter(([k])=>k.startsWith(prefix)).sort().slice(0,limit)
  const channel={channel_id:'2',role:'CREATOR',members:[{user_id:'1'},{user_id:'2'}]}
  const info={room_id:'3',channel_id:'2',type:'TEXT',is_private:false,is_read_only:false,last_message_sequence:'5'}
  const snapshot={profile:{user_id:'1'},rooms:[info],channels:[channel]}
  const msg={room_sequence:'6',sender_id:'1',message_id:'7',time_created:new Date(Date.now()+1000).toISOString(),content:'Tối nay ăn lúc mấy giờ?'}
  const page={items:[msg],last_message_sequence:'6'}
  const calls=[]
  const env={API:{fetch:async url=>Response.json(url.endsWith('bootstrap')?snapshot:page)},
    AI:{run:async (_,body)=>{calls.push(body.text);return {data:[]}}}}
  const run=async op=>handle(new Request('https://test/rooms/3/'+op,{method:'POST',headers:{authorization:'Bearer mock'}}),env,kv,()=>({action:'create'}))
  const active=async ()=>{
    await run('enable')
    await run('accept')
    snapshot.profile.user_id='2'
    await run('accept')
    snapshot.profile.user_id='1'
  }
  return {run,active,env,snapshot,info,channel,kv,calls,page,msg}
}

test('permission, opt-in, revocation and membership drift',async()=>{
  const {run,active,channel,info,calls}=fixture()
  info.is_private=true
  assert.equal((await run('enable')).status,403)
  info.is_private=false
  channel.role='MEMBER'
  assert.equal((await run('enable')).status,403)
  channel.role='MODERATOR'
  await run('enable')
  await run('accept')
  await run('predict/7')
  await active()
  await run('withdraw')
  await run('predict/7')
  await run('accept')
  channel.members.push({user_id:'4'})
  assert.equal((await (await run('predict/7')).json()).enabled,false)
  assert.equal(calls.length,0)
})

test('only authenticated new original content, deduplicated under concurrency',async()=>{
  const {active,run,page,msg,calls,kv}=fixture()
  await active()
  page.items.unshift(...[{room_sequence:'5'},{time_edited:'edited'},{forward_context:{}},{sender_id:'9'},{attachments:[{}]},{time_created:'2000-01-01'}].map((v,i)=>({...msg,message_id:String(30+i),content:'private',...v})))
  await run('predict/8')
  await Promise.all([run('predict/7'),run('predict/7')])
  assert.deepEqual(calls,[[msg.content]])
  assert.ok(!JSON.stringify([...kv]).includes(msg.content))
})

test('room and global limits persist through disable',async()=>{
  const {run,active,kv,calls}=fixture()
  const day=new Date().toISOString().slice(0,10)
  kv.set('usage:3',{day,count:100})
  await active()
  await run('disable')
  await active()
  assert.ok((await (await run('predict/7')).json()).limited)
  kv.delete('usage:3')
  kv.set('global',{day,used:4000})
  assert.ok((await (await run('predict/7')).json()).limited)
  assert.equal(calls.length,0)
})

test('withdrawal during inference suppresses output',async()=>{
  const {run,active,env}=fixture()
  await active()
  env.AI.run=async()=>{await run('withdraw');return {data:[]}}
  assert.equal((await run('predict/7')).status,409)
})

test('provider exhaustion stops subsequent calls',async()=>{
  const {run,active,env,page,msg}=fixture()
  await active()
  env.AI.run=async()=>{throw Error('quota exceeded')}
  assert.equal((await run('predict/7')).status,503)
  page.last_message_sequence=msg.room_sequence='8'
  msg.message_id='8'
  assert.ok((await (await run('predict/8')).json()).limited)
})

import {advance,manual} from './draft.mjs'
test('shared order, personal edits, confirmation, version and lock',()=>{
  const room={}
  const say=(user,text)=>advance(room,user,false,text,{action:'ignore'})
  say('1','Mở đơn trà sữa cho cả nhóm')
  say('2','Cho mình 1 ly Matcha Latte size M ít đá')
  say('3','Mình lấy Matcha Latte size L ít đá')
  say('4','2 ly Trân châu đường đen')
  const d=room.draft
  assert.deepEqual(d.items.map(t=>[t.name,t.size,t.notes,t.qty]),[['Matcha Latte','M','ít đá',1],['Matcha Latte','L','ít đá',1],['Trân châu đường đen','','',2]])
  const rev=d.revision
  say('2','đổi sang L')
  say('2','thêm một ly')
  assert.equal(d.items[0].qty,2)
  assert.equal(d.items[0].size,'L')
  say('3','mình không lấy nữa')
  assert.equal(d.items.length,2)
  assert.equal(manual(room,'1',false,'close',rev),409)
  assert.equal(manual(room,'3',false,'close',d.revision),403)
  assert.equal(manual(room,'3',false,'add',d.revision,{name:'Cacao',qty:2}),200)
  say('1','chốt đơn nhé')
  assert.equal(d.pending,'close')
  assert.equal(d.locked,false)
  assert.equal(manual(room,'1',false,'close',d.revision),200)
  say('2','đổi sang M')
  assert.equal(d.items[0].size,'L')
  assert.equal(manual(room,'1',false,'remove',d.revision),200)
  assert.equal(room.draft,undefined)
})
test('meal, follow up, cancellation and expenses',()=>{
  const room={}
  const say=text=>advance(room,'1',false,text,{action:'create',scenario:'meal'},'',Date.parse('2026-12-18T16:40:00+07:00'))
  say('Tối mai 7 giờ cả nhóm đi ăn lẩu ở quán gần trường nhé?')
  assert.equal(room.draft.place,undefined)
  say('Chốt ở quán gần trường')
  assert.equal(room.draft.place,'quán gần trường')
  assert.equal(room.draft.time,'19:00, 19/12/2026')
  say('Đổi sang 20h')
  assert.equal(room.draft.time,'20:00, 19/12/2026')
  say('hủy kèo')
  assert.equal(room.draft.pending,'remove')
  delete room.draft
  say('Chia 450k cho 5 người')
  assert.equal(room.draft.amount,'450k')
  assert.equal(room.draft.people,'5 người')
})

test('casual chat, ambiguous changes and negative instructions preserve the order',()=>{
  const room={}
  const say=text=>advance(room,'1',false,text,{action:'create',scenario:'order'})
  say('Đừng mở đơn trà sữa')
  assert.equal(room.draft,undefined)
  say('Mở đơn trà sữa')
  say('Matcha Latte size M')
  const v=room.draft.revision
  for(const t of ['Matcha hôm qua ngon quá','Đừng đổi size L','Chốt đơn chưa?','không lấy trà sữa nữa'])say(t)
  assert.equal(room.draft.revision,v)
  say('Thêm Trà đào')
  say('Đổi sang L')
  assert.equal(room.draft.items[1].size,'')
})

test('size corrections retain product and notes without an extraction request',async()=>{
  const {kv,active,run,msg,page,calls}=fixture()
  await active()
  msg.content='Mở đơn trà sữa'
  await run('predict/7')
  msg.message_id='8'
  msg.room_sequence=page.last_message_sequence='7'
  msg.content='Matcha Latte size M ít đá'
  await run('predict/8')
  const lineId=kv.get('room:3').draft.items[0].id
  assert.ok(lineId)
  msg.message_id='9'
  msg.room_sequence=page.last_message_sequence='8'
  msg.content='Đổi sang L'
  await run('predict/9')
  assert.equal(calls.length,3)
  assert.deepEqual(kv.get('room:3').draft.items,[{id:lineId,owner:'1',name:'Matcha Latte',size:'L',notes:'ít đá',qty:1}])
})

const at=Date.parse('2026-12-18T16:40:00+07:00')
function conversation(){
  const room={},history=[]
  return text=>{
    advance(room,'1',false,text,{action:'ignore',scenario:'none'},'',at,history)
    history.push({at,text})
    return room.draft
  }
}

test('Vietnamese meal conversation separates proposals from confirmed locations',()=>{
  const say=conversation()
  assert.equal(say('Tối nay đi ăn lẩu nhé ae').title,'Ăn lẩu')
  say('Mấy giờ vậy')
  assert.equal(say('7h nhé').time,'19:00, 18/12/2026')
  const old=say('Hẹn ở đâu')
  assert.equal(old.place,undefined)
  say('Tối nay đi ăn gì đi')
  say('Ăn lẩu nhé')
  say('mấy giờ')
  assert.equal(say('8h được không').time,'19:00, 18/12/2026')
  assert.equal(say('Thôi 8h bận rồi 9h đi').time,'21:00, 18/12/2026')
  say('được 9h nhé')
  say('Ở đâu thế')
  const proposal=say('hmm đi ăn chỗ quán gần nhà t đi')
  assert.equal(proposal.title,'Ăn lẩu')
  assert.equal(proposal.place,undefined)
  assert.equal(proposal.expiresAt,Date.parse('2026-12-18T14:00:00Z'))
  assert.equal(say('chốt quán đó nhé').place,'quán gần nhà t')
  for(const t of ['Hẹn ở đâu','Chốt ở đâu','ăn tại nhà hàng khác đi','ăn chỗ quán mì nhé','Chốt ở quán khác không?','Ở đâu thế']){
    assert.equal(say(t).place,'quán gần nhà t')
    assert.equal(proposal.title,'Ăn lẩu')
  }
  assert.equal(say('Chốt địa điểm là Quán Hoa').place,'Quán Hoa')
})

test('meal keeps the corrected time across a venue answer, alternative and confirmed change',()=>{
  const say=conversation()
  say('Tối nay ăn lẩu đeee')
  say('Mấy giờ nhỉ')
  say('7h nhé')
  say('Mai đc không tối nay bận')
  say('ok 7h sáng mai đi')
  say('7h sáng ai lại đi ăn lẩu')
  say('ừ ha 7h tối nhé')
  const snapshot=d=>[d.title,d.place,d.time]
  const steps=[snapshot(say('Mà quán nào v')),snapshot(say('Quán Lẩu tự do nhé')),
    snapshot(say('Mà ăn lẩu nhiều cũng chán hay đi ăn nướng')),snapshot(say('Ok vậy ăn nướng nhé'))]
  const time='19:00, 19/12/2026'
  assert.deepEqual(steps,[
    ['Ăn lẩu',undefined,time],
    ['Ăn lẩu','Quán Lẩu tự do',time],
    ['Ăn lẩu','Quán Lẩu tự do',time],
    ['Ăn nướng','Quán Lẩu tự do',time]
  ])
})

test('meal decisions stay in the current draft and respect edit permissions',()=>{
  const room={}
  const say=(text,history=[],user='1')=>advance(room,user,false,text,{action:'ignore'},'',at,history)
  say('Tối mai đi ăn lẩu lúc 7h nhé')
  const old=structuredClone(room.draft)
  const previous=[{at,text:'Đi quán nào nhỉ'}]
  say('Quán Thanh Hà nhé',[{...previous[0],at:at-1}])
  say('Quán Thanh Hà nhé',previous,'2')
  say('Quán gần nhà mình nhé',previous)
  say('Ok vậy ăn bánh cuốn nhé',[],'2')
  say('Chưa chốt ăn bánh cuốn nha')
  assert.deepEqual(room.draft,old)
  say('Quán Ăn Ngon nhé',previous)
  assert.equal(room.draft.title,'Ăn lẩu')
  assert.equal(room.draft.place,'Quán Ăn Ngon')
  say('Chốt ăn bánh cuốn ở Quán Ven Hồ nha')
  assert.equal(room.draft.title,'Ăn bánh cuốn')
  assert.equal(room.draft.place,'Quán Ven Hồ')
  assert.equal(room.draft.expiresAt,old.expiresAt)
  assert.equal(manual(room,'1',false,'close',room.draft.revision),200)
  const locked=structuredClone(room.draft)
  say('Ok vậy ăn phở nha')
  say('Quán Thanh Hà nhé',previous)
  assert.deepEqual(room.draft,locked)
})

function mealWithPlace(){
  const room={},history=[]
  const say=(text,user='1',manager=false)=>{
    const time=at+history.length
    advance(room,user,manager,text,{action:'ignore'},'',time,history)
    history.push({text,at:time})
    return room.draft
  }
  say('Tối mai 7h ăn lẩu nhé')
  say('Mà quán nào v','2')
  say('Quán Lẩu Tự Do nhé')
  return {room,say}
}

const busy='Nay bận rồi để hôm khác đi'
const later='Vậy thôi hôm khác nhé'

test('explicit meal cancellations remove open and locked cards',()=>{
  for(const text of ['Thôi hủy nhé','Thôi, huỷ nha!','Hủy kèo nhé','Thôi hủy kèo này đi','Ok vậy hủy luôn','Hủy lịch hẹn này nhé','Thôi hủy đi mọi người']){
    const {room,say}=mealWithPlace()
    assert.equal(say(text),undefined,text)
    assert.equal(room.draft,undefined)
  }
  const {say}=mealWithPlace()
  assert.equal(say('Ok vậy chốt nhé').locked,true)
  assert.equal(say('Thôi hủy nhé'),undefined)
})

test('an immediately accepted postponement removes the meal, never the proposal alone',()=>{
  for(const [proposal,answer] of [[busy,later],['Hôm nay mình bận rồi, để hôm khác nha','Ok hẹn hôm khác nhé'],
    ['Để bữa khác đi','Ừ vậy bữa khác nha'],['Tối nay bận để hôm khác nhé','Thế thôi để hôm khác nhé']]){
    const {room,say}=mealWithPlace()
    const before=structuredClone(room.draft)
    assert.deepEqual(say(proposal),before)
    assert.equal(say(answer),undefined,answer)
  }
  const {say}=mealWithPlace()
  say(busy,'2')
  assert.equal(say(later,'3',true),undefined)
})

test('unconfirmed, stale, unauthorized and unrelated statements preserve the card',()=>{
  const {room,say}=mealWithPlace()
  const before=structuredClone(room.draft)
  for(const text of [later,'Thôi hủy nhé?','Thôi hủy được không','Đừng hủy nhé','Không hủy kèo nhé','Thôi hủy món này nhé','Hủy đặt bàn nhé','Hủy đơn nhé','Hủy bill nhé','Bạn ấy bảo thôi hủy nhé','Nếu mưa thì hủy nhé','Hay hủy kèo nhỉ']){
    assert.deepEqual(say(text),before,text)
  }
  say('Thôi hủy nhé','2')
  say(busy)
  say(later,'2')
  assert.deepEqual(room.draft,before)
  say(busy)
  say('Dời sang 20h')
  assert.equal(say(later).time,'20:00, 19/12/2026')
  const revision=room.draft.revision
  advance(room,'1',false,later,{action:'ignore'},'',at+100,[{at:at-1,text:busy}])
  assert.equal(room.draft.revision,revision)
  for(const opening of ['Mở đơn trà sữa','Chia 450k cho 3 người']){
    const other=conversation()
    const original=structuredClone(other(opening))
    for(const text of ['Thôi hủy nhé','Hủy kèo nhé',busy,later])assert.deepEqual(other(text),original)
  }
})

test('postponement survives chatter, attendance and a long gap in the message sequence',()=>{
  const {room,say}=mealWithPlace()
  say(busy,'2')
  for(let i=0;i<20;i++)say('Tin nhắn xen giữa '+i,'2')
  say('Mình đi nhé','2')
  say('Để xem đã')
  assert.ok(room.draft)
  assert.equal(say(later),undefined)
})

test('new decisions and withdrawals invalidate an older postponement',()=>{
  for(const text of ['Dời sang 20h','Ok vậy ăn nướng nhé','Chốt ở quán Sen','Không hoãn nữa nhé','Vẫn đi như cũ','Đừng hủy nhé','Ok vậy chốt nhé']){
    const {room,say}=mealWithPlace()
    say(busy,'2')
    say('Để mình xem lại')
    say(text)
    const before=structuredClone(room.draft)
    say('Ok')
    assert.deepEqual(say(later),before,text)
  }
  const {room}=mealWithPlace()
  advance(room,'1',false,later,{action:'ignore'},'',at+3600000,[{text:busy,at:at+10}])
  assert.ok(room.draft)
})

test('members change only their own attendance by chat or button',()=>{
  const {room,say}=mealWithPlace()
  const d=room.draft
  const rev=d.revision
  assert.equal(manual(room,'2',false,'join',rev,{user:'3'}),200)
  assert.deepEqual(d.participants,['2'])
  assert.equal(manual(room,'2',false,'leave',rev),409)
  const joined=d.revision
  say('+1','2')
  assert.equal(d.revision,joined)
  say('Cho mình đi với','3')
  say('Mình tham gia nhé')
  for(const text of ['Ai đi?','Mình đi được không?','Chắc mình đi','Nam đi nhé','Cho Nam đi với','Mình đi nếu rảnh'])say(text,'4')
  assert.deepEqual(d.participants,['2','3','1'])
  say('Tớ không đi nữa','2')
  assert.equal(manual(room,'3',false,'leave',d.revision),200)
  assert.deepEqual(d.participants,['1'])
  say('Ok vậy chốt nhé')
  assert.equal(manual(room,'2',false,'join',d.revision),409)
  say('Mình rút nhé')
  assert.deepEqual(d.participants,['1'])
  const order={draft:{scenario:'order',revision:'r'}}
  assert.equal(manual(order,'2',false,'join','r'),409)
})

test('attendance requests do not increase the embedding window or use quota',async()=>{
  const {active,kv,msg,page,run,calls}=fixture()
  await active()
  kv.get('room:3').draft={id:'meal',revision:'v',owner:'1',scenario:'meal',startedAt:Date.now(),title:'Ăn lẩu'}
  msg.content='Mình tham gia nhé'
  const result=await (await run('predict/7')).json()
  assert.deepEqual(result.draft.participants,['1'])
  assert.equal(calls.length,0)
  assert.equal(result.used,0)
  for(let i=0;i<24;i++)page.items.push({...msg,message_id:String(8+i),room_sequence:String(7+i),content:'Tin mới '+i})
  await run('predict/31')
  assert.equal(calls.length,1)
  assert.equal(calls[0].length,16)
})

test('postponement uses eligible history with zero AI calls and clears the deadline',async()=>{
  const {active,kv,msg,page,run,calls}=fixture()
  await active()
  kv.get=key=>structuredClone(Map.prototype.get.call(kv,key))
  const state=kv.get('room:3')
  const startedAt=Date.now(),expiresAt=startedAt+3600000
  state.draft={id:'meal',revision:'v1',owner:'1',scenario:'meal',title:'Ăn lẩu',startedAt,expiresAt}
  saveRoom(kv,'3',state)
  kv.set('global',{day:new Date().toISOString().slice(0,10),used:4000})
  msg.content=busy
  assert.equal((await (await run('predict/7')).json()).draft.revision,'v1')
  assert.equal(nextDeadline(kv),expiresAt)
  msg.time_edited=msg.time_created
  page.items.push({...msg,time_edited:null,message_id:'8',room_sequence:'7',content:later})
  assert.equal((await (await run('predict/8')).json()).draft.revision,'v1')
  page.items.push({...msg,time_edited:null,message_id:'9',room_sequence:'8',content:busy})
  for(let i=0;i<20;i++)page.items.push({...msg,time_edited:null,message_id:String(10+i),room_sequence:String(9+i),content:'Trò chuyện '+i})
  page.items.push({...msg,time_edited:null,message_id:'30',room_sequence:'29',content:later})
  assert.equal((await (await run('predict/30')).json()).draft,undefined)
  assert.equal(nextDeadline(kv),undefined)
  assert.equal((await (await run('status')).json()).active,true)
  assert.equal(calls.length,0)
})

test('explicit agreement locks the meal and preserves the confirmed fields',()=>{
  for(const text of ['Ok vậy chốt nhé','OK, vậy chốt nha!','Oke chốt luôn','Ừ vậy chốt kèo nhé','Đồng ý, chốt lịch','Vậy chốt nhé','Chốt luôn nhé','Chốt như vậy nhé','Ok vậy mình chốt nhé','Nhất trí chốt kèo']){
    const {room,say}=mealWithPlace()
    const before={...room.draft}
    const d=say(text)
    assert.equal(d.locked,true,text)
    assert.notEqual(d.revision,before.revision)
    assert.deepEqual(d,{...before,locked:true,pending:null,revision:d.revision})
    assert.equal(say('Đổi sang ăn nướng nhé').title,before.title)
  }
})

test('questions, refusals, unrelated confirmations and field edits never finish a meal',()=>{
  const {room,say}=mealWithPlace()
  const rev=room.draft.revision
  for(const text of ['Ok','Vậy nhé','Ok vậy chốt nhé?','Ok vậy chốt được không','Chốt chưa','Ai chốt nhé','Chưa chốt','Đừng chốt nhé','Ok vậy chưa chốt nhé','Chốt nếu đủ người','Bạn ấy bảo ok vậy chốt nhé','Chốt đơn nhé','Chốt bill','OK, chốt đơn, nhé','Ok chốt  bill nha']){
    assert.equal(say(text).revision,rev,text)
  }
  assert.equal(say('Ok vậy chốt ở Quán Mây nhé').place,'Quán Mây')
  assert.equal(say('Chốt 8h tối nhé').time,'20:00, 19/12/2026')
  assert.equal(room.draft.locked,false)
  assert.equal(room.draft.pending,null)
})

test('only an authorized confirmation can lock and place conflicts still block it',()=>{
  const {room,say}=mealWithPlace()
  const command='Ok vậy chốt nhé'
  assert.equal(say(command,'2').locked,false)
  say('Ok vậy ăn nướng nhé')
  assert.equal(say(command).locked,false)
  assert.ok(room.draft.placeReview)
  say('Chọn quán khác')
  assert.equal(say(command).locked,false)
  say('Quán Hoa nhé')
  assert.equal(say(command,'2',true).locked,true)
  for(const opening of ['Mở đơn trà sữa','Chia 450k cho 3 người']){
    const other=conversation()
    other(opening)
    const d=other(command)
    assert.equal(d.locked,false)
    assert.equal(d.pending,'close')
    assert.equal(other(opening.startsWith('Mở')?'Ok vậy chốt đơn nhé':'Ok vậy chốt bill nhé').locked,false)
  }
})

test('an authenticated closing message uses no AI and cannot be replayed after a change',async()=>{
  const {active,run,kv,msg,calls}=fixture()
  await active()
  const room=kv.get('room:3')
  room.draft={id:'x',owner:'1',scenario:'meal',title:'Ăn lẩu',revision:'v1',locked:false,placeReview:'Ăn phở'}
  msg.content='Ok vậy chốt nhé'
  assert.equal((await (await run('predict/7')).json()).draft.locked,false)
  const next=kv.get('room:3')
  manual(next,'1',false,'keep-place','v1')
  kv.put('room:3',next)
  assert.equal((await (await run('predict/7')).json()).draft.locked,false)
  msg.message_id='8'
  msg.room_sequence='7'
  assert.equal((await (await run('predict/8')).json()).draft.locked,true)
  assert.equal(calls.length,0)
})

test('meal place belongs to the confirmed dish until it is revalidated',()=>{
  const {room,say}=mealWithPlace()
  const d=room.draft, original=d.expiresAt
  assert.equal(d.place,'Quán Lẩu Tự Do')
  for(const text of ['Hay ăn nướng đi','Ok vậy ăn nướng nhé?','Chốt ăn LẨU nhé']){
    assert.equal(say(text).placeReview,undefined)
  }
  say('Ok vậy ăn nướng nhé','2')
  assert.equal(d.placeReview,undefined)
  say('Ok vậy ăn nướng nhé')
  assert.equal(d.title,'Ăn nướng')
  assert.equal(d.placeReview.toLowerCase(),'ăn lẩu')
  assert.equal(d.expiresAt,original)
  assert.equal(d.place,'Quán Lẩu Tự Do')
  const rev=d.revision
  for(const text of ['Chốt kèo nhé','Chốt','Ok','Giữ nguyên không?','Chưa chọn quán khác'])say(text)
  assert.equal(d.revision,rev)
  assert.equal(manual(room,'1',false,'close',rev),409)
  assert.equal(manual(room,'2',false,'keep-place',rev),403)
  assert.equal(manual(room,'2',false,'change-place',rev),403)
  say('Dời sang 20h')
  assert.ok(d.placeReview)
  assert.equal(manual(room,'1',false,'keep-place',rev),409)
  assert.equal(manual(room,'2',true,'keep-place',d.revision),200)
  assert.equal(d.placeReview,undefined)
  assert.equal(d.place,'Quán Lẩu Tự Do')
  assert.equal(manual(room,'1',false,'change-place',d.revision),409)
  assert.equal(say('Chốt kèo nhé').pending,'close')
  assert.equal(manual(room,'1',false,'close',d.revision),200)
  assert.equal(manual(room,'1',false,'change-place',d.revision),409)
})

test('meal review tracks reversals, chat resolutions and atomic venue changes',()=>{
  const {room,say}=mealWithPlace()
  const d=room.draft
  say('Ok vậy ăn nướng nhé')
  say('Đổi sang ăn sushi nha')
  assert.equal(d.placeReview,'Ăn lẩu')
  say('Đổi sang ăn lẩu nhé')
  assert.equal(d.placeReview,undefined)
  say('Đổi sang ăn bánh cuốn nhé')
  say('Giữ nguyên','2')
  assert.ok(d.placeReview)
  say('Vẫn quán cũ nhé')
  assert.equal(d.placeReview,undefined)
  assert.equal(d.place,'Quán Lẩu Tự Do')
  say('Chốt ăn cơm gà ở Quán Hoa nhé')
  assert.equal(d.title,'Ăn cơm gà')
  assert.equal(d.place,'Quán Hoa')
  assert.equal(d.placeReview,undefined)
  say('Ok vậy ăn phở nhé')
  assert.equal(d.placeReview,'Ăn cơm gà')
  say('Chốt ở Quán Phở Xưa')
  assert.equal(d.placeReview,undefined)
  assert.equal(d.place,'Quán Phở Xưa')
  say('Ok vậy ăn cá nhé')
  say('Chọn quán khác đi')
  assert.equal(d.place,undefined)
  assert.ok(d.selectingPlaceAt)
  say('Chốt quán đó nhé')
  assert.equal(d.place,undefined)
  say('Quán Sông Hồng nhé')
  assert.equal(d.place,'Quán Sông Hồng')
  assert.equal(d.previousPlace,undefined)
  assert.equal(d.selectingPlaceAt,undefined)
  assert.equal(d.time,'19:00, 19/12/2026')
})

test('the previous venue is recoverable only while choosing a replacement',()=>{
  const {room,say}=mealWithPlace()
  const d=say('Đổi sang ăn cơm nha')
  assert.equal(manual(room,'1',false,'change-place',d.revision),200)
  assert.equal(d.previousPlace,'Quán Lẩu Tự Do')
  assert.equal(manual(room,'1',false,'change-place',d.revision),409)
  assert.equal(manual(room,'2',false,'keep-place',d.revision),403)
  assert.equal(manual(room,'1',false,'keep-place',d.revision),200)
  assert.equal(d.place,'Quán Lẩu Tự Do')
  assert.equal(d.title,'Ăn cơm')
  assert.equal(d.previousPlace,undefined)
  assert.equal(d.selectingPlaceAt,undefined)
  say('Ok vậy ăn mì nhé')
  say('Chọn quán khác')
  say('Giữ nguyên')
  assert.equal(d.place,'Quán Lẩu Tự Do')
  assert.equal(d.selectingPlaceAt,undefined)
})

test('changing venue works at the AI limit and cannot be replayed',async()=>{
  const {room,say}=mealWithPlace()
  say('Ok vậy ăn nướng nhé')
  const {kv,active,run,calls,env}=fixture()
  await active()
  delete room.draft.expiresAt
  kv.get('room:3').draft=room.draft
  kv.set('global',{day:new Date().toISOString().slice(0,10),used:4000})
  const edit=(action,revision,name)=>{
    const body=JSON.stringify({revision,name})
    return handle(new Request('https://test/rooms/3/'+action,{
      method:'POST',headers:{authorization:'Bearer mock','content-type':'application/json',
        'content-length':String(Buffer.byteLength(body))},body
    }),env,kv,()=>assert.fail())
  }
  const rev=room.draft.revision
  const result=await edit('change-place',rev)
  assert.equal(result.status,200)
  const {draft}=await result.json()
  assert.ok(draft.selectingPlaceAt)
  assert.equal(draft.place,undefined)
  assert.equal(draft.placeReview,undefined)
  assert.equal(draft.title,'Ăn nướng')
  assert.equal((await edit('keep-place',rev)).status,409)
  assert.equal((await edit('close',draft.revision)).status,409)
  assert.equal(manual({draft},'2',false,'set-place',draft.revision,{name:'Quán Gió'}),403)
  for(const invalid of ['   ','a'.repeat(81),'Quán\nGió',null]){
    assert.equal((await edit('set-place',draft.revision,invalid)).status,400)
  }
  const saved=await (await edit('set-place',draft.revision,'  Quán Gió  ')).json()
  assert.equal(saved.draft.place,'Quán Gió')
  assert.equal(saved.draft.previousPlace,undefined)
  assert.equal(saved.draft.selectingPlaceAt,undefined)
  assert.equal(saved.draft.time,draft.time)
  assert.equal((await edit('set-place',draft.revision,'Quán cũ')).status,409)
  assert.equal((await edit('close',saved.draft.revision)).status,200)
  assert.equal((await (await run('status')).json()).draft.locked,true)
  assert.equal(calls.length,0)
})

test('a first dish or a change without a venue has no dependency to confirm',()=>{
  const first=conversation()
  first('Tối mai đi ăn gì đi')
  assert.equal(first('Chốt ở Quán Mây nhé').place,'Quán Mây')
  assert.equal(first('Ăn bún nha').placeReview,undefined)
  const other=conversation()
  other('Tối mai đi ăn phở nhé')
  const d=other('Đổi sang ăn bún chả nhé')
  assert.equal(d.title,'Ăn bún chả')
  assert.equal(d.placeReview,undefined)
  assert.equal(d.place,undefined)
})

test('an unresolved venue review can be removed and still expires on schedule',()=>{
  const {room,say}=mealWithPlace()
  const {kv}=fixture()
  const before=room.draft.expiresAt
  say('Ok vậy ăn nướng nhé')
  const review=room.draft
  assert.ok(review.placeReview)
  saveRoom(kv,'1',room)
  assert.equal(nextDeadline(kv),before)
  expireDue(kv,undefined,before)
  assert.equal(kv.get('room:1').draft,undefined)
  assert.equal(manual(room,'1',false,'remove',review.revision),200)
  assert.equal(room.draft,undefined)
})

for(const [reply,place] of [
  ['Lẩu tự do nhé','Lẩu tự do'],['Quán Lẩu tự do','Quán Lẩu tự do'],['Lẩu tự do','Lẩu tự do'],
  ['Lẩu tự do được không'],['Hay là Lẩu tự do'],['Quán Lẩu tự do nhé','Quán Lẩu tự do']
]){
  test('venue answer after a direct question: '+reply,()=>{
    for(const prefix of ['','Mà quán nào v. ','Mà quán nào v? ']){
      const say=conversation()
      const {revision,time}=say('Tối nay 7h ăn lẩu nhé')
      if(!prefix)assert.equal(say('Mà quán nào v').revision,revision)
      const d=say(prefix+reply)
      assert.equal(d.place,place)
      assert.equal(d.time,time)
      assert.equal(d.title,'Ăn lẩu')
      if(!place)assert.equal(d.revision,revision)
    }
  })
}

test('short answers require current venue context and exclude ordinary replies',()=>{
  const say=conversation()
  say('Tối mai ăn lẩu nhé')
  assert.equal(say('Lẩu tự do nhé').place,undefined)
  for(const line of ['Để xem đã','Tối nay bận','Mình chưa biết','Ok nhé','Ăn nướng nhé','Quán nào nhỉ','Hay ăn lẩu','Lẩu tự do?','Gần nhà mình','Tùy mọi người','7h nhé','Quán gần nhà đi']){
    say('Quán nào vậy?')
    assert.equal(say(line).place,undefined,line)
  }
  say('Mà quán nào v')
  say('Mấy giờ nhỉ')
  assert.equal(say('Lẩu tự do').place,undefined)
})

test('meal date anchors on the message, supports corrections, day changes and minutes',()=>{
  const say=conversation()
  assert.equal(say('Tối nay 9h ăn lẩu').time,'21:00, 18/12/2026')
  assert.equal(say('Dời sang ngày mai lúc 8h30').time,'20:30, 19/12/2026')
  assert.equal(say('Sáng 20/12/2026 lúc 9 giờ rưỡi').time,'09:30, 20/12/2026')
  assert.equal(say('Đổi sang 18:45 ngày 21/12').time,'18:45, 21/12/2026')
  assert.equal(say('31/02/2027 lúc 10h').time,'18:45, 21/12/2026')
  assert.equal(say('4 hộp sữa').time,'18:45, 21/12/2026')
  const partial=conversation()
  partial('Tối nay đi ăn gì đi')
  assert.equal(partial('Ăn lẩu nhé').title,'Ăn lẩu')
  assert.equal(partial('9h').time,'21:00, 18/12/2026')
})

test('deadlines cover multiple rooms, locked cards, rescheduling and retries',()=>{
  const {kv}=fixture()
  const changed=[]
  const events={changed:(id,v)=>changed.push([id,v])}
  const schedule=(id,t)=>saveRoom(kv,id,{draft:{locked:true,expiresAt:at+t}},events)
  schedule('1',1000)
  schedule('2',2000)
  schedule('1',3000)
  schedule('3',1500)
  saveRoom(kv,'3',null,events)
  assert.equal(nextDeadline(kv),at+2000)
  assert.equal(expireDue(kv,events,at+1000),at+2000)
  assert.ok(kv.get('room:1').draft)
  assert.equal(expireDue(kv,events,at+2000),at+3000)
  assert.equal(kv.get('room:2').draft,undefined)
  assert.equal(expireDue(kv,events,at+3000),undefined)
  assert.equal(kv.get('room:1').draft,undefined)
  expireDue(kv,events,at+4000)
  assert.deepEqual(changed.slice(5),[['2',2],['1',3]])
})

test('meal vocabulary cannot replace a transfer draft or record payment',()=>{
  for(const guess of ['expense','meal','none']){
    const room={}
    advance(room,'1',false,'Vừa chuyển tiền ăn lẩu r nha ae 800k',{scenario:guess,action:guess==='none'?'ignore':'create'})
    assert.equal(room.draft?.scenario,'expense')
    assert.equal(room.draft.amount,'800k')
    assert.equal(room.draft.locked,false)
    assert.equal(room.draft.pending,null)
  }
})

test('a price does not turn plans and group orders into expenses',()=>{
  for(const [text,expected] of [
    ['Đi ăn nướng nhé, khoảng 230k mỗi người','meal'],
    ['Cho mình lên đơn mới 3 phần phở, dùng tên đợt hôm qua nha','order'],
    ['Tối mai đi ăn lẩu nhé, tổng dự kiến 600k','meal'],
    ['Tối mai ăn lẩu nhé, chia tiền sau, dự kiến 250k','meal'],
    ['Gom đơn trà sữa nhé, 35k một ly, chuyển khoản sau','order'],
    ['Đừng chuyển khoản 400k tiền ăn lẩu nha','none'],
    ['Hôm trước đi ăn nướng vui quá','none'],
    ['Quán lẩu này giá 300k một người à?','none'],
    ['Đi ăn phở nhé, không cần đặt giao nữa','meal'],
    ['Khỏi gọi ship, đi ăn nướng nhé','meal'],
    ['Nhớ bữa đi ăn mì không?','none'],
    ['40k một ly thì mắc ghê','none']
  ]){
    const room={}
    advance(room,'1',false,text,{action:'create',scenario:'expense'})
    assert.equal(room.draft?.scenario||'none',expected,text)
  }
})

test('unrelated transfers leave the existing meal and order untouched',()=>{
  for(const scenario of ['meal','order']){
    const room={draft:{scenario,owner:'1',items:[],title:'Đã chọn',revision:'old'}}
    const before=structuredClone(room)
    advance(room,'1',true,'Vừa chuyển tiền ăn lẩu r nha ae 800k',{action:'create',scenario:'expense'})
    assert.deepEqual(room,before)
  }
})

test('a weak meal cue yields to an explicit V10 expense decision',()=>{
  const room={}
  advance(room,'1',false,'Phần ăn lẩu 350k nha',{action:'create',scenario:'expense'})
  assert.equal(room.draft?.scenario,'expense')
})

test('named edits preserve siblings and ambiguous requests wait for a private choice',()=>{
  const room={draft:{scenario:'order',items:[{owner:'1',name:'Matcha Latte',size:'M',qty:1},{owner:'1',name:'Trà đào',size:'M',qty:2}],revision:'v'}}
  const say=text=>advance(room,'1',false,text,{action:'update',scenario:'order'})
  say('đổi matcha sang L')
  assert.deepEqual(room.draft.items.map(t=>[t.name,t.size]),[['Matcha Latte','L'],['Trà đào','M']])
  const old=room.draft.revision
  assert.equal(say('Bỏ một ly').choices.length,2)
  assert.equal(room.draft.revision,old)
  say('thêm một trà đào')
  assert.equal(room.draft.items[1].qty,3)
  say('Hôm qua trà đào ngon thật')
  assert.equal(room.draft.items.length,2)
})

async function privateOrder(){
  const f=fixture()
  await f.active()
  let n=10
  const say=async content=>{
    Object.assign(f.msg,{content,message_id:String(++n),room_sequence:String(n)})
    return (await f.run('predict/'+n)).json()
  }
  await say('Mở đơn trà sữa')
  await say('Matcha Latte size M')
  await say('Thêm trà đào size M')
  const state=await say('Đổi sang L')
  const q=state.question
  assert.equal(q.choices.length,2)
  const resolve=async (choice=q.choices[0])=>{
    const body=JSON.stringify({request:q.id,revision:q.revision,choice})
    return handle(new Request('https://test/rooms/3/resolve',{method:'POST',headers:{authorization:'Bearer mock','content-type':'application/json','content-length':String(body.length)},body}),f.env,f.kv)
  }
  return {...f,state,resolve,say}
}
test('private selection belongs to the sender and applies once without inference',async()=>{
  const {state,snapshot,resolve,run,calls}=await privateOrder()
  const count=calls.length
  snapshot.profile.user_id='2'
  assert.ok(!JSON.stringify(await (await run('status')).json()).includes(state.question.id))
  assert.equal((await resolve()).status,409)
  snapshot.profile.user_id='1'
  assert.equal((await resolve('other')).status,409)
  const result=await (await resolve()).json()
  assert.deepEqual(result.draft.items.map(t=>t.size),['L','M'])
  assert.equal((await resolve()).status,409)
  assert.equal(result.used,state.used)
  assert.equal(calls.length,count)
})
test('stale, expired and withdrawn questions cannot apply',async()=>{
  for(const cause of ['withdraw','expired','changed']){
    const {run,kv,resolve,snapshot}=await privateOrder()
    if(cause==='withdraw')await run('withdraw')
    if(cause==='expired')kv.get('room:3').questions['1'].expires=1
    if(cause==='changed'){
      const room=kv.get('room:3')
      assert.equal(manual(room,'2',false,'add',room.draft.revision,{name:'Cacao',qty:1}),200)
      saveRoom(kv,'3',room)
    }
    assert.equal((await resolve()).status,cause==='withdraw'?403:409)
  }
})

test('clear invitations can name an occasion instead of a dish',()=>{
  for(const text of ['Đi ăn sau buổi workshop nhé','Hẹn ăn mừng cột mốc mới','Cùng đi ăn nhân dịp cuối quý nha']){
    const room={}
    advance(room,'1',false,text,{scenario:'meal',action:'clarify'})
    assert.equal(room.draft?.scenario,'meal')
  }
})
test('unrelated numbers do not overwrite a current bill or reservation',()=>{
  for(const [scenario,text] of [['expense','Máy ảnh của anh mua 20 triệu'],['expense','Đội tuyển có 11 người'],['meal','Thứ năm họp 14h30']]){
    const room={draft:{scenario,owner:'1',revision:'old',items:[],title:'test'}}
    advance(room,'1',true,text,{scenario,action:'create'})
    assert.equal(room.draft.revision,'old')
  }
})

test('two identical drinks require selection, never alter another user',()=>{
  const items=['1','2','1'].map((owner,i)=>({owner,id:String(i),name:'Trà sữa',size:'M',qty:2,notes:i?'ít đá':''}))
  const room={draft:{scenario:'order',items,revision:'first'}}
  const q=advance(room,'1',true,'Bỏ một ly trà sữa',{action:'update',scenario:'order'})
  assert.deepEqual(q.choices,['0','2'])
  assert.equal(room.draft.revision,'first')
  advance(room,'1',true,'Hủy hết phần mình',{action:'update',scenario:'order'})
  assert.deepEqual(room.draft.items,[items[1]])
})
test('explicit scenario change requires confirmation and authority',async()=>{
  const {state,say,snapshot,msg,run}=await privateOrder()
  const other=await say('Chia 960k cho 4 người')
  assert.equal(other.draft.revision,state.draft.revision)
  assert.deepEqual(other.question.choices,['replace'])
  snapshot.profile.user_id=msg.sender_id='2'
  snapshot.channels[0].role='MEMBER'
  assert.equal((await say('Chia 720k cho 3 người')).question,undefined)
  assert.equal((await (await run('status')).json()).draft.scenario,'order')
})
