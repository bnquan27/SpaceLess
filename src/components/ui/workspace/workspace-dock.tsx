import { useId, useMemo, useState, type ReactNode } from "react";
import { Home, MessageSquare, MonitorUp, Volume2 } from "lucide-react";
import { initials, useBackend } from "@/lib/workspace-backend";
import { ChannelMark } from "./channel-mark";
import { PreviewAvatar } from "./preview-images";
import { JoinChannelDialog } from "./join-channel-dialog";
import { VOICE_ROOMS_DATA } from "./voice-stage-view";
import type { HomeServerItem } from "./home-hub-view";

interface WorkspaceDockProps {
  servers: HomeServerItem[];
  channelCodes: ReadonlyMap<string, string>;
  currentChannelId: string;
  inLobby: boolean;
  inDm: boolean;
  currentUser: string;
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

export function WorkspaceDock({ servers, channelCodes, currentChannelId, inLobby, inDm, currentUser, unreadDms, previewSharingChannelId, onHome, onDm, onChannel, onSettings }: WorkspaceDockProps) {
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
  const hintId = useId();
  const hintVoice = hint?.channelId ? channelVoice.get(hint.channelId) : undefined;
  const showHint = (element: HTMLElement, label: string, channelId?: string) => {
    const rect = element.getBoundingClientRect();
    setHint({ label, channelId, left: Math.max(112, Math.min(window.innerWidth - 112, rect.left + rect.width / 2)), bottom: window.innerHeight - (element.closest('nav')?.getBoundingClientRect().top ?? rect.top) + 8 });
  };
  const dockButton = ({ label, tooltip = label, channelId, active = false, children, onClick }: { label: string; tooltip?: string; channelId?: string; active?: boolean; children: ReactNode; onClick: () => void }) => (
    <button type="button" aria-label={label} aria-current={active ? "page" : undefined} aria-describedby={channelId && hint?.channelId === channelId ? hintId : undefined}
      onClick={() => { setHint(null); onClick(); }}
      onPointerEnter={event => showHint(event.currentTarget, tooltip, channelId)} onPointerLeave={() => setHint(null)}
      onFocus={event => showHint(event.currentTarget, tooltip, channelId)} onBlur={() => setHint(null)}
      className={`relative grid size-11 shrink-0 place-items-center rounded-xl border p-1.5 transition-colors sm:size-12 ${active ? 'border-[#78648e] bg-[#30243f] text-[#f4effa]' : 'border-transparent text-[#c5b5cf] hover:bg-[#261e35] hover:text-[#f4effa]'}`}>
      {children}
    </button>
  );
  return <nav onKeyDown={event => { if (event.key === "Escape") setHint(null); }} aria-label="Điều hướng kênh và tin nhắn" className="relative z-40 flex min-h-16 shrink-0 items-center justify-center border-t border-white/10 bg-[#120f19] px-2 pb-[env(safe-area-inset-bottom)]">
    <div className="flex min-w-0 max-w-full items-center justify-center gap-1 sm:gap-2">
      {dockButton({ label: 'Sảnh chờ', tooltip: 'Tổng quan', active: inLobby, onClick: onHome, children: <Home className="size-5" /> })}
      {dockButton({ label: 'Tin nhắn trực tiếp', active: inDm, onClick: onDm, children: <><MessageSquare className="size-5" />{unreadDms > 0 && <span className="absolute right-0.5 top-0.5 grid min-w-4 place-items-center rounded-full bg-[#a2d9d3] px-1 text-[10px] font-bold text-[#15121d]">{unreadDms > 99 ? '99+' : unreadDms}</span>}</> })}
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
              {voice && <span aria-hidden="true" data-channel-activity={voice.sharing ? 'screen' : 'voice'} className="absolute -top-1 -right-1 grid size-4 place-items-center rounded-full bg-[#137c47] text-white ring-2 ring-[#120f19]"><ActivityIcon size={10} /></span>}
            </span>,
          })}</div>;
        })}
      </div>
      <div className="shrink-0" onPointerEnter={event => showHint(event.currentTarget, 'Tham gia kênh')} onPointerLeave={() => setHint(null)} onFocus={event => showHint(event.currentTarget, 'Tham gia kênh')} onBlur={() => setHint(null)}><JoinChannelDialog /></div>
      <span aria-hidden="true" className="mx-0.5 h-6 w-px shrink-0 bg-white/10" />
      {dockButton({ label: `Cài đặt người dùng ${currentUser}`, tooltip: 'Cài đặt cá nhân', onClick: onSettings, children: <span className="relative block size-8 rounded-full bg-[#30243f]"><PreviewAvatar name={currentUser} initials={currentUser.slice(0, 2)} /></span> })}
    </div>
    {hint && <div id={hintId} role="tooltip" className={`pointer-events-none fixed z-50 w-max max-w-[220px] -translate-x-1/2 rounded-lg border border-[#78648e] bg-[#30243f] px-2.5 py-1.5 text-xs font-medium text-[#f4effa] shadow-lg [overflow-wrap:anywhere] ${hintVoice ? '' : 'text-center'}`} style={{ left: hint.left, bottom: hint.bottom }}>
      <div className="font-semibold">{hint.label}</div>
      {hintVoice && <div className="mt-1.5 flex items-start gap-2 border-t border-white/15 pt-1.5">
        <Volume2 aria-hidden="true" size={14} className="mt-1.5 shrink-0 text-[#a2d9d3]" />
        {hintVoice.sharing && <span className="sr-only">Đang chia sẻ màn hình.</span>}
        <ul aria-label="Đang trong phòng thoại" className="flex flex-wrap gap-1">
          {[...hintVoice.members].map(([id, name]) => <li key={id} aria-label={name} className="relative size-6 shrink-0 rounded-full bg-[#49395f] text-[9px] font-semibold ring-1 ring-white/20"><PreviewAvatar name={name} initials={initials(name)} userId={id} /></li>)}
        </ul>
      </div>}
    </div>}
  </nav>;
}
