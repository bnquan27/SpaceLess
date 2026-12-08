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

const primaryAction = 'flex min-h-11 min-w-0 items-center gap-3 rounded-xl bg-ui-accent px-4 py-2.5 text-left text-sm font-semibold text-ui-accent-ink hover:bg-ui-accent-hover';

export function OverviewView({ channelId, channelName, description, memberCount, entryRoom, onCreateRoom }: OverviewViewProps) {
  const RoomIcon = entryRoom?.kind === 'voice' ? Volume2 : Hash;

  return <main id="workspace-main" tabIndex={-1} aria-labelledby="channel-profile-name" className="min-h-0 min-w-0 flex-1 overflow-y-auto px-3 py-5 sm:px-7 sm:py-7 xl:px-12">
    <div className="mx-auto w-full max-w-3xl">
      <header className="channel-profile-header">
        <ChannelMark id={channelId} initials={initials(channelName)} className="size-14 rounded-xl text-lg sm:size-18" />
        <div className="min-w-0">
          <h1 id="channel-profile-name" className="wrap-anywhere">{channelName}</h1>
          <p className="mt-2 flex items-center gap-1.5 text-sm text-ui-secondary"><Users aria-hidden="true" size={16} />{memberCount} thành viên</p>
        </div>
      </header>

      <section aria-labelledby="channel-entry-heading" className="mt-5 rounded-xl border border-white/10 bg-ui-panel p-4 sm:p-6">
        <h2 id="channel-entry-heading" className="text-base font-semibold text-ui-ink">{entryRoom?.heading ?? 'Chưa có phòng'}</h2>
        {entryRoom ? <button type="button" aria-label={`Mở phòng ${entryRoom.name}`} onClick={entryRoom.onOpen} className={`${primaryAction} mt-3 w-full max-w-sm`}>
          <RoomIcon aria-hidden="true" size={18} className="shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block wrap-anywhere">{entryRoom.name}</span>
            {entryRoom.detail && <span className="mt-0.5 block text-xs font-medium text-ui-accent-ink">{entryRoom.detail}</span>}
          </span>
          <ArrowRight aria-hidden="true" size={17} className="shrink-0" />
        </button> : onCreateRoom && <button type="button" aria-haspopup="dialog" onClick={onCreateRoom} className={`${primaryAction} mt-3`}>
          <Plus aria-hidden="true" size={16} />Tạo phòng chat
        </button>}
      </section>
      {description && <section aria-labelledby="channel-description-heading" className="mt-6">
        <h2 id="channel-description-heading" className="text-sm font-semibold text-ui-ink">Giới thiệu kênh</h2>
        <p className="mt-2 max-w-[65ch] text-sm leading-relaxed text-ui-secondary wrap-anywhere">{description}</p>
      </section>}
    </div>
  </main>;
}
