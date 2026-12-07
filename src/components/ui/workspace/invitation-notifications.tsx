import { useEffect, useRef, useState } from 'react';
import { Bell, Users, UserPlus, X } from 'lucide-react';
import { useBackend } from '@/lib/workspace-backend';
import { errorText } from '@/lib/api';

export function InvitationNotifications() {
  const backend = useBackend()!;
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<string[]>([]);
  const [error, setError] = useState('');
  const locks = useRef(new Set<string>());
  const root = useRef<HTMLDivElement>(null);
  const bell = useRef<HTMLButtonElement>(null);
  const items = [
    ...backend.data.friend_requests.filter(item => item.requester_id !== backend.data.profile.user_id).map(item => ({key:`friend:${item.request_id}`,path:`/friends/requests/${item.request_id}`,name:item.user.full_name,kind:'friend' as const})),
    ...backend.data.invitations.filter(item => item.invitee_id === backend.data.profile.user_id).map(item => ({key:`channel:${item.invitation_id}`,path:`/invitations/${item.invitation_id}`,name:item.channel_name,kind:'channel' as const})),
  ];
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') {setOpen(false);bell.current?.focus();} };
    document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);
    return () => {document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);};
  },[open]);
  async function decide(item: typeof items[number], decision: 'ACCEPT' | 'DECLINE') {
    if (locks.current.has(item.key)) return;
    locks.current.add(item.key);setPending([...locks.current]);setError('');
    try { await backend.api.request(item.path,'PATCH',{decision}); await backend.refresh(); }
    catch (reason) {setError(errorText(reason));await backend.refresh();}
    finally {locks.current.delete(item.key);setPending([...locks.current]);}
  }
  return <div ref={root} className="relative">
    <button ref={bell} type="button" title="Thông báo" aria-label={`Thông báo${items.length ? ` (${items.length} lời mời chờ xử lý)` : ''}`} aria-expanded={open} aria-controls="invitation-notifications" onClick={() => setOpen(!open)} className="workspace-icon-button relative rounded-xl p-2 text-[#b7aabe] transition hover:bg-white/5 hover:text-[#f4effa]">
      <Bell size={16}/>{items.length > 0 && <span aria-hidden="true" className="absolute right-0 top-0 grid min-w-4 place-items-center rounded-full bg-[#c8b2f1] px-1 text-xs font-bold text-[#271737]">{items.length > 99 ? '99+' : items.length}</span>}
    </button>
    <span className="sr-only" role="status">{items.length ? `Bạn có ${items.length} lời mời chờ xử lý.` : 'Không có lời mời đang chờ.'}</span>
    {open && <section id="invitation-notifications" aria-label="Thông báo lời mời" className="fixed right-3 top-16 z-50 flex max-h-[calc(100dvh-88px)] w-96 max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#1c172c] text-[#f4effa] shadow-[0_16px_48px_#0009] sm:right-6">
      <header className="flex items-center justify-between gap-3 border-b border-white/10 p-4"><div><h2 className="font-bold">Thông báo</h2><p className="mt-1 text-xs text-[#c7bbd2]">{items.length ? `${items.length} lời mời chờ bạn phản hồi` : 'Bạn đã xử lý hết lời mời'}</p></div><button type="button" aria-label="Đóng thông báo" onClick={() => {setOpen(false);bell.current?.focus();}} className="workspace-icon-button rounded-lg hover:bg-white/10"><X size={18}/></button></header>
      {error && <p role="alert" className="p-4 text-sm text-[#ffb7c2]">{error}</p>}
      <ul className="min-h-0 overflow-y-auto divide-y divide-white/10">
        {!items.length && <li className="p-6 text-sm text-[#c7bbd2]">Chưa có lời mời kết bạn hoặc lời mời vào kênh.</li>}
        {items.map(item => <li key={item.key} className="flex gap-3 p-4">
          <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#c8b2f1]/15 text-[#c8b2f1]">{item.kind === 'friend' ? <UserPlus size={18}/> : <Users size={18}/>}</span>
          <div className="min-w-0 flex-1"><p className="text-xs text-[#c7bbd2]">{item.kind === 'friend' ? 'Lời mời kết bạn' : 'Lời mời vào kênh'}</p><p className="mt-1 wrap-anywhere text-sm"><strong>{item.name}</strong>{item.kind === 'friend' ? ' muốn kết bạn với bạn.' : ' mời bạn tham gia.'}</p>
            <div className="mt-3 flex flex-wrap gap-2">{(['ACCEPT','DECLINE'] as const).map(decision => <button key={decision} type="button" aria-label={`${decision === 'ACCEPT' ? 'Chấp nhận' : 'Từ chối'} ${item.kind === 'friend' ? 'kết bạn với' : 'vào kênh'} ${item.name}`} disabled={pending.includes(item.key)} onClick={() => void decide(item,decision)} className={`rounded-lg px-3 py-2 text-xs font-semibold disabled:opacity-50 ${decision === 'ACCEPT' ? 'bg-[#c8b2f1] text-[#271737] hover:bg-[#d8c7f7]' : 'bg-white/10 text-[#f4effa] hover:bg-white/15'}`}>{pending.includes(item.key) ? 'Đang xử lý…' : decision === 'ACCEPT' ? 'Chấp nhận' : 'Từ chối'}</button>)}</div>
          </div>
        </li>)}
      </ul>
    </section>}
  </div>;
}
