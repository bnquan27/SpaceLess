import { useCallback, useEffect, useRef, useState } from 'react';
import { useBackend } from '@/lib/workspace-backend';
import { visibleMessageText } from '@/lib/message-format';
import { ApiError, errorText } from '@/lib/api';
import { UserIdentity, userTarget } from './user-interactions';

export type Notice = { id: string; type: 'DM' | 'TEXT'; room_id?: string; channel_id?: string; sender_id?: string; sender: string; target: string; text: string; time: string; unread: boolean };
type Inbox = { items: Notice[]; unread_count: number; through: string | null };
type Change = { action: 'read' | 'dismiss'; ids: string[] } | { action: 'read_all'; through: string };
type PendingInvitation = { kind: 'friend'; id: string; name: string; userId?:string } | { kind: 'channel'; id: string; name: string };

const samples: Notice[] = [
  { id: 'n1', type: 'DM', sender_id: 'f1', sender: 'Hoàng Đạt', target: 'Tin nhắn trực tiếp', text: 'Chào Minh! Mình vừa gửi tài liệu giao diện mới.', time: '1 phút trước', unread: true },
  { id: 'n2', type: 'TEXT', channel_id: 'uiux', sender: 'Minh Anh', target: 'chung', text: 'Mọi người kiểm tra bản thiết kế trước buổi họp nhé.', time: '5 phút trước', unread: true },
];

