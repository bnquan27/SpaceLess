import { useId, useRef, useState } from 'react';
import { ArrowRight, Hash, LayoutGrid, Search, Volume2, X } from 'lucide-react';
import { ChannelModal } from './channel-modal';

const placeIcons = { channel: LayoutGrid, chat: Hash, voice: Volume2 };

export interface WorkspacePlace {
  key: string;
  kind: keyof typeof placeIcons;
  name: string;
  detail: string;
  open: () => void;
}

const shortcuts = [
  ['Ctrl + K', 'Tìm kênh hoặc phòng'],
  ['F1', 'Mở trợ giúp'],
  ['Tab / Shift + Tab', 'Di chuyển giữa các nút và trường nhập'],
  ['Esc', 'Đóng hộp thoại đang mở'],
  ['Enter', 'Gửi tin nhắn khi đang soạn'],
];

function searchText(value: string) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('vi').replaceAll('đ', 'd');
}

export function WorkspaceToolsDialog({ mode, places, onClose, onOpenPlace }: {
  mode: 'find' | 'help';
  places: WorkspacePlace[];
  onClose: () => void;
  onOpenPlace: (place: WorkspacePlace) => void;
}) {
  const id = useId();
  const results = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState('');
  const terms = searchText(query).trim().split(/\s+/).filter(Boolean);
  const matched = places.filter(place => {
    const text = searchText(`${place.name} ${place.detail}`);
    return terms.every(term => text.includes(term));
  });
  const title = mode === 'find' ? 'Tìm kênh hoặc phòng' : 'Trợ giúp';

  return <ChannelModal labelledBy={id} dismissOnBackdrop onDismiss={onClose}
    className="max-w-lg overflow-y-auto rounded-2xl border border-white/15 bg-ui-panel p-0 text-ui-ink shadow-xl">
    <header className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-3">
      <h2 id={id} className="text-base font-semibold">{title}</h2>
      <button type="button" onClick={onClose} aria-label="Đóng" data-dialog-initial-focus={mode === 'help' ? '' : undefined}
        className="workspace-icon-button rounded-lg text-ui-secondary hover:bg-white/10"><X size={18} aria-hidden="true" /></button>
    </header>
    {mode === 'find' ? <div className="p-4">
      <form onSubmit={event => { event.preventDefault(); if (matched[0]) onOpenPlace(matched[0]); }}>
        <label className="flex items-center gap-2 rounded-lg border border-white/15 bg-ui-canvas px-3">
          <Search size={17} aria-hidden="true" className="shrink-0 text-ui-accent" />
          <span className="sr-only">Tên kênh hoặc phòng</span>
          <input type="search" data-dialog-initial-focus autoComplete="off" value={query} onChange={event => setQuery(event.target.value)}
            onKeyDown={event => { if (event.key === 'ArrowDown' && matched.length) { event.preventDefault(); results.current?.querySelector('button')?.focus(); } }}
            placeholder="Nhập tên kênh hoặc phòng…" className="my-1 min-h-9 min-w-0 flex-1 rounded bg-transparent px-1 text-sm" />
        </label>
      </form>
      {!matched.length && <p role="status" className="px-2 py-4 text-sm text-ui-secondary">Không tìm thấy kênh hoặc phòng. Thử nhập tên ngắn hơn.</p>}
      <ul ref={results} aria-label="Kết quả tìm kiếm" className="mt-2 max-h-[min(50vh,22rem)] overflow-y-auto overscroll-contain">
        {matched.slice(0, terms.length ? 40 : 8).map(place => {
          const Icon = placeIcons[place.kind];
          return <li key={place.key}>
            <button type="button" onClick={() => onOpenPlace(place)} className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-white/10 focus-visible:-outline-offset-2">
              <Icon size={17} aria-hidden="true" className="shrink-0 text-ui-accent" />
              <span className="min-w-0 flex-1"><strong className="block truncate text-sm">{place.name}</strong><span className="block truncate text-xs text-ui-secondary">{place.detail}</span></span>
              <ArrowRight size={15} aria-hidden="true" className="shrink-0 text-ui-accent" />
            </button>
          </li>;
        })}
      </ul>
      {!terms.length && matched.length > 8 && <p className="px-3 pt-2 text-xs text-ui-secondary">Nhập tên để tìm trong tất cả kênh và phòng.</p>}
      {!!terms.length && matched.length > 40 && <p role="status" className="px-3 pt-2 text-xs text-ui-secondary">Có {matched.length} kết quả. Nhập thêm để thu hẹp tìm kiếm.</p>}
    </div> : <div className="space-y-5 p-5 text-sm">
      <section aria-label="Bắt đầu sử dụng" className="space-y-2 text-ui-secondary">
        <p><strong className="text-ui-ink">Vào phòng.</strong> Chọn kênh ở thanh dưới, rồi chọn phòng chat hoặc phòng thoại ở thanh bên trái.</p>
        <p><strong className="text-ui-ink">Đang gọi và muốn nhắn tin?</strong> Thanh cuộc gọi phía dưới vẫn cho phép bật, tắt mic hoặc rời phòng.</p>
        <p><strong className="text-ui-ink">Tin nhắn gửi lỗi.</strong> Chọn Thử gửi lại trên tin nhắn khi kết nối ổn định.</p>
      </section>
      <section aria-labelledby={`${id}-shortcuts`}>
        <h3 id={`${id}-shortcuts`} className="mb-2 text-sm font-semibold">Phím tắt</h3>
        <dl className="divide-y divide-white/10">{shortcuts.map(([key, action]) => <div key={key} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2">
          <dt>{action}</dt><dd><kbd className="rounded border border-white/15 px-1.5 py-0.5 font-sans text-xs text-[#d9c7f6]">{key}</kbd></dd>
        </div>)}</dl>
      </section>
    </div>}
  </ChannelModal>;
}
