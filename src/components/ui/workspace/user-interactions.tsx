import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AtSign, Ban, Copy, Hash, MessageSquare, MonitorUp, Phone, User, UserPlus, Volume2, X } from 'lucide-react';
import { initials, useBackend } from '@/lib/workspace-backend';
import { accountIdForParticipant, errorText, type Person } from '@/lib/api';
import { PreviewAvatar } from './preview-images';
import { ShareVideo } from './share-video';
import { ChannelModal } from './channel-modal';

export function UserIdentity({name,userId,className=''}:{name:string;userId?:string;className?:string}) {
  return <button type="button" {...userTarget(userId,name)} aria-label={'Xem hồ sơ '+name} className={'rounded text-left font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-ui-accent '+className}>{name}</button>;
}
export function userTarget(userId:string|undefined,name:string) {
  return {'data-user-target':'','data-person-id':userId,'data-person-name':name.replace(/ \(Bạn\)$/,'')};
}
const previewMemberIds:Record<string,string>={'Hoàng Đạt':'f1','Thu Hà':'f2','Quốc Bảo':'f3','Minh Anh':'f4','Đăng Khoa':'f5'};
type Popup={person:Person;x:number;y:number;mode:'activity'|'profile'|'menu';sticky:boolean};

export function UserInteractions({children,onMessage,onVoice,onWatchStream,channelId}:{children:ReactNode;onMessage:(id:string)=>void;onVoice:(roomId:string,channelId:string)=>void;onWatchStream?:(participantId:string)=>void;channelId?:string}) {
  const backend=useBackend();
  const [popup,setPopup]=useState<Popup>();
  const latestPopup=useRef(popup);latestPopup.current=popup;
  const [panel,setPanel]=useState<'invite'|'role'>();
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  const [confirm,setConfirm]=useState<'remove'|'block'>();
  const [nicknameOpen,setNicknameOpen]=useState(false),[nickname,setNickname]=useState('');
  const [volume,setVolume]=useState(100);
  const popupRef=useRef<HTMLDivElement>(null),trigger=useRef<HTMLElement|null>(null);
  const hover=useRef<number>(undefined),closing=useRef<number>(undefined);
  const ownId=backend?.data.profile.user_id??'preview';
  const person=popup?(backend?[backend.data.profile,...backend.data.friends,...backend.data.channels.flatMap(channel=>channel.members)].find(value=>value.user_id===popup.person.user_id)??popup.person:popup.person):undefined;
  const apiPerson=!!backend&&!!person&&/^[1-9][0-9]*$/.test(person.user_id);
  const self=person?.user_id===ownId;
  const friend=!!backend?.data.friends.some(user=>user.user_id===person?.user_id);
  const pendingFriend=!!backend?.data.friend_requests.some(request=>request.user.user_id===person?.user_id);
  const voice=backend?.data.voice_states.find(state=>state.user_id===person?.user_id);
  const ownVoice=self&&backend?.voice.connected;
  const voiceActive=!!voice||!!ownVoice;
  const voiceIdentity=voice?'voice-'+voice.voice_session_id:undefined;
  const room=backend?.data.rooms.find(room=>room.room_id===(voice?.room_id??(ownVoice?backend.voice.roomId:undefined)));
  const voiceChannel=backend?.data.channels.find(channel=>channel.channel_id===room?.channel_id);
  const sameRoom=!!room&&backend?.voice.connection.kind!=='idle'&&backend?.voice.roomId===room.room_id;
  const canJoin=!!room?.channel_id&&!sameRoom;
  const sharing=!!voice?.screen_video_sid||!!(self&&backend?.voice.shares.some(share=>share.isLocal));
  const share=backend?.voice.shares.find(share=>share.participantId===person?.user_id||!!voiceIdentity&&share.participantId===voiceIdentity||self&&share.isLocal);
  const online=self||backend?.friendPresence[person?.user_id??'']?.online;
  const status=voiceActive?'Trong phòng thoại':online===true?'Đang trực tuyến':online===false?'Ngoại tuyến':'Chưa có trạng thái';
  const common=backend?.data.channels.filter(channel=>channel.members.some(user=>user.user_id===person?.user_id))??[];
  const currentChannel=backend?.data.channels.find(channel=>channel.channel_id===channelId);
  const role=currentChannel?.members.find(member=>member.user_id===person?.user_id)?.role;
  const canManage=currentChannel?.role==='CREATOR'&&role&&role!=='CREATOR'&&!self;
  const eligibleInvites=backend?.data.channels.filter(channel=>['CREATOR','MODERATOR'].includes(channel.role)&&!channel.members.some(member=>member.user_id===person?.user_id))??[];
  const remote=backend?.voice.participants.some(user=>(user.id===person?.user_id||!!voiceIdentity&&user.id===voiceIdentity)&&!user.isLocal);

  function target(event:React.SyntheticEvent,menu=false) {
    if(!(event.target instanceof Element)||event.target.closest('[data-user-popup]'))return;
    if(!menu&&event.target.closest('[data-user-action], [aria-label^="Cài đặt người dùng"]'))return;
    const element=event.target.closest<HTMLElement>('[data-user-target]')??event.target.closest<HTMLElement>('[data-person-id],[data-person-name]');
    if(!element)return;
    const pool=backend?[backend.data.profile,...backend.data.friends,...backend.data.friend_requests.map(request=>request.user),...backend.data.channels.flatMap(channel=>channel.members)]:[];
    const name=element.dataset.personName??'';
    const accountId=backend?accountIdForParticipant(element.dataset.personId,backend.data,backend.voice.participants.find(person=>person.isLocal)?.id):element.dataset.personId;
    const matches=[...new Map(pool.filter(user=>accountId?user.user_id===accountId:user.full_name===name).map(user=>[user.user_id,user])).values()];
    if(matches.length>1)return;
    const person=matches[0]??{user_id:backend?accountId??'unknown:'+name:previewMemberIds[name]??'preview:'+name,full_name:name,username:'',avatar_url:null};
    if(!person.full_name)return;
    return {element,person};
  }
  function close(){window.clearTimeout(hover.current);window.clearTimeout(closing.current);setPopup(undefined);setConfirm(undefined);setNicknameOpen(false)}
  function open(element:HTMLElement,person:Person,mode:Popup['mode'],sticky:boolean,x?:number,y?:number) {
    window.clearTimeout(hover.current);window.clearTimeout(closing.current);
    if(mode==='activity'&&!backend?.data.voice_states.some(state=>state.user_id===person.user_id)&&!(person.user_id===ownId&&backend?.voice.connected)){if(latestPopup.current?.mode==='activity')close();return}
    const rect=element.getBoundingClientRect();trigger.current=element;
    setPanel(undefined);setError('');setNotice('');setConfirm(undefined);setVolume(backend?.voice.userVolume(person.user_id)??100);
    const side=rect.left>window.innerWidth/2?rect.left-328:rect.right+8;
    setPopup({person,x:x??(mode==='activity'?side:rect.left),y:y??rect.top,mode,sticky});
  }
  function closeAfterHover(){window.clearTimeout(closing.current);closing.current=window.setTimeout(()=>{if(!latestPopup.current?.sticky)close()},220)}
  useEffect(()=>{if(popup?.mode==='activity'&&!voiceActive)close()},[popup?.mode,voiceActive]);
  useLayoutEffect(()=>{
    if(!popup||popup.mode==='profile'||!popupRef.current)return;
    const node=popupRef.current,rect=node.getBoundingClientRect();
    node.style.left=Math.max(8,Math.min(popup.x,window.innerWidth-rect.width-8))+'px';
    node.style.top=Math.max(8,Math.min(popup.y,window.innerHeight-rect.height-8))+'px';
    if(popup.mode==='menu')node.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  },[popup,panel,error]);
  useEffect(()=>{
    if(!popup||popup.mode==='profile')return;
    const outside=(event:PointerEvent)=>{if(event.target instanceof Node&&!popupRef.current?.contains(event.target)&&!trigger.current?.contains(event.target)&&!confirm&&!nicknameOpen)close()};
    const keyboard=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!confirm&&!nicknameOpen){event.preventDefault();close();trigger.current?.focus()}};
    const resize=()=>setPopup(previous=>previous?{...previous}:undefined);
    document.addEventListener('pointerdown',outside);document.addEventListener('keydown',keyboard);window.addEventListener('resize',resize);
    return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',keyboard);window.removeEventListener('resize',resize)};
  },[popup,confirm,nicknameOpen]);
  useEffect(()=>()=>{window.clearTimeout(hover.current);window.clearTimeout(closing.current)},[]);
  async function run(action:()=>Promise<unknown>,message:string){if(busy)return;setBusy(true);setError('');try{await action();await backend?.refresh();setNotice(message)}catch(cause){setError(errorText(cause))}finally{setBusy(false)}}
  const itemClass='flex min-h-10 w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm hover:bg-ui-accent/15 focus-visible:bg-ui-accent/20 disabled:cursor-default disabled:opacity-45';
  function showProfile(value?:typeof panel){setPanel(value);setPopup(previous=>previous?{...previous,mode:'profile',sticky:true}:undefined)}
  function join(watch=false){if(!room?.channel_id||!person)return;if(watch)onWatchStream?.(share?.participantId??voiceIdentity??person.user_id);onVoice(room.room_id,room.channel_id);close()}
  const activity=voiceActive&&<section aria-label="Hoạt động phòng thoại" className="overflow-hidden rounded-xl bg-ui-raised p-3">
    <p className="flex items-center gap-2 text-xs font-semibold text-ui-secondary">{sharing?<MonitorUp size={15}/>:<Volume2 size={15}/>} {sharing?'Đang stream':'Trong phòng thoại'}{sharing&&<span className="ml-auto rounded bg-[#a62d45] px-1.5 py-0.5 text-[10px] text-white">TRỰC TIẾP</span>}</p>
    {sharing&&(share?<div className="mt-3 overflow-hidden rounded-lg"><ShareVideo share={share} thumbnail/></div>:<div className="mt-3 grid aspect-video place-items-center rounded-lg bg-ui-canvas text-sm text-ui-secondary"><span className="flex items-center gap-2"><MonitorUp size={20}/>Đang phát trực tiếp</span></div>)}
    <p className="mt-3 truncate text-sm font-semibold">{room?.room_name??'Phòng thoại'}</p>{voiceChannel&&<p className="mt-1 truncate text-xs text-ui-secondary">{voiceChannel.channel_name}</p>}
    {sharing?<button disabled={!room?.channel_id||busy} className="mt-3 min-h-10 w-full rounded-lg bg-ui-signal text-sm font-semibold text-ui-canvas disabled:opacity-50" onClick={()=>join(true)}>Xem stream</button>:canJoin&&<button disabled={busy} className="mt-3 min-h-10 w-full rounded-lg bg-ui-accent text-sm font-semibold text-ui-accent-ink disabled:opacity-50" onClick={()=>join()}>Tham gia thoại</button>}
  </section>;
  const feedback=<>{error&&<p role="alert" className="px-3 py-2 text-sm leading-6 text-[#ffa8b5]">{error}</p>}{notice&&<p role="status" className="px-3 py-2 text-sm leading-6 text-ui-signal">{notice}</p>}</>;
  const content=popup&&person&&popup.mode!=='profile'&&<div ref={popupRef} data-user-popup role={popup.mode==='menu'?'menu':'dialog'} aria-label={(popup.mode==='menu'?'Thao tác với ':'Hoạt động của ')+person.full_name} tabIndex={-1}
    className={'fixed z-[100] max-h-[calc(100dvh-1rem)] overflow-y-auto rounded-xl bg-ui-panel text-ui-ink shadow-[0_12px_40px_#0007] ring-1 ring-ui-edge '+(popup.mode==='menu'?'w-64 p-2':'w-[min(320px,calc(100vw-1rem))] p-3')}
    style={{left:popup.x,top:popup.y}} onPointerEnter={()=>window.clearTimeout(closing.current)} onPointerLeave={()=>{if(!latestPopup.current?.sticky)closeAfterHover()}}
    onContextMenu={event=>{event.preventDefault();event.stopPropagation();setPopup({...popup,mode:'menu',sticky:true,x:event.clientX,y:event.clientY})}}
    onKeyDown={event=>{if(popup.mode!=='menu'||!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;event.preventDefault();const buttons=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));const index=buttons.indexOf(document.activeElement as HTMLButtonElement);buttons[event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus()}}>
    {popup.mode==='menu'?<>
      <button role="menuitem" className={itemClass} onClick={()=>showProfile()}><User size={17}/>Hồ sơ</button>
      {apiPerson&&<>
      {!self&&<button role="menuitem" className={itemClass} onClick={()=>{setNickname(backend?.nicknames[person.user_id]??'');setNicknameOpen(true)}}><User size={17}/>Chỉnh biệt danh</button>}
      <button role="menuitem" className={itemClass} disabled={self} onClick={()=>{const event=new CustomEvent('spaceless-mention',{detail:person,cancelable:true});window.dispatchEvent(event);if(event.defaultPrevented)close();else setError('Hãy mở một phòng trò chuyện để đề cập người này.')}}><AtSign size={17}/>Đề cập</button>
      {friend&&!self&&<button role="menuitem" className={itemClass} onClick={()=>{onMessage(person.user_id);close()}}><MessageSquare size={17}/>Nhắn tin</button>}
      {canJoin&&<button role="menuitem" className={itemClass} onClick={()=>join()}><Phone size={17}/>Tham gia thoại</button>}
      {sharing&&<button role="menuitem" className={itemClass} onClick={()=>join(true)}><MonitorUp size={17}/>Xem stream</button>}
      {remote&&<div className="my-2 border-y border-ui-edge px-3 py-3"><label className="block text-xs text-ui-secondary">Âm lượng người dùng <span className="float-right">{volume}%</span><input className="mt-3 w-full accent-ui-accent" aria-label="Âm lượng người dùng" type="range" min="0" max="200" value={volume} onChange={event=>{const value=Number(event.target.value);setVolume(value);backend?.voice.setUserVolume(person.user_id,value)}}/></label><button role="menuitemcheckbox" aria-checked={volume===0} className={itemClass} onClick={()=>{const value=volume===0?100:0;setVolume(value);backend?.voice.setUserVolume(person.user_id,value)}}><Volume2 size={17}/>{volume===0?'Bật âm':'Tắt âm'}</button></div>}
      {!self&&<><div className="my-1 border-t border-ui-edge"/><button role="menuitem" className={itemClass} disabled={(!friend&&pendingFriend)||busy} onClick={()=>friend?setConfirm('remove'):void run(()=>backend!.api.request('/friends/requests','POST',{target_user_id:person.user_id}),'Đã gửi lời mời kết bạn.')}><UserPlus size={17}/>{friend?'Xóa bạn':pendingFriend?'Đang chờ kết bạn':'Thêm bạn'}</button>
      {friend&&eligibleInvites.length>0&&<button role="menuitem" className={itemClass} onClick={()=>showProfile('invite')}><UserPlus size={17}/>Mời vào kênh</button>}
      {canManage&&<button role="menuitem" className={itemClass} onClick={()=>showProfile('role')}><User size={17}/>Vai trò trong kênh</button>}
      <button role="menuitem" className={itemClass+' text-[#ffa8b5]'} onClick={()=>setConfirm('block')}><Ban size={17}/>Chặn</button></>}
      <div className="my-1 border-t border-ui-edge"/><button role="menuitem" className={itemClass} onClick={()=>void run(()=>navigator.clipboard.writeText(person.user_id),'Đã sao chép ID người dùng.')}><Copy size={17}/>Sao chép ID người dùng</button>
      </>}
    </>:<><div className="mb-3 flex min-w-0 items-center gap-3"><div className="relative grid size-9 shrink-0 place-items-center rounded-full bg-ui-raised font-semibold"><PreviewAvatar userId={person.user_id} name={person.full_name} initials={initials(person.full_name)}/></div><span className="min-w-0 truncate text-sm font-semibold">{person.full_name}</span></div>{activity}</>}
    {feedback}
  </div>;
  return <div className="contents" onClickCapture={event=>{if(event.target instanceof Element&&event.target.closest('[data-user-message]')){close();return}const hit=target(event);if(hit){event.preventDefault();event.stopPropagation();open(hit.element,hit.person,'activity',true)}}}
    onContextMenuCapture={event=>{const hit=target(event,true);if(hit){event.preventDefault();event.stopPropagation();open(hit.element,hit.person,'menu',true,event.clientX,event.clientY)}}}
    onKeyDownCapture={event=>{const menu=event.key==='ContextMenu'||event.shiftKey&&event.key==='F10';const hit=target(event,menu);if(!hit)return;if(menu){event.preventDefault();event.stopPropagation();open(hit.element,hit.person,'menu',true)}else if((event.key==='Enter'||event.key===' ')&&event.target===hit.element&&!hit.element.matches('button,a,input,textarea,select')){event.preventDefault();event.stopPropagation();open(hit.element,hit.person,'activity',true)}}}
    onPointerOverCapture={event=>{if(latestPopup.current?.sticky)return;const hit=target(event);if(!hit)return;window.clearTimeout(closing.current);window.clearTimeout(hover.current);hover.current=window.setTimeout(()=>{if(!latestPopup.current?.sticky)open(hit.element,hit.person,'activity',false)},450)}}
    onPointerOutCapture={event=>{if(event.relatedTarget instanceof Node&&(popupRef.current?.contains(event.relatedTarget)||trigger.current?.contains(event.relatedTarget)))return;window.clearTimeout(hover.current);if(!latestPopup.current?.sticky)closeAfterHover()}}>
    {children}{content&&createPortal(content,trigger.current?.closest('dialog[open], [role="dialog"][aria-modal="true"], [data-user-popup-host]')??document.getElementById('workspace-popups')??document.body)}
    {popup?.mode==='profile'&&person&&<ChannelModal labelledBy="member-profile-title" dismissOnBackdrop returnFocusRef={trigger} onDismiss={close} className="max-w-4xl overflow-y-auto rounded-2xl border border-ui-edge bg-ui-panel p-4 text-ui-ink sm:p-6">
      <div data-user-popup className="relative"><button data-dialog-initial-focus aria-label="Đóng hồ sơ" onClick={close} className="absolute right-0 top-0 grid size-9 place-items-center rounded-lg bg-ui-raised hover:bg-ui-accent/20"><X size={18}/></button>
      <div className="grid gap-6 pt-12 md:grid-cols-[minmax(0,0.85fr)_minmax(0,1fr)]">
        <section className="overflow-hidden rounded-xl border border-ui-edge bg-ui-canvas"><div className="h-28 bg-ui-accent/20"/><div className="px-5 pb-6"><div className="relative -mt-11 mb-5 grid size-22 place-items-center rounded-full bg-ui-raised text-2xl font-semibold ring-6 ring-ui-canvas"><PreviewAvatar userId={person.user_id} name={person.full_name} initials={initials(person.full_name)}/><span className={'absolute bottom-0 right-0 size-5 rounded-full border-4 border-ui-canvas '+(voiceActive||online?'bg-ui-signal':'bg-ui-muted')}/></div>
        <h2 id="member-profile-title" className="wrap-anywhere text-2xl font-semibold">{person.full_name}</h2>{person.username&&<p className="mt-2 wrap-anywhere text-sm text-ui-secondary">@{person.username}</p>}<p className="mt-3 text-sm text-ui-secondary">{status}</p>
        {apiPerson&&!self&&<div className="mt-6 flex flex-wrap gap-2"><button disabled={busy||pendingFriend&&!friend} onClick={()=>friend?setConfirm('remove'):void run(()=>backend!.api.request('/friends/requests','POST',{target_user_id:person.user_id}),'Đã gửi lời mời kết bạn.')} className="flex min-h-10 items-center gap-2 rounded-lg bg-ui-accent px-4 text-sm font-semibold text-ui-accent-ink disabled:opacity-50"><UserPlus size={16}/>{friend?'Xóa bạn':pendingFriend?'Đang chờ':'Thêm bạn'}</button>{friend&&<button onClick={()=>{onMessage(person.user_id);close()}} className="flex min-h-10 items-center gap-2 rounded-lg bg-ui-raised px-4 text-sm font-semibold"><MessageSquare size={16}/>Nhắn tin</button>}</div>}
        {apiPerson&&<div className="mt-6 border-t border-ui-edge pt-5"><p className="text-xs text-ui-secondary">ID người dùng</p><p className="mt-2 break-all text-sm">{person.user_id}</p><button onClick={()=>void run(()=>navigator.clipboard.writeText(person.user_id),'Đã sao chép ID người dùng.')} className="mt-3 flex min-h-9 items-center gap-2 text-sm text-ui-secondary"><Copy size={15}/>Sao chép ID</button></div>}
        </div></section>
        <div className="min-w-0 space-y-5"><h3 className="text-sm font-semibold">Hoạt động</h3>{voiceActive?activity:<p className="rounded-xl border border-ui-edge p-5 text-sm leading-6 text-ui-secondary">Hiện không ở trong phòng thoại.</p>}
        {common.length>0&&<section className="rounded-xl border border-ui-edge p-4"><h3 className="font-semibold">Kênh chung · {common.length}</h3><ul className="mt-3 space-y-3">{common.map(channel=><li key={channel.channel_id} className="flex min-w-0 items-center gap-3 text-sm"><Hash size={17} className="shrink-0 text-ui-accent"/><span className="truncate">{channel.channel_name}</span></li>)}</ul></section>}
        {panel==='invite'&&<section className="rounded-xl border border-ui-edge p-4"><h3 className="mb-2 font-semibold">Chọn kênh để mời</h3>{eligibleInvites.map(channel=><button key={channel.channel_id} disabled={busy} className={itemClass} onClick={()=>void run(()=>backend!.api.request('/channels/'+channel.channel_id+'/invitations','POST',{target_user_id:person.user_id}),'Đã gửi lời mời vào kênh.')}>{channel.channel_name}</button>)}</section>}
        {panel==='role'&&canManage&&<label className="block rounded-xl border border-ui-edge p-4 text-sm">Vai trò trong {currentChannel?.channel_name}<select disabled={busy} value={role} className="mt-3 w-full rounded-lg bg-ui-canvas p-3" onChange={event=>void run(()=>backend!.api.request('/channels/'+channelId+'/members/'+person.user_id+'/role','PATCH',{role:event.target.value}),'Đã cập nhật vai trò.')}><option value="MEMBER">Thành viên</option><option value="MODERATOR">Điều hành viên</option></select></label>}
        {feedback}</div>
      </div></div>
    </ChannelModal>}
    {confirm&&person&&<ChannelModal labelledBy="confirm-user-action" alert className="max-w-md rounded-xl border border-ui-edge bg-ui-panel p-6 text-ui-ink" onDismiss={()=>setConfirm(undefined)}><div data-user-popup><h2 id="confirm-user-action" className="text-xl font-semibold">{confirm==='block'?'Chặn':'Xóa bạn với'} {person.full_name}?</h2><p className="mt-3 text-sm leading-6 text-ui-secondary">{confirm==='block'?'Quan hệ bạn bè sẽ bị xóa. Bạn không thể nhắn tin riêng hoặc mời trực tiếp khi đang chặn.':'Lịch sử tin nhắn riêng vẫn được giữ nhưng sẽ chuyển sang chỉ đọc.'}</p><div className="mt-5 flex justify-end gap-3"><button data-dialog-initial-focus disabled={busy} onClick={()=>setConfirm(undefined)} className="min-h-10 rounded-lg px-4 hover:bg-ui-raised">Hủy</button><button disabled={busy} className="min-h-10 rounded-lg bg-[#a62d45] px-4 font-semibold text-white" onClick={()=>void run(async()=>{if(confirm==='block')await backend!.api.request('/blocks','POST',{target_user_id:person.user_id});else await backend!.api.request('/friends/'+person.user_id,'DELETE');setConfirm(undefined);close()},'Đã cập nhật.')}>{busy?'Đang xử lý…':confirm==='block'?'Chặn':'Xóa bạn'}</button></div></div></ChannelModal>}
    {nicknameOpen&&person&&backend&&<ChannelModal labelledBy="nickname-title" returnFocusRef={trigger} onDismiss={()=>{if(!busy)setNicknameOpen(false)}} className="max-w-md rounded-xl border border-ui-edge bg-ui-panel p-6 text-ui-ink"><form data-user-popup onSubmit={event=>{event.preventDefault();if(busy)return;setBusy(true);setError('');void backend.setNickname(person.user_id,nickname).then(close).catch(cause=>setError(errorText(cause))).finally(()=>setBusy(false))}}><h2 id="nickname-title" className="text-xl font-semibold">Chỉnh biệt danh</h2><p className="mt-3 text-sm leading-6 text-ui-secondary">Chỉ bạn nhìn thấy biệt danh này, lưu riêng theo tài khoản trên thiết bị. Tên gốc: {person.original_name??person.full_name}.</p><label className="mt-5 block text-sm">Biệt danh<input data-dialog-initial-focus maxLength={100} value={nickname} onChange={event=>setNickname(event.target.value)} placeholder={person.original_name??person.full_name} disabled={busy} className="mt-2 w-full rounded-lg border border-ui-edge bg-ui-canvas p-3"/></label><p className="mt-2 text-xs text-ui-secondary">Để trống để trở về tên gốc. Tối đa 50 ký tự.</p>{error&&<p role="alert" className="mt-3 text-sm text-[#ffa8b5]">{error}</p>}<div className="mt-5 flex justify-end gap-2"><button type="button" disabled={busy} onClick={()=>setNicknameOpen(false)} className="min-h-10 rounded-lg px-4 hover:bg-ui-raised">Hủy</button><button disabled={busy} className="min-h-10 rounded-lg bg-ui-accent px-4 font-semibold text-ui-accent-ink">{busy?'Đang lưu…':'Lưu biệt danh'}</button></div></form></ChannelModal>}
  </div>;
}
