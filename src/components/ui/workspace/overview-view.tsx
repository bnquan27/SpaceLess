import React from "react";
import { ArrowRight, Crown, Hash, Plus, Settings, Shield, UserPlus, Users, Volume2 } from "lucide-react";
import { ChannelMark } from "./channel-mark";
import { useBackend, initials } from "@/lib/workspace-backend";
import type { ChatChannelItem, ViewProps } from "./types";

interface OverviewViewProps extends ViewProps {
  serverName?: string;
  serverDescription?: string;
  memberCount: number;
  onSelectVoiceRoomId?: (id: string) => void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  onNavigate, isCreator = true, chatChannels = [], voiceRooms = [], onSelectChatChannel,
  onSelectVoiceRoom, onSelectChatRoom, onOpenInviteModal, onOpenSettingsModal, onOpenCreateModal,
  channelId, serverName, serverDescription, memberCount, onSelectVoiceRoomId,
}) => {
  const backend = useBackend();
  const channel = backend?.data.channels.find(item => item.channel_id === channelId);
  const name = channel?.channel_name || serverName || 'Nhóm Đồ Án - UI/UX';
  const description = channel?.description || serverDescription;
  const role = channel?.role ?? (isCreator ? 'CREATOR' : 'MEMBER');
  const roleLabel = role === 'CREATOR' ? 'Chủ kênh' : role === 'MODERATOR' ? 'Điều hành viên' : 'Thành viên';
  const openChat = (room: ChatChannelItem) => onSelectChatRoom ? onSelectChatRoom(room.id) : onSelectChatChannel ? onSelectChatChannel(room.name) : onNavigate('chat');
  const openVoice = (room: { id: string; name: string }) => onSelectVoiceRoomId ? onSelectVoiceRoomId(room.id) : onSelectVoiceRoom ? onSelectVoiceRoom(room.name) : onNavigate('voice');
  const rooms = [
    ...chatChannels.map(room => ({ ...room, kind: 'chat' as const })),
    ...voiceRooms.map(room => ({ ...room, kind: 'voice' as const })),
  ];
  return <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto px-3 py-3 sm:overflow-hidden sm:px-7 xl:px-12">
    <div className="mx-auto flex min-h-max w-full max-w-[1370px] flex-1 flex-col gap-3 sm:min-h-0">
      <div className="flex shrink-0 items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-[#f4effa]">Hồ sơ kênh</h2>
      </div>
      <section className="shrink-0 rounded-2xl border border-[#49395e] bg-[#231a32] p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <ChannelMark id={channelId || 'uiux'} initials={initials(name)} className="size-11 rounded-xl text-sm" />
          <div className="min-w-0">
            <h1 className="text-xl font-bold tracking-tight text-[#f4effa] [overflow-wrap:anywhere] sm:text-2xl">{name}</h1>
            {description && <p className="mt-1 max-w-[65ch] text-sm leading-relaxed text-[#d8c7e6] [overflow-wrap:anywhere]">{description}</p>}
            <p className="mt-1 flex items-center gap-1.5 text-xs text-[#c5b5cf]"><Users className="size-3.5" />{memberCount} thành viên<><span aria-hidden="true" className="mx-1 h-3 w-px bg-white/15" />{role === 'CREATOR' ? <Crown className="size-3 text-[#c8b2f1]" /> : <Shield className="size-3 text-[#a2d9d3]" />}{roleLabel}</></p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {isCreator && <>
            <button onClick={() => onOpenSettingsModal?.(0)} className="workspace-action flex items-center gap-2 rounded-lg bg-[#c8b2f1] px-3 py-2 text-xs font-semibold text-[#271737] hover:bg-[#ded0fa]"><Settings className="size-4" />Cài đặt kênh</button>
            <button onClick={() => onOpenSettingsModal?.(1)} className="workspace-action flex items-center gap-2 rounded-lg border border-white/15 bg-[#21192c] px-3 py-2 text-xs font-semibold text-[#e2d7eb] hover:bg-white/5"><Hash className="size-4 text-[#c8b2f1]" />Quản lý phòng</button>
            <button onClick={() => onOpenSettingsModal?.(2)} className="workspace-action flex items-center gap-2 rounded-lg border border-white/15 bg-[#21192c] px-3 py-2 text-xs font-semibold text-[#e2d7eb] hover:bg-white/5"><Shield className="size-4 text-[#a2d9d3]" />Thành viên &amp; phân quyền</button>
          </>}
          <button onClick={() => onOpenInviteModal?.()} className="workspace-action flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold text-[#e2d7eb] hover:bg-white/5"><UserPlus className="size-4 text-[#c8b2f1]" />Mời vào kênh</button>
        </div>
      </section>
      <section aria-labelledby="profile-rooms-title" className="flex min-h-40 flex-1 flex-col sm:min-h-0">
        <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2">
          <h2 id="profile-rooms-title" className="text-sm font-semibold">Phòng trong kênh <span className="ml-1 text-xs font-normal text-[#b7aabe]">{rooms.length}</span></h2>
          {isCreator && <div className="flex items-center gap-3 text-xs text-[#c8b2f1]"><button onClick={() => onOpenCreateModal?.('chat')} className="flex min-h-8 items-center gap-1 hover:underline"><Plus className="size-3" />Phòng chat</button><button onClick={() => onOpenCreateModal?.('voice')} className="flex min-h-8 items-center gap-1 hover:underline"><Plus className="size-3" />Phòng thoại</button></div>}
        </div>
        <ul tabIndex={0} aria-labelledby="profile-rooms-title" data-profile-room-list className="min-h-0 overflow-y-auto overscroll-contain rounded-xl border border-white/10 bg-[#1c172c]/60 [scrollbar-color:#78648e_transparent]">
          {!rooms.length && <li className="p-4 text-sm text-[#b7aabe]">Chưa có phòng trong kênh.{isCreator ? ' Tạo phòng để bắt đầu trò chuyện.' : ''}</li>}
          {rooms.map(room => <li key={room.id} className="border-b border-white/10 last:border-0"><button type="button" aria-label={`Mở phòng ${room.name}`} onClick={() => room.kind === 'chat' ? openChat(room) : openVoice(room)} className="group flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-[#30243f] focus-visible:-outline-offset-2">
            <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${room.kind === 'voice' ? 'bg-[#a2d9d3]/10 text-[#a2d9d3]' : 'bg-[#c8b2f1]/10 text-[#c8b2f1]'}`}>{room.kind === 'voice' ? <Volume2 className="size-4" /> : <Hash className="size-4" />}</span>
            <span className="min-w-0 flex-1"><span className="block text-sm font-semibold [overflow-wrap:anywhere]">{room.name}</span><span className="mt-0.5 block truncate text-xs text-[#b7aabe]">{room.sub}</span></span>
            {room.kind === 'chat' && room.badge && <span className="rounded-full bg-[#a2d9d3] px-2 py-0.5 text-xs font-bold text-[#15121d]">{room.badge}</span>}<ArrowRight className="size-3.5 shrink-0 text-[#b7aabe] group-hover:text-[#c8b2f1]" />
          </button></li>)}
        </ul>
      </section>
    </div>
  </main>;
};
