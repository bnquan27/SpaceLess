import { useId, useState, type ReactNode } from 'react';
import { ChevronDown, Hash, LayoutGrid, Plus, Volume2 } from 'lucide-react';
import { initials } from '@/lib/workspace-backend';
import { ChannelMark } from './channel-mark';
import { PreviewAvatar } from './preview-images';
import type { ChatChannelItem, VoiceRoomItem, VoiceRoomMember, WorkspaceTab } from './types';

interface ChannelSidebarProps {
  channelId: string;
  channelName: string;
  activeTab: WorkspaceTab;
  chatRooms: ChatChannelItem[];
  voiceRooms: VoiceRoomItem[];
  selectedChatRoomId?: string;
  selectedVoiceRoomId?: string;
  activeVoiceRoomId?: string;
  connectingVoiceRoomId?: string;
  voiceMembersByRoom: ReadonlyMap<string, ReadonlyMap<string, VoiceRoomMember>>;
  onOverview: () => void;
  onChatRoom: (id: string) => void;
  onVoiceRoom: (id: string) => void;
  onCreateRoom?: (type: 'chat' | 'voice') => void;
}

interface RoomGroupProps {
  label: string;
  createLabel: string;
  onCreate?: () => void;
  children: ReactNode;
}

function RoomGroup({ label, createLabel, onCreate, children }: RoomGroupProps) {
  const listId = useId();
  const [expanded, setExpanded] = useState(true);

  return (
    <section className="mt-5">
      <div className="mb-1 flex items-center justify-between gap-0.5 sm:px-1">
        <h2 className="min-w-0 flex-1">
          <button
            type="button"
            aria-controls={listId}
            aria-expanded={expanded}
            onClick={() => setExpanded(value => !value)}
            className="flex min-h-7 w-full items-center gap-0.5 rounded-md text-left text-[10px] font-semibold leading-tight text-[#c7b9d2] hover:text-[#f4effa] sm:gap-1.5 sm:px-1 sm:text-xs"
          >
            <span>{label}</span>
            <ChevronDown aria-hidden="true" className={expanded ? 'size-3 shrink-0' : 'size-3 shrink-0 -rotate-90'} />
          </button>
        </h2>
        {onCreate && (
          <button
            type="button"
            aria-label={createLabel}
            aria-haspopup="dialog"
            title={createLabel}
            onClick={() => {
              setExpanded(true);
              onCreate();
            }}
            className="grid size-6 shrink-0 place-items-center rounded-md text-[#c8b2f1] hover:bg-white/10 hover:text-[#f4effa] sm:size-7"
          >
            <Plus aria-hidden="true" className="size-4" />
          </button>
        )}
      </div>
      <div id={listId} hidden={!expanded} className="space-y-1">
        {children}
      </div>
    </section>
  );
}

const voiceNameOrder = new Intl.Collator('vi');

function roomClass(active: boolean) {
  return 'flex min-h-11 w-full min-w-0 flex-col items-center gap-1 rounded-lg border px-1.5 py-2 text-center sm:flex-row sm:gap-2 sm:px-3 sm:text-left ' + (
    active ? 'border-[#c8b2f1]/30 bg-[#c8b2f1]/15 text-[#eee4ff]' : 'border-transparent text-[#c7b9d2] hover:bg-white/5 hover:text-[#f4effa]'
  );
}

