import { channelTone } from '@/lib/channel-appearance';
import { PreviewServerPhoto } from './preview-images';

export function ChannelMark({ id, initials, className }: { id: string; initials: string; className: string }) {
  return <span aria-hidden="true" className={`relative grid shrink-0 place-items-center border border-white/10 font-bold ${className}`} style={channelTone(id)}>
    {initials || '#'}
    <PreviewServerPhoto id={id} />
  </span>;
}