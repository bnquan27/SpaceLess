import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Home, MessageSquare, MonitorUp, Volume2 } from "lucide-react";
import { initials, useBackend } from "@/lib/workspace-backend";
import { ChannelMark } from "./channel-mark";
import { PreviewAvatar } from "./preview-images";
import { userTarget } from './user-interactions';
import { AddChannelDialog } from "./add-channel-dialog";
import { VOICE_ROOMS_DATA } from "./voice-stage-view";
import type { HomeServerItem } from "./home-hub-view";

interface WorkspaceDockProps {
  servers: HomeServerItem[];
  channelCodes: ReadonlyMap<string, string>;
  currentChannelId: string;
  inLobby: boolean;
  inDm: boolean;
  currentUser: string;
  settingsOpen: boolean;
  unreadDms: number;
  previewSharingChannelId?: string;
  onHome: () => void;
  onDm: () => void;
  onChannel: (id: string) => void;
  onSettings: () => void;
}

type DockHint = { label: string; left: number; bottom: number; channelId?: string };
type ChannelVoice = { members: Map<string, string>; sharing: boolean };
const previewVoiceMembers = Object.values(VOICE_ROOMS_DATA).flatMap(room => room.participants.map(member => member.name));

export function WorkspaceDock({ servers, channelCodes, currentChannelId, inLobby, inDm, currentUser, settingsOpen, unreadDms, previewSharingChannelId, onHome, onDm, onChannel, onSettings }: WorkspaceDockProps) {
  const backend = useBackend();
  const data = backend?.data;
  const sdkRoomId = backend?.voice.connected ? backend.voice.roomId : undefined;
  const sdkSharing = Boolean(backend?.voice.shares.length);
  const localSharing = backend?.voice.shares.some(share => share.isLocal) ?? false;
  const channelVoice = useMemo(() => {
    const activity = new Map<string, ChannelVoice>();
    const addMember = (channelId: string, userId: string, name: string, sharing: boolean) => {
      const voice = activity.get(channelId) ?? { members: new Map(), sharing: false };
      voice.members.set(userId, name);
      voice.sharing ||= sharing;
      activity.set(channelId, voice);
    };
    if (!data) {
      for (const name of previewVoiceMembers) addMember('uiux', name, name, false);
      if (previewSharingChannelId) addMember(previewSharingChannelId, 'preview-self', currentUser, true);
      return activity;
    }

    const channelsByRoom = new Map(data.rooms.filter(room => room.type === 'VOICE').map(room => [room.room_id, room.channel_id]));
    const names = new Map([
      ...data.channels.flatMap(channel => channel.members), ...data.friends, data.profile,
    ].map(member => [member.user_id, member.full_name]));
    for (const state of data.voice_states) {
      const channelId = channelsByRoom.get(state.room_id);
      if (channelId && state.state === 'CONNECTED') {
        const sharing = state.room_id === sdkRoomId && state.user_id === data.profile.user_id ? localSharing : Boolean(state.screen_video_sid);
        addMember(channelId, state.user_id, names.get(state.user_id) ?? 'Thành viên', sharing);
      }
    }
    const currentVoiceChannel = sdkRoomId && channelsByRoom.get(sdkRoomId);
    if (currentVoiceChannel) addMember(currentVoiceChannel, data.profile.user_id, data.profile.full_name, sdkSharing);
    return activity;
  }, [data, sdkRoomId, sdkSharing, localSharing, previewSharingChannelId, currentUser]);
  const [hint, setHint] = useState<DockHint | null>(null);
  const hintTimeout=useRef<number>(undefined);
  const hideHint=()=>{window.clearTimeout(hintTimeout.current);hintTimeout.current=window.setTimeout(()=>setHint(null),250)};
  useEffect(()=>()=>window.clearTimeout(hintTimeout.current),[]);
  const skipSettingsFocusHint = useRef(false);
  const hintId = useId();
  const hintVoice = hint?.channelId ? channelVoice.get(hint.channelId) : undefined;
  const showHint = (element: HTMLElement, label: string, channelId?: string) => {
    window.clearTimeout(hintTimeout.current);
    const rect = element.getBoundingClientRect();
    setHint({ label, channelId, left: Math.max(112, Math.min(window.innerWidth - 112, rect.left + rect.width / 2)), bottom: window.innerHeight - (element.closest('nav')?.getBoundingClientRect().top ?? rect.top) + 8 });
  };
  const dockButton = ({ label, caption, tooltip = label, channelId, active = false, opensSettings = false, children, onClick }: { label: string; caption?: string; tooltip?: string; channelId?: string; active?: boolean; opensSettings?: boolean; children: ReactNode; onClick: () => void }) => (
    <button type="button" aria-label={label} aria-haspopup={opensSettings ? 'dialog' : undefined} aria-expanded={opensSettings ? settingsOpen : undefined} aria-current={active ? channelId ? 'location' : 'page' : undefined} aria-describedby={channelId && hint?.channelId === channelId ? hintId : undefined}
      onClick={event => {
        if (opensSettings) skipSettingsFocusHint.current = document.activeElement === event.currentTarget;
        setHint(null);
        onClick();
      }}
      onPointerEnter={opensSettings ? undefined : event => showHint(event.currentTarget, tooltip, channelId)}
      onPointerMove={opensSettings ? event => {
        if (!settingsOpen && event.pointerType !== 'touch' && hint?.label !== tooltip) showHint(event.currentTarget, tooltip);
      } : undefined}
      onPointerLeave={hideHint}
      onFocus={event => {
        if (opensSettings) {
          if (settingsOpen) return;
          const returnedFromSettings = skipSettingsFocusHint.current;
          skipSettingsFocusHint.current = false;
          if (returnedFromSettings || !event.currentTarget.matches(':focus-visible')) return;
        }
        showHint(event.currentTarget, tooltip, channelId);
      }}
      onBlur={() => setHint(null)}
      className="workspace-dock-button">
      {children}{caption && <span className="workspace-dock-caption" aria-hidden="true">{caption}</span>}
    </button>
  );
  return <nav onKeyDown={event => { if (event.key === "Escape") setHint(null); }} aria-label="Điều hướng kênh và tin nhắn" className="workspace-dock relative z-40 flex min-h-16 shrink-0 items-center justify-center border-t border-white/10 bg-ui-chrome px-2 pb-[env(safe-area-inset-bottom)]">
    <div className="flex min-w-0 max-w-full items-center justify-center gap-1 sm:gap-2">
      {dockButton({ label: 'Tổng quan', caption: 'Tổng quan', active: inLobby, onClick: onHome, children: <Home className="size-5" /> })}
      {dockButton({ label: 'Tin nhắn trực tiếp', caption: 'Tin nhắn', active: inDm, onClick: onDm, children: <span className="relative"><MessageSquare className="size-5" />{unreadDms > 0 && <span className="absolute -right-2 -top-2 grid min-w-4 place-items-center rounded-full bg-ui-signal px-1 text-[10px] font-bold text-ui-canvas">{unreadDms > 99 ? '99+' : unreadDms}</span>}</span> })}
      <span aria-hidden="true" className="mx-0.5 h-6 w-px shrink-0 bg-white/10" />
      <div aria-label="Danh sách kênh" className="flex min-w-0 items-center gap-1 overflow-x-auto py-1 sm:gap-2" onScroll={() => setHint(null)}>
        {servers.map(server => {
          const voice = channelVoice.get(server.id);
          const ActivityIcon = voice?.sharing ? MonitorUp : Volume2;
          return <div key={server.id} className="shrink-0">{dockButton({
            label: `Kênh: ${server.name}${channelCodes.get(server.id) ? ` (${channelCodes.get(server.id)})` : ''}`,
            tooltip: server.name,
            channelId: server.id,
            active: currentChannelId === server.id,
            onClick: () => onChannel(server.id),
            children: <span className="relative">
              <ChannelMark id={server.id} initials={server.shortName} className="size-8 rounded-lg text-xs" />
              {voice && <span aria-hidden="true" data-channel-activity={voice.sharing ? 'screen' : 'voice'} className="absolute -top-1 -right-1 grid size-4 place-items-center rounded-full bg-[#137c47] text-white ring-2 ring-ui-chrome"><ActivityIcon size={10} /></span>}
            </span>,
          })}</div>;
        })}
      </div>
      <div className="shrink-0" onPointerEnter={event => showHint(event.currentTarget, 'Thêm kênh')} onPointerLeave={() => setHint(null)} onFocus={event => showHint(event.currentTarget, 'Thêm kênh')} onBlur={() => setHint(null)}><AddChannelDialog /></div>
      <span aria-hidden="true" className="mx-0.5 h-6 w-px shrink-0 bg-white/10" />
      {dockButton({ label: `Cài đặt người dùng ${currentUser}`, caption: 'Cài đặt', tooltip: 'Cài đặt cá nhân', opensSettings: true, onClick: onSettings, children: <span className="relative block size-8 rounded-full bg-ui-raised"><PreviewAvatar name={currentUser} initials={currentUser.slice(0, 2)} /></span> })}
    </div>
    {hint && <div id={hintId} role={hintVoice?'group':'tooltip'} aria-label={hintVoice?'Thành viên đang thoại':undefined} onPointerEnter={()=>window.clearTimeout(hintTimeout.current)} onPointerLeave={hideHint} className={`fixed z-50 w-max max-w-[220px] -translate-x-1/2 rounded-lg border border-ui-edge bg-ui-raised px-2.5 py-1.5 text-xs font-medium text-ui-ink shadow-lg [overflow-wrap:anywhere] ${hintVoice ? 'pointer-events-auto' : 'pointer-events-none text-center'}`} style={{ left: hint.left, bottom: hint.bottom }}>
      <div className="font-semibold">{hint.label}</div>
      {hintVoice && <div className="mt-1.5 flex items-start gap-2 border-t border-white/15 pt-1.5">
        <Volume2 aria-hidden="true" size={14} className="mt-1.5 shrink-0 text-ui-signal" />
        {hintVoice.sharing && <span className="sr-only">Đang chia sẻ màn hình.</span>}
        <ul aria-label="Đang trong phòng thoại" className="flex flex-wrap gap-1">
          {[...hintVoice.members].map(([id, name]) => <li key={id}><button type="button" {...userTarget(id,name)} aria-label={`Xem hồ sơ ${name}`} className="relative grid size-7 shrink-0 place-items-center rounded-full bg-ui-raised text-[9px] font-semibold ring-1 ring-white/20 hover:ring-ui-accent focus-visible:outline-2 focus-visible:outline-ui-accent"><PreviewAvatar name={name} initials={initials(name)} userId={id} /></button></li>)}
        </ul>
      </div>}
    </div>}
  </nav>;
}
