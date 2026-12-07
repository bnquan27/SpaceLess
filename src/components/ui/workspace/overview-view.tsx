import { ArrowRight, Hash, Plus, Users, Volume2 } from 'lucide-react';
import { initials } from '@/lib/workspace-backend';
import { ChannelMark } from './channel-mark';

export interface ChannelEntryRoom {
  kind: 'chat' | 'voice';
  name: string;
  heading: string;
  detail?: string;
  onOpen: () => void;
}

interface OverviewViewProps {
  channelId: string;
  channelName: string;
  description?: string;
  memberCount: number;
  entryRoom?: ChannelEntryRoom;
  onCreateRoom?: () => void;
}

const primaryAction = 'flex min-h-11 min-w-0 items-center gap-3 rounded-xl bg-[#c8b2f1] px-4 py-2.5 text-left text-sm font-semibold text-[#271737] hover:bg-[#ded0fa]';

export function OverviewView({ channelId, channelName, description, memberCount, entryRoom, onCreateRoom }: OverviewViewProps) {
  const RoomIcon = entryRoom?.kind === 'voice' ? Volume2 : Hash;

  return <main id="workspace-main" tabIndex={-1} aria-labelledby="channel-profile-name" className="min-h-0 min-w-0 flex-1 overflow-y-auto px-3 py-5 sm:px-7 sm:py-7 xl:px-12">
    <div className="mx-auto w-full max-w-3xl">
      <header className="flex items-start gap-3">
        <ChannelMark id={channelId} initials={initials(channelName)} className="size-11 rounded-xl text-sm sm:size-12" />
        <div className="min-w-0">
          <h1 id="channel-profile-name" className="text-xl font-bold tracking-tight text-[#f4effa] wrap-anywhere sm:text-2xl">{channelName}</h1>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-[#c5b5cf]"><Users aria-hidden="true" size={14} />{memberCount} thành viên</p>
        </div>
      </header>

      <section aria-labelledby="channel-entry-heading" className="mt-6 border-t border-white/10 pt-5 sm:mt-8 sm:pt-6">
        <h2 id="channel-entry-heading" className="text-sm font-semibold text-[#f4effa]">{entryRoom?.heading ?? 'Chưa có phòng'}</h2>
        {entryRoom ? <button type="button" aria-label={`Mở phòng ${entryRoom.name}`} onClick={entryRoom.onOpen} className={`${primaryAction} mt-3 w-full max-w-sm`}>
          <RoomIcon aria-hidden="true" size={18} className="shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block wrap-anywhere">{entryRoom.name}</span>
            {entryRoom.detail && <span className="mt-0.5 block text-xs font-medium text-[#46375a]">{entryRoom.detail}</span>}
          </span>
          <ArrowRight aria-hidden="true" size={17} className="shrink-0" />
        </button> : onCreateRoom && <button type="button" aria-haspopup="dialog" onClick={onCreateRoom} className={`${primaryAction} mt-3`}>
          <Plus aria-hidden="true" size={16} />Tạo phòng chat
        </button>}
      </section>
      {description && <section aria-labelledby="channel-description-heading" className="mt-6">
        <h2 id="channel-description-heading" className="text-sm font-semibold text-[#f4effa]">Giới thiệu kênh</h2>
        <p className="mt-2 max-w-[65ch] text-sm leading-relaxed text-[#d8c7e6] wrap-anywhere">{description}</p>
      </section>}
    </div>
  </main>;
}