export function useNotifications(open: boolean) {
  const backend = useBackend();
  const api = backend?.api;
  const [snapshot, setSnapshot] = useState<Inbox>();
  const [demo, setDemo] = useState(samples);
  const [demoInvitations, setDemoInvitations] = useState<PendingInvitation[]>([
    { kind: 'friend', id: 'sample-friend', name: 'Ngọc Anh' },
    { kind: 'channel', id: 'sample-channel', name: 'Câu lạc bộ thiết kế' },
  ]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [resolving, setResolving] = useState<string[]>([]);
  const pending = useRef(new Set<string>());
  const invitations: PendingInvitation[] = backend ? [
    ...backend.data.friend_requests.filter(request => request.requester_id !== backend.data.profile.user_id).map(request => ({ kind: 'friend' as const, id: request.request_id, userId:request.user.user_id, name: request.user.full_name })),
    ...backend.data.invitations.filter(invite => invite.invitee_id === backend.data.profile.user_id).map(invite => ({ kind: 'channel' as const, id: invite.invitation_id, name: invite.channel_name })),
  ] : demoInvitations;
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
  async function resolve(invite: PendingInvitation, decision: 'ACCEPT' | 'DECLINE') {
    const key = `${invite.kind}:${invite.id}`;
    if (!backend) { setDemoInvitations(items => items.filter(item => item.kind !== invite.kind || item.id !== invite.id)); return; }
    if (pending.current.has(key)) return;
    pending.current.add(key); setResolving([...pending.current]); setError('');
    try {
      await backend.api.request(invite.kind === 'friend' ? `/friends/requests/${invite.id}` : `/invitations/${invite.id}`, 'PATCH', { decision });
      await backend.refresh();
    } catch (cause) {
      if (cause instanceof ApiError && [404, 409].includes(cause.status)) {
        await backend.refresh().catch(backend.report);
        setError('Lời mời đã thay đổi hoặc không còn chờ xử lý.');
      } else { setError(errorText(cause)); backend.report(cause); }
    } finally { pending.current.delete(key); setResolving([...pending.current]); }
  }
  return { items: api ? snapshot?.items ?? [] : demo, invitations, resolving, resolve, unread: (api ? snapshot?.unread_count ?? 0 : demo.filter(item => item.unread).length) + invitations.length, through: api ? snapshot?.through : 'sample', loading: Boolean(api && !snapshot && !error), error, busy, change, refresh };
}

export function WorkspaceNotifications({ state, onOpen }: { state: ReturnType<typeof useNotifications>; onOpen: (notice: Notice) => void }) {
  const [selection, setSelection] = useState<string[]>([]);
  const ids = state.items.map(item => item.id);
  const selected = selection.filter(id => ids.includes(id));
  const all = ids.length > 0 && selected.length === ids.length;
  const checkbox = useRef<HTMLInputElement>(null);
  useEffect(() => { if (checkbox.current) checkbox.current.indeterminate = !all && selected.length > 0; }, [all, selected.length]);
  const buttonStyle = 'rounded-md px-2 py-1.5 text-xs font-semibold hover:bg-white/10 disabled:opacity-50';
  return <section aria-label="Thông báo mới nhất" className="fixed right-3 sm:right-6 top-16 mt-2 [[data-workspace-preview]_&]:top-28 w-96 max-w-[calc(100%-1.5rem)] max-h-[calc(100dvh-8rem)] overflow-auto rounded-2xl bg-ui-chrome border border-white/15 shadow-xl p-3 z-50 space-y-2.5">
    <div className="flex flex-wrap items-center justify-between gap-1"><h2 className="text-sm font-bold">Thông báo mới nhất</h2>
      {state.items.some(item => item.unread) && state.through && <button type="button" className={buttonStyle} disabled={state.busy} onClick={() => void state.change({ action: 'read_all', through: state.through! })}>Đánh dấu tất cả đã đọc</button>}
    </div>
    {state.error && <p role="alert" className="text-xs text-[#ffa8b5]">{state.error} <button type="button" onClick={() => void state.refresh()} className="underline">Thử lại</button></p>}
    {state.loading && <p role="status" className="text-xs text-ui-muted">Đang tải thông báo…</p>}
    {state.invitations.length > 0 && <section aria-label="Lời mời đang chờ" className="border-b border-white/10 pb-3">
      <h3 className="mb-2 text-xs font-semibold text-ui-muted">Lời mời đang chờ ({state.invitations.length})</h3>
      <ul className="max-h-[min(16rem,35vh)] space-y-2 overflow-auto">{state.invitations.map(invite => {
        const resolving = state.resolving.includes(`${invite.kind}:${invite.id}`);
        return <li key={`${invite.kind}:${invite.id}`} className="rounded-lg bg-ui-panel p-3 text-sm">
          <p className="wrap-anywhere">{invite.kind === 'friend' ? <><UserIdentity userId={invite.userId} name={invite.name}/> đã gửi lời mời kết bạn.</> : <>Lời mời tham gia kênh <strong>{invite.name}</strong>.</>}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={resolving} onClick={() => void state.resolve(invite, 'ACCEPT')} className={`${buttonStyle} bg-ui-accent text-ui-accent-ink hover:bg-ui-accent-hover`}>{resolving ? 'Đang xử lý…' : 'Chấp nhận'}</button>
            <button type="button" disabled={resolving} onClick={() => void state.resolve(invite, 'DECLINE')} className={`${buttonStyle} text-ui-secondary`}>Từ chối</button>
          </div>
        </li>;
      })}</ul>
    </section>}
    {!state.items.length && !state.invitations.length && !state.loading && !state.error && <p className="py-4 text-sm text-ui-muted">Tin nhắn và lời mời mới nhất sẽ xuất hiện ở đây.</p>}
    {state.items.length > 0 && <>
      <div className="flex flex-wrap items-center justify-between gap-1 border-b border-white/10 pb-1 text-xs">
        <label className="flex items-center gap-2"><input ref={checkbox} type="checkbox" checked={all} onChange={() => setSelection(all ? [] : ids)}/> Chọn tất cả</label>
        <button type="button" className={`${buttonStyle} text-[#ffa8b5]`} disabled={!selected.length || state.busy} onClick={() => void state.change({ action: 'dismiss', ids: selected }).then(ok => { if (ok) setSelection(previous => previous.filter(id => !selected.includes(id))); })}>Xóa mục đã chọn{selected.length ? ` (${selected.length})` : ''}</button>
      </div>
      <ul className="max-h-[min(16rem,35vh)] space-y-1 overflow-auto">
        {state.items.map(item => <li key={item.id} className={`flex items-start gap-2 rounded-lg border px-2 ${item.unread ? 'border-ui-accent/40 bg-ui-panel' : 'border-white/5 bg-ui-canvas'}`}>
          <input type="checkbox" className="mt-3 shrink-0" aria-label={`Chọn thông báo của ${item.sender}: ${item.text.slice(0, 40)}`} checked={selected.includes(item.id)} onChange={event => { const checked = event.target.checked; setSelection(previous => checked ? [...previous, item.id] : previous.filter(id => id !== item.id)); }}/>
          <button type="button" className="min-w-0 flex-1 py-2 text-left" onClick={() => { if (item.unread) void state.change({ action: 'read', ids: [item.id] }); onOpen(item); }}>
            <span className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs"><strong {...userTarget(item.sender_id,item.sender)} className="text-ui-accent">{item.sender}</strong><span className="text-ui-muted">{item.room_id ? new Date(item.time).toLocaleString('vi-VN') : item.time}</span></span>
            <span className="block truncate text-xs text-ui-signal">{item.type === 'DM' ? 'Tin nhắn trực tiếp' : `#${item.target}`}</span>
            <span className="line-clamp-2 wrap-anywhere text-sm">{(item.type === 'DM' ? visibleMessageText(item.text) : item.text) || 'Tệp đính kèm'}</span>
          </button>
        </li>)}
      </ul>
    </>}
  </section>;
}
