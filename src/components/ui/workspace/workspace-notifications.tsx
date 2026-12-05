import { useCallback, useEffect, useRef, useState } from 'react';
import { useBackend } from '@/lib/workspace-backend';
import { visibleMessageText } from '@/lib/message-format';

export type Notice = { id: string; type: 'DM' | 'TEXT'; room_id?: string; channel_id?: string; sender_id?: string; sender: string; target: string; text: string; time: string; unread: boolean };
type Inbox = { items: Notice[]; unread_count: number; through: string | null };
type Change = { action: 'read' | 'dismiss'; ids: string[] } | { action: 'read_all'; through: string };

const samples: Notice[] = [
  { id: 'n1', type: 'DM', sender_id: 'f1', sender: 'Hoàng Đạt', target: 'Tin nhắn trực tiếp', text: 'Chào Minh! Mình vừa gửi tài liệu giao diện mới.', time: '1 phút trước', unread: true },
  { id: 'n2', type: 'TEXT', channel_id: 'uiux', sender: 'Minh Anh', target: 'chung', text: 'Mọi người kiểm tra bản thiết kế trước buổi họp nhé.', time: '5 phút trước', unread: true },
];

export function useNotifications(open: boolean) {
  const backend = useBackend();
  const api = backend?.api;
  const [snapshot, setSnapshot] = useState<Inbox>();
  const [demo, setDemo] = useState(samples);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const version = useRef(0);
  const refresh = useCallback(async () => {
    if (!api) return;
    const request = ++version.current;
    try {
      const data = await api.request<Inbox>('/notifications');
      if (request === version.current) { setSnapshot(data); setError(''); }
    } catch { if (request === version.current) setError('Không tải được thông báo.'); }
  }, [api]);
  useEffect(() => {
    if (backend?.connected) void refresh();
    return () => { version.current++; };
  }, [backend?.connected, backend?.epoch, refresh, open]);
  useEffect(() => backend?.subscribe(event => {
    if (['NOTIFICATIONS_CHANGED', 'MESSAGE_UPDATE', 'MESSAGE_DELETE', 'ROOM_UPDATE', 'ROOM_DELETE', 'MEMBER_REMOVE'].includes(event.type)) void refresh();
  }), [backend?.subscribe, refresh]);
  async function change(action: Change) {
    if (busy) return false;
    if (!api) {
      setDemo(items => action.action === 'dismiss' ? items.filter(item => !action.ids.includes(item.id)) : items.map(item => action.action === 'read_all' || action.ids.includes(item.id) ? { ...item, unread: false } : item));
      return true;
    }
    setBusy(true); setError('');
    try { await api.request('/notifications', 'PATCH', action); await refresh(); return true; }
    catch { setError('Không cập nhật được thông báo. Vui lòng thử lại.'); return false; }
    finally { setBusy(false); }
  }
  return { items: api ? snapshot?.items ?? [] : demo, unread: api ? snapshot?.unread_count ?? 0 : demo.filter(item => item.unread).length, through: api ? snapshot?.through : 'sample', loading: Boolean(api && !snapshot && !error), error, busy, change, refresh };
}

export function WorkspaceNotifications({ state, onOpen }: { state: ReturnType<typeof useNotifications>; onOpen: (notice: Notice) => void }) {
  const [selection, setSelection] = useState<string[]>([]);
  const ids = state.items.map(item => item.id);
  const selected = selection.filter(id => ids.includes(id));
  const all = ids.length > 0 && selected.length === ids.length;
  const checkbox = useRef<HTMLInputElement>(null);
  useEffect(() => { if (checkbox.current) checkbox.current.indeterminate = !all && selected.length > 0; }, [all, selected.length]);
  const buttonStyle = 'rounded-md px-2 py-1.5 text-xs font-semibold hover:bg-white/10 disabled:opacity-50';
  return <section aria-label="Thông báo mới nhất" className="fixed right-3 sm:right-6 top-16 mt-2 [[data-workspace-preview]_&]:top-28 w-96 max-w-[calc(100%-1.5rem)] rounded-2xl bg-[#110e18] border border-white/15 shadow-xl p-3 z-50 space-y-2.5">
    <div className="flex flex-wrap items-center justify-between gap-1"><h2 className="text-sm font-bold">Thông báo mới nhất</h2>
      {state.unread > 0 && state.through && <button type="button" className={buttonStyle} disabled={state.busy} onClick={() => void state.change({ action: 'read_all', through: state.through! })}>Đánh dấu tất cả đã đọc</button>}
    </div>
    {state.error && <p role="alert" className="text-xs text-[#ffa8b5]">{state.error} <button type="button" onClick={() => void state.refresh()} className="underline">Thử lại</button></p>}
    {state.loading && <p role="status" className="text-xs text-[#b7aabe]">Đang tải thông báo…</p>}
    {!state.items.length && !state.loading && !state.error && <p className="py-4 text-sm text-[#b7aabe]">Tin nhắn mới nhất sẽ xuất hiện ở đây.</p>}
    {state.items.length > 0 && <>
      <div className="flex flex-wrap items-center justify-between gap-1 border-b border-white/10 pb-1 text-xs">
        <label className="flex items-center gap-2"><input ref={checkbox} type="checkbox" checked={all} onChange={() => setSelection(all ? [] : ids)}/> Chọn tất cả</label>
        <button type="button" className={`${buttonStyle} text-[#ffa8b5]`} disabled={!selected.length || state.busy} onClick={() => void state.change({ action: 'dismiss', ids: selected }).then(ok => { if (ok) setSelection(previous => previous.filter(id => !selected.includes(id))); })}>Xóa mục đã chọn{selected.length ? ` (${selected.length})` : ''}</button>
      </div>
      <ul className="max-h-[min(16rem,35vh)] space-y-1 overflow-auto">
        {state.items.map(item => <li key={item.id} className={`flex items-start gap-2 rounded-lg border px-2 ${item.unread ? 'border-[#c8b2f1]/40 bg-[#1c172c]' : 'border-white/5 bg-[#15121d]'}`}>
          <input type="checkbox" className="mt-3 shrink-0" aria-label={`Chọn thông báo của ${item.sender}: ${item.text.slice(0, 40)}`} checked={selected.includes(item.id)} onChange={event => { const checked = event.target.checked; setSelection(previous => checked ? [...previous, item.id] : previous.filter(id => id !== item.id)); }}/>
          <button type="button" className="min-w-0 flex-1 py-2 text-left" onClick={() => { if (item.unread) void state.change({ action: 'read', ids: [item.id] }); onOpen(item); }}>
            <span className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs"><strong className="text-[#c8b2f1]">{item.sender}</strong><span className="text-[#b7aabe]">{item.room_id ? new Date(item.time).toLocaleString('vi-VN') : item.time}</span></span>
            <span className="block truncate text-xs text-[#a2d9d3]">{item.type === 'DM' ? 'Tin nhắn trực tiếp' : `#${item.target}`}</span>
            <span className="line-clamp-2 wrap-anywhere text-sm">{(item.type === 'DM' ? visibleMessageText(item.text) : item.text) || 'Tệp đính kèm'}</span>
          </button>
        </li>)}
      </ul>
    </>}
  </section>;
}