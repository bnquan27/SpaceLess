import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { errorText, type ApiClient } from '@/lib/api';

import { UserIdentity } from './user-interactions';
interface Reaction { user_id: string; full_name: string; username: string; reaction_type: string }
interface Page { items: Reaction[]; next_cursor: string | null }

export function MessageReactionsDialog({ api, room, message, onClose }: { api: ApiClient; room: string; message: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [rows, setRows] = useState<Reaction[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => { dialog.current?.showModal(); }, []);
  async function load(cursor: string | null) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setError('');
    try {
      const page = await api.request<Page>(`/rooms/${room}/messages/${message}/reactions?limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, 'GET', undefined, controller.signal);
      if (controller.signal.aborted) return;
      setRows(previous => cursor ? [...previous, ...page.items] : page.items);
      setNext(page.next_cursor);
    } catch (reason) { if (!controller.signal.aborted) setError(errorText(reason)); }
    finally { if (request.current === controller) { request.current = null; setBusy(false); } }
  }
  useEffect(() => {
    void load(null);
    return () => { request.current?.abort(); request.current = null; };
  }, [api, room, message]);
  return <dialog ref={dialog} aria-label="Biểu cảm tin nhắn" onClose={onClose} className="fixed inset-0 m-auto max-h-[80dvh] w-[calc(100%-2rem)] max-w-sm overflow-y-auto workspace-corner-dialog border border-white/15 bg-ui-panel p-4 text-ui-ink backdrop:bg-black/65">
    <div className="flex items-center justify-between gap-3"><h2 className="font-bold">Biểu cảm tin nhắn</h2><button autoFocus type="button" onClick={() => dialog.current?.close()} className="workspace-action px-2">Đóng</button></div>
    {rows.length > 0 && <ul className="my-2 space-y-2">{rows.map(row => <li key={row.user_id} className="flex items-center gap-3 rounded-lg bg-white/5 p-2 text-sm"><span>{row.reaction_type}</span><span className="min-w-0 wrap-anywhere"><UserIdentity userId={row.user_id} name={row.full_name}/> <small className="text-ui-secondary">@{row.username}</small></span></li>)}</ul>}
    {busy && <p role="status">Đang tải…</p>}
    {!busy && !error && !rows.length && <p>Chưa có biểu cảm.</p>}
    {error && <p role="alert" className="text-[#ffa8b5]">{error}</p>}
    {!busy && (next || error) && <button type="button" className="workspace-action rounded-md bg-white/10 px-3" onClick={() => void load(next)}>{error ? 'Thử lại' : 'Xem thêm'}</button>}
  </dialog>;
}