export function ChannelSidebar({
  channelId, channelName, activeTab, chatRooms, voiceRooms, selectedChatRoomId, selectedVoiceRoomId,
  activeVoiceRoomId, connectingVoiceRoomId, voiceMembersByRoom, onOverview, onChatRoom, onVoiceRoom, onCreateRoom,
}: ChannelSidebarProps) {
  const callHintId = useId();
  const groups = [
    { type: 'chat', label: 'Phòng chat', createLabel: 'Tạo phòng chat', roomLabel: 'Vào phòng chat', rooms: chatRooms, selectedId: selectedChatRoomId, onSelect: onChatRoom, icon: Hash, color: 'text-[#c8b2f1]' },
    { type: 'voice', label: 'Phòng thoại', createLabel: 'Tạo phòng thoại', roomLabel: 'Vào phòng thoại', rooms: voiceRooms, selectedId: selectedVoiceRoomId, onSelect: onVoiceRoom, icon: Volume2, color: 'text-[#a2d9d3]' },
  ] as const;

  return (
    <nav aria-label="Điều hướng trong kênh" className="flex w-[5.5rem] shrink-0 flex-col overflow-y-auto border-r border-white/10 bg-[#120f19] px-2 py-3 sm:w-44 sm:px-3 sm:py-5 lg:w-56">
      <div className="mb-4 flex min-w-0 flex-col items-center gap-2 px-1 sm:flex-row sm:gap-3">
        <ChannelMark id={channelId} initials={initials(channelName)} className="size-9 rounded-xl text-xs" />
        <span title={channelName} className="line-clamp-2 w-full text-center text-[10px] font-semibold leading-relaxed text-[#f4effa] [overflow-wrap:anywhere] sm:text-left sm:text-sm">{channelName}</span>
      </div>

      <button type="button" title="Hồ sơ kênh" aria-current={activeTab === 'overview' ? 'page' : undefined} onClick={onOverview} className={roomClass(activeTab === 'overview')}>
        <LayoutGrid aria-hidden="true" className="size-4 shrink-0 text-[#c8b2f1]" />
        <span className="text-[10px] font-semibold sm:text-xs">Hồ sơ kênh</span>
      </button>

      {groups.map(group => (
        <RoomGroup key={group.type} label={group.label} createLabel={group.createLabel} onCreate={onCreateRoom && (() => onCreateRoom(group.type))}>
          {group.rooms.length === 0 && <p className="px-1 text-center text-[10px] text-[#9f8eae] sm:px-3 sm:text-left">Chưa có phòng</p>}
          {group.rooms.map(room => {
            const active = activeTab === group.type && room.id === group.selectedId;
            const voice = group.type === 'voice';
            const inCall = voice && room.id === activeVoiceRoomId;
            const connecting = inCall && room.id === connectingVoiceRoomId;
            const members = voice ? Array.from(voiceMembersByRoom.get(room.id)?.values() ?? []) : [];
            members.sort((first, second) => voiceNameOrder.compare(first.name.trim(), second.name.trim()));

            return (
              <div key={room.id}>
                <button
                  type="button"
                  aria-label={group.roomLabel + ' ' + room.name}
                  aria-describedby={inCall ? callHintId : undefined}
                  title={room.name}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => group.onSelect(room.id)}
                  className={roomClass(active || inCall)}
                >
                  <group.icon aria-hidden="true" className={'size-4 shrink-0 ' + group.color} />
                  <span className="line-clamp-2 min-w-0 w-full text-[10px] leading-relaxed wrap-anywhere sm:text-xs">{room.name}</span>
                  {'badge' in room && room.badge && <span className="hidden shrink-0 rounded-full bg-[#c8b2f1]/20 px-1.5 text-[10px] text-[#ded0fa] sm:block">{room.badge}</span>}
                  {inCall && <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${connecting ? 'animate-pulse bg-[#c8b2f1]' : 'bg-[#a2d9d3]'}`} />}
                </button>
                {inCall && <p id={callHintId} className={`mt-1 px-1 text-center text-[9px] font-medium sm:pl-8 sm:text-left sm:text-[10px] ${connecting ? 'text-[#c8b2f1]' : 'text-[#a2d9d3]'}`}>{connecting ? 'Đang kết nối…' : 'Đang đàm thoại'}</p>}
                {members.length > 0 && (
                  <ul aria-label={'Người trong phòng ' + room.name} className="space-y-1 pb-1 pt-1 sm:ml-3 sm:border-l sm:border-white/10 sm:pl-2">
                    {members.map(member => (
                      <li key={member.id} title={member.name} className="flex min-w-0 flex-col items-center gap-0.5 px-1 py-0.5 sm:flex-row sm:gap-2">
                        <span className="relative grid size-5 shrink-0 place-items-center rounded-full bg-[#30243f] text-[9px] font-semibold text-[#c8b2f1] sm:size-6">
                          <PreviewAvatar name={member.name} userId={member.id} initials={initials(member.name)} />
                        </span>
                        <span className="max-w-full min-w-0 truncate text-[10px] text-[#dfd2e8] sm:text-xs">{member.name}{member.isSelf && ' (Bạn)'}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </RoomGroup>
      ))}
    </nav>
  );
}
