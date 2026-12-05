import { ArrowDown, LoaderCircle } from 'lucide-react';

export function JumpToLatest({ hasNew, onJump }: { hasNew: boolean; onJump: () => void }) {
  return <div className="pointer-events-none relative z-10 h-0">
    <span role="status" className="sr-only">{hasNew ? 'Có tin mới trong cuộc trò chuyện' : ''}</span>
    <button type="button" onClick={onJump} aria-label={hasNew ? 'Về tin nhắn mới nhất — Có tin mới' : 'Về tin nhắn mới nhất'} title="Về tin nhắn mới nhất"
      className="workspace-action pointer-events-auto absolute right-4 bottom-3 inline-flex min-h-9 min-w-9 items-center justify-center gap-1.5 rounded-full border border-[#c8b2f1]/60 bg-[#372953] px-2.5 text-xs font-semibold text-[#f4effa] shadow-md hover:bg-[#483768]">
      <ArrowDown aria-hidden="true" className="size-4" />{hasNew && <span>Có tin mới</span>}
    </button>
  </div>;
}

export function OlderChatMessages({ loading, error, onLoad }: { loading: boolean; error: string; onLoad: () => void }) {
  return <div data-chat-older>
    <button type="button" disabled={loading} onClick={onLoad} className="workspace-action inline-flex items-center gap-2 rounded-xl border border-white/15 px-4 py-2 text-sm">
      {loading && <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />}
      {loading ? 'Đang tải tin cũ…' : error ? 'Thử lại' : 'Xem tin nhắn trước'}
    </button>
    <span role="status" className={error ? 'mt-1 block text-xs text-[#dfcbfc]' : 'sr-only'}>
      {loading ? 'Đang tải tin cũ…' : error ? 'Không tải được tin cũ.' : ''}
    </span>
  </div>;
}