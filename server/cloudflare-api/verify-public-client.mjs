import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {join,resolve,isAbsolute} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {attachDesktop,desktopEnvironment} from '../../scripts/qa/desktop-target.mjs';
const require=createRequire(import.meta.url);
const modules=process.env.SPACELESS_TEST_TOOLS;
assert(modules&&isAbsolute(modules));
const {Client}=require(join(modules,'pg'));
const {WebSocket}=require(join(modules,'ws'));
const api='https://spaceless-staging-api.whgaming200.workers.dev/api/v1';
const url=new URL(process.env.DATABASE_URL);
assert.equal(url.hostname,'aws-0-ap-southeast-1.pooler.supabase.com');
const db=new Client({host:url.hostname,port:Number(url.port),user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),database:url.pathname.slice(1),ssl:{ca:readFileSync(process.env.SPACELESS_STAGING_CA,'utf8'),rejectUnauthorized:true},connectionTimeoutMillis:15000});
const mark='publicqa_'+randomBytes(6).toString('hex');
const users=[0,1,2].map(n=>({username:mark+'_'+n,password:randomBytes(24).toString('base64url'),full_name:'Kiểm thử Cloud '+n,date_of_birth:'2000-01-01',phone:'+84900000000',email:mark+'_'+n+'@example.invalid'}));
const checks=[],roomIds=[],voiceSessions=[];
const cacheRole=process.env.SPACELESS_VERIFY_HISTORY_CACHE_ROLE;
async function cacheCalls(){return Number((await db.query("SELECT COALESCE(sum(calls),0)::bigint calls FROM extensions.pg_stat_statements WHERE userid=(SELECT oid FROM pg_roles WHERE rolname=$1) AND query LIKE 'WITH version AS%'",[cacheRole])).rows[0].calls);}
const check=name=>{checks.push(name);console.log(JSON.stringify({check:name,outcome:'passed'}));};
let step='configuration',channelId,browser,child,page,profile,socket;
async function request(path,method='GET',body,token,status=200){
 const headers={};if(token)headers.Authorization='Bearer '+token;if(body!==undefined)headers['Content-Type']='application/json';
 const r=await fetch(api+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(25000),redirect:'error'});
 const data=r.status===204?null:await r.json();
 if(r.status!==status)throw Object.assign(Error('Unexpected API status'),{status:r.status,expected:status,code:data?.error?.code});
 return data;
}
const ipc=(cmd,args={})=>page.evaluate(({cmd,args})=>window.__TAURI_INTERNALS__.invoke(cmd,args),{cmd,args});
const own=(path,method='GET',body)=>page?ipc('workspace_request',{path,method,body:body??null}):request(path,method,body,users[0].token,method==='DELETE'?204:200);
async function waitFor(predicate){const until=Date.now()+20000;do{const v=await predicate();if(v)return v;await delay(150)}while(Date.now()<until);throw Error('Expected state timed out');}
try{
 await db.connect();
 step='public_status';assert.equal((await request('/status')).status,'ready');await request('/users/me','GET',undefined,undefined,401);check('public_status_and_protected_profile');
 if(process.env.SPACELESS_VERIFY_EXE){
  const {chromium}=require(join(modules,'playwright'));
  profile=await mkdtemp(join(tmpdir(),'spaceless-publicqa-'));const port=19500+Math.floor(Math.random()*1000);
  child=spawn(resolve(process.env.SPACELESS_VERIFY_EXE),[],{env:desktopEnvironment(profile,port),windowsHide:true,stdio:'ignore'});
  ({browser,page}=await attachDesktop({chromium,child,port,profile}));
  assert.equal(await ipc('app_connection_status'),'ready');check('desktop_connects_without_staging_token');
 }
 step='registration';
 for(let i=0;i<users.length;i++){
  const result=i===0&&page?await ipc('auth_register',{input:users[i]}):await request('/auth/register','POST',users[i],undefined,201);
  assert.equal(result.username,users[i].username);
  const rows=await db.query('SELECT id::text FROM users WHERE username=$1',[users[i].username]);users[i].id=rows.rows[0].id;assert.match(users[i].id,/^[1-9]\d*$/);
 }
 const {id:registeredId,...registration}=users[0];
 await request('/auth/register','POST',registration,undefined,409);
 await request('/auth/register','POST',{...registration,username:mark+'_bad',password:'short'},undefined,400);
 check('registration_persists_accounts_and_rejects_duplicates_and_invalid_password');
 step='login';
 for(const user of users){user.token=(await request('/auth/login','POST',{username:user.username,password:user.password})).access_token;}
 await request('/auth/login','POST',{username:users[0].username,password:'wrong-password'},undefined,401);
 if(page){
  await page.getByLabel('Tên đăng nhập',{exact:true}).fill(users[0].username);await page.getByLabel('Mật khẩu',{exact:true}).fill(users[0].password);
  await page.getByRole('button',{name:'Đăng nhập',exact:true}).click();
  await waitFor(()=>ipc('workspace_request',{path:'/bootstrap',method:'GET',body:null}).then(v=>v.profile?.user_id===users[0].id).catch(()=>false));
 }
 assert.equal((await own('/users/me')).user_id,users[0].id);check('desktop_password_login_and_bootstrap');
 step='channel';
 const created=page?await own('/channels','POST',{channel_name:mark}):await request('/channels','POST',{channel_name:mark},users[0].token,201);
 channelId=created.channel.channel_id;
 await own('/channels/'+channelId,'PATCH',{join_mode:'PUBLIC_LINK'});
 await request('/channel-links/'+created.channel.invite_code+'/join','POST',undefined,users[1].token);
 for(const type of ['TEXT','VOICE']){const body={room_name:mark+'_'+type,type,is_private:false,member_ids:[]};const r=page?await own('/channels/'+channelId+'/rooms','POST',body):await request('/channels/'+channelId+'/rooms','POST',body,users[0].token,201);roomIds.push(r.room_id);}
 const text=roomIds[0],voice=roomIds[1];
 await request('/rooms/'+text+'/messages','GET',undefined,users[2].token,404);
 step='websocket';
 const events=[];socket=new WebSocket(api.replace('https:','wss:')+'/ws',{headers:{Authorization:'Bearer '+users[1].token},handshakeTimeout:15000});
 socket.on('message',data=>{try{events.push(JSON.parse(data))}catch{}});socket.on('error',()=>{});await once(socket,'open');
 step='chat';
 const body={client_id:randomBytes(16).toString('hex'),content:'Tin thử Cloudflare',upload_ids:[]};
 const send=(r,b)=>page?own('/rooms/'+r+'/messages','POST',b):request('/rooms/'+r+'/messages','POST',b,users[0].token,201);
 const message=await send(text,body);
 await waitFor(()=>events.some(e=>e.type==='MESSAGE_CREATE'&&e.data?.message_id===message.message_id));
 const retry=await (page?own('/rooms/'+text+'/messages','POST',body):request('/rooms/'+text+'/messages','POST',body,users[0].token));assert.equal(retry.message_id,message.message_id);
 let attachment;
 if(cacheRole){
  const upload=(randomBytes(8).readBigUInt64BE()&((1n<<60n)-1n)).toString();
  const attachmentId=(BigInt(upload)+1n).toString();
  attachment={attachment_id:attachmentId,file_name:'cache-fixture.txt',mime_type:'text/plain',file_size_bytes:42};
  await db.query('BEGIN');
  try{
   await db.query("INSERT INTO file_uploads(id,owner_id,room_id,purpose,storage_key,status,file_name,mime_type,size_bytes,expires_at,put_expires_at) VALUES($1,$2,$3,'ATTACHMENT',$4,'ATTACHED',$5,$6,$7,now()+interval '1 hour',now()+interval '1 hour')",[upload,users[0].id,text,'uploads/worker/final/'+mark,attachment.file_name,attachment.mime_type,attachment.file_size_bytes]);
   await db.query('INSERT INTO message_attachments(id,message_id,upload_id) VALUES($1,$2,$3)',[attachmentId,message.message_id,upload]);
   await db.query('UPDATE stream_revisions SET revision=revision+1 WHERE stream=$1',['room:'+text]);
   await db.query('COMMIT');
  }catch(e){await db.query('ROLLBACK');throw e;}
 }
 const beforeHistory=cacheRole?await cacheCalls():0;
 const initialHistory=await request('/rooms/'+text+'/messages','GET',undefined,users[1].token);
 assert(initialHistory.items.some(m=>m.message_id===message.message_id));
 if(attachment)assert.deepEqual(initialHistory.items.find(m=>m.message_id===message.message_id).attachments,[attachment]);
 if(cacheRole){
  step='history_cache_hits';
  const cold=await cacheCalls();assert(cold>beforeHistory,'This fixture must reach the dedicated cache origin role before repeated reads');
  for(let n=0;n<5;n++)assert((await request('/rooms/'+text+'/messages','GET',undefined,users[1].token)).items.some(m=>m.message_id===message.message_id));
  const originQueries=(await cacheCalls())-cold;
  assert(originQueries<5,'Repeated history must avoid origin queries');
  console.log(JSON.stringify({check:'history_cache_origin_queries',requests:5,originQueries}));
  check('history_cache_serves_repeated_reads_without_origin_queries');
 }
 await own('/rooms/'+text+'/messages/'+message.message_id,'PATCH',{content:'Đã sửa'});
 assert.equal((await request('/rooms/'+text+'/messages','GET',undefined,users[1].token)).items.find(m=>m.message_id===message.message_id).content,'Đã sửa');
 await request('/rooms/'+text+'/messages/'+message.message_id,'PATCH',{content:'Trái quyền'},users[1].token,403);
 await request('/rooms/'+text+'/messages/'+message.message_id+'/reactions/me','PUT',{reaction_type:'👍'},users[1].token,204);
 assert.equal((await own('/rooms/'+text+'/messages/'+message.message_id+'/reactions?limit=25')).items[0].user_id,users[1].id);
 const reacted=(await request('/rooms/'+text+'/messages','GET',undefined,users[1].token)).items.find(m=>m.message_id===message.message_id);
 assert.equal(reacted.my_reaction,'👍');assert.equal(reacted.reaction_counts['👍'],1);
 assert.equal((await own('/rooms/'+text+'/messages')).items.find(m=>m.message_id===message.message_id).my_reaction,null);
 check('history_edits_and_reactions_are_fresh_and_isolated_by_user');
 await request('/rooms/'+text+'/read-state','PUT',{last_read_sequence:message.room_sequence},users[1].token);
 const readHistory=await request('/rooms/'+text+'/messages','GET',undefined,users[1].token);
 assert.equal(readHistory.read_state.find(r=>r.user_id===users[1].id).last_read_sequence,message.room_sequence);
 const inbox=await request('/notifications','GET',undefined,users[1].token);assert(inbox.items.some(item=>item.id===message.message_id&&!item.unread));
 check('channel_chat_delivery_retry_history_edit_reaction_and_read_state');
 if(attachment){
  await db.query('BEGIN');
  try{
   const removed=await db.query('DELETE FROM message_attachments WHERE id=$1 RETURNING upload_id',[attachment.attachment_id]);
   await db.query('DELETE FROM file_uploads WHERE id=$1',[removed.rows[0].upload_id]);
   await db.query('UPDATE stream_revisions SET revision=revision+1 WHERE stream=$1',['room:'+text]);
   await db.query('COMMIT');
  }catch(e){await db.query('ROLLBACK');throw e;}
 }
 step='message_context';
 const replyBody={client_id:randomBytes(16).toString('hex'),content:'Trả lời',upload_ids:[],reply_to:message.message_id};
 const reply=await send(text,replyBody);assert.equal(reply.reply_context.message_id,message.message_id);
 const replay=await (page?own('/rooms/'+text+'/messages','POST',replyBody):request('/rooms/'+text+'/messages','POST',replyBody,users[0].token));assert.equal(replay.message_id,reply.message_id);
 await request('/rooms/'+text+'/messages','POST',{...replyBody,reply_to:reply.message_id},users[0].token,409);
 const forward=await send(text,{client_id:randomBytes(16).toString('hex'),forward_from:{room_id:text,message_id:message.message_id}});assert.equal(forward.forward_context.message_id,message.message_id);
 await request('/rooms/'+text+'/messages','POST',{client_id:randomBytes(16).toString('hex'),forward_from:{room_id:text,message_id:message.message_id}},users[2].token,404);
 await own('/rooms/'+text+'/messages/'+message.message_id,'DELETE');
 assert(!(await request('/rooms/'+text+'/messages','GET',undefined,users[1].token)).items.some(item=>item.message_id===message.message_id));
 const recent=await request('/rooms/'+text+'/messages?limit=1','GET',undefined,users[1].token);
 assert.equal(recent.items[0].message_id,forward.message_id);assert.equal(recent.has_more,true);
 const older=await request('/rooms/'+text+'/messages?limit=1&before_sequence='+recent.next_cursor,'GET',undefined,users[1].token);
 assert.equal(older.items[0].message_id,reply.message_id);
 const incremental=await request('/rooms/'+text+'/messages?after_sequence='+reply.room_sequence+'&through_sequence='+forward.room_sequence,'GET',undefined,users[1].token);
 assert.deepEqual(incremental.items.map(m=>m.message_id),[forward.message_id]);
 assert.equal(incremental.items[0].forward_context.message_id,message.message_id);
 assert.equal(older.items[0].reply_context.message_id,message.message_id);
 check('history_pagination_and_message_context_are_preserved');
 check('reply_forward_deduplication_delete_and_source_permissions');
 step='dm';
 const friend=page?await own('/friends/requests','POST',{target_user_id:users[1].id}):await request('/friends/requests','POST',{target_user_id:users[1].id},users[0].token,201);
 await request('/friends/requests/'+friend.request_id,'PATCH',{decision:'ACCEPT'},users[1].token);
 const dm=page?await own('/dms','POST',{target_user_id:users[1].id}):await request('/dms','POST',{target_user_id:users[1].id},users[0].token,201);roomIds.push(dm.room_id);
 const dmMessage=await send(dm.room_id,{...body,client_id:randomBytes(16).toString('hex')});assert.equal(dmMessage.room_id,dm.room_id);
 await waitFor(()=>events.some(e=>e.type==='MESSAGE_CREATE'&&e.data?.message_id===dmMessage.message_id));
 check('friend_dm_sends_and_receives_without_staging_token');
 step='voice';
 await request('/rooms/'+voice+'/voice/join','POST',undefined,undefined,401);
 await request('/rooms/'+voice+'/voice/join','POST',undefined,users[2].token,404);
 const grant=await own('/rooms/'+voice+'/voice/join','POST');voiceSessions.push({room:voice,id:grant.voice_session_id});
 assert.match(grant.livekit_url,/^wss:\/\/[^/]+\.livekit\.cloud/);assert.equal(typeof grant.livekit_token,'string');
 await own('/rooms/'+voice+'/voice/leave?voice_session_id='+grant.voice_session_id,'DELETE');voiceSessions.length=0;
 check('desktop_voice_join_and_leave_with_authorization');
 step='fresh_authorization';
 await request('/blocks','POST',{target_user_id:users[0].id},users[1].token,204);
 await request('/rooms/'+dm.room_id+'/messages','POST',{client_id:randomBytes(16).toString('hex'),content:'Blocked DM'},users[0].token,403);
 await request('/rooms/'+dm.room_id+'/messages','GET',undefined,users[0].token);
 await request('/auth/logout','POST',undefined,users[2].token,204);
 await request('/rooms/'+text+'/messages/'+reply.message_id,'PATCH',{content:'Revoked session'},users[2].token,401);
 await request('/auth/logout','POST',undefined,users[1].token,204);
 await request('/rooms/'+text+'/messages','GET',undefined,users[1].token,401);
 check('blocked_dm_and_revoked_sessions_take_effect_immediately');
 if(page){await page.screenshot({path:join(profile,'workspace.png')});await mkdir('docs/qa/public-client',{recursive:true});await page.screenshot({path:'docs/qa/public-client/desktop-workspace.png'});await ipc('auth_logout');check('desktop_logout');}
 check('all_public_client_requests_use_account_auth_without_shared_gate');
}catch(e){console.error(JSON.stringify({outcome:'failed',step,code:e.code||e.name,status:e.status,expected:e.expected}));process.exitCode=1;
}finally{
 socket?.terminate();if(page){for(const voice of voiceSessions)await own('/rooms/'+voice.room+'/voice/leave?voice_session_id='+voice.id,'DELETE').catch(()=>{});await ipc('auth_logout').catch(()=>{});}await browser?.close().catch(()=>{});if(child&&child.exitCode===null){child.kill();await Promise.race([once(child,'exit'),delay(5000)]);}
 if(profile)await rm(profile,{recursive:true,force:true,maxRetries:5}).catch(()=>{});
 try{
 const ids=(await db.query('SELECT id::text FROM users WHERE username=ANY($1::text[])',[users.map(u=>u.username)])).rows.map(r=>r.id);
 if(ids.length){
 await db.query('BEGIN');const rooms=(await db.query('SELECT id::text FROM rooms WHERE channel_id=$1 OR id IN(SELECT room_id FROM dm_pairs WHERE lo=ANY($2::bigint[]) AND hi=ANY($2::bigint[]))',[channelId??null,ids])).rows.map(r=>r.id);
 const sessions=(await db.query('SELECT id::text FROM voice_sessions WHERE user_id=ANY($1::bigint[])',[ids])).rows.map(r=>r.id);
 const streams=[...ids.map(id=>'user:'+id),...rooms.map(id=>'room:'+id),...sessions.map(id=>'voice-session:'+id),...(channelId?['channel:'+channelId]:[])];
 for(const table of ['outbox_events','stream_revisions'])await db.query('DELETE FROM '+table+' WHERE stream=ANY($1::text[])',[streams]);
 for(const table of ['media_jobs','voice_sessions','message_reads','message_send_receipts','messages','room_members','dm_pairs'])await db.query('DELETE FROM '+table+' WHERE room_id=ANY($1::bigint[])',[rooms]);
 await db.query('DELETE FROM file_uploads WHERE room_id=ANY($1::bigint[]) AND owner_id=ANY($2::bigint[])',[rooms,ids]);
 await db.query('DELETE FROM rooms WHERE id=ANY($1::bigint[])',[rooms]);
 if(channelId){await db.query('DELETE FROM channel_members WHERE channel_id=$1',[channelId]);await db.query('DELETE FROM channels WHERE id=$1 AND creator_id=ANY($2::bigint[]) AND name=$3',[channelId,ids,mark]);}
 await db.query('DELETE FROM user_blocks WHERE blocker_id=ANY($1::bigint[]) AND blocked_id=ANY($1::bigint[])',[ids]);
 await db.query('DELETE FROM relations WHERE lo=ANY($1::bigint[]) AND hi=ANY($1::bigint[])',[ids]);
 for(const table of ['revoked_tokens','auth_sessions','user_details'])await db.query('DELETE FROM '+table+' WHERE user_id=ANY($1::bigint[])',[ids]);
 const removed=await db.query('DELETE FROM users WHERE id=ANY($1::bigint[]) AND username=ANY($2::text[])',[ids,users.map(u=>u.username)]);assert.equal(removed.rowCount,ids.length);await db.query('COMMIT');
 }
 check('synthetic_accounts_rooms_and_sessions_removed');
 }catch(e){await db.query('ROLLBACK').catch(()=>{});console.error(JSON.stringify({outcome:'cleanup_failed',fixture:mark,code:e.code||e.name}));process.exitCode=1}finally{await db.end();}
 await mkdir('docs/qa/public-client',{recursive:true});await writeFile('docs/qa/public-client/result.json',JSON.stringify({outcome:process.exitCode?'failed':'passed',checks},null,2));
}
