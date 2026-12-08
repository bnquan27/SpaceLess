import { ArrowUpRight, Mic, MicOff, PhoneOff, Volume2 } from 'lucide-react';
import type { VoiceConnection } from '@/lib/use-backend-voice';

interface ActiveCallBarProps {
  roomName: string;
  phase: Exclude<VoiceConnection['kind'], 'idle'>;
  micMuted: boolean;
  onToggleMic: () => void;
  onReturn?: () => void;
  onLeave: () => void;
}

export function ActiveCallBar({ roomName, phase, micMuted, onToggleMic, onReturn, onLeave }: ActiveCallBarProps) {
  const micStatus = micMuted ? 'Mic đang tắt' : 'Mic đang bật';
  const status = phase === 'joining' ? 'Đang kết nối…' : phase === 'reconnecting' ? 'Đang kết nối lại…' : micStatus;
  const micAction = micMuted ? 'Bật mic' : 'Tắt mic';
  const leaveAction = phase === 'joining' ? 'Hủy kết nối' : 'Rời phòng thoại';
  const MicIcon = micMuted ? MicOff : Mic;

  return <section aria-label="Cuộc gọi đang diễn ra" className="flex h-12 shrink-0 items-center justify-between gap-2 border-t border-white/10 bg-ui-panel px-3 sm:gap-4 sm:px-5">
    <div className="flex min-w-0 items-center gap-2 sm:gap-3">
      <Volume2 size={17} aria-hidden="true" className="shrink-0 text-ui-signal" />
      {onReturn ? <button type="button" onClick={onReturn} aria-label={`Quay lại ${roomName}`} title={`Quay lại ${roomName}`} className="flex min-h-8 min-w-0 items-center gap-1 rounded px-1 text-left text-sm font-semibold hover:bg-white/10">
        <span className="truncate">{roomName}</span><ArrowUpRight size={14} aria-hidden="true" className="shrink-0 text-ui-accent" />
      </button> : <span className="truncate text-sm font-semibold" title={roomName}>{roomName}</span>}
      <span role="status" className="shrink-0 text-xs text-ui-secondary">{status}</span>
    </div>
    <div className="flex shrink-0 items-center gap-2">
      <button type="button" onClick={onToggleMic} disabled={phase !== 'connected'} aria-label={micAction} title={micAction} className="flex min-h-8 min-w-9 items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/5 px-2 text-xs font-semibold hover:bg-white/10 disabled:opacity-50 sm:px-3">
        <MicIcon size={15} aria-hidden="true" /><span className="hidden sm:inline">{micAction}</span>
      </button>
      <button type="button" onClick={onLeave} aria-label={leaveAction} title={leaveAction} className="flex min-h-8 min-w-9 items-center justify-center gap-2 rounded-lg border border-[#ff9ba9]/30 bg-[#542333]/40 px-2 text-xs font-semibold text-[#ffc1c9] hover:bg-[#542333] sm:px-3">
        <PhoneOff size={15} aria-hidden="true" /><span className="hidden sm:inline">{leaveAction}</span>
      </button>
    </div>
  </section>;
}
