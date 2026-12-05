import { useRef, useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { ApiError, errorText } from '@/lib/api';
import { useBackend } from '@/lib/workspace-backend';

function inviteCode(input: string) {
  const text = input.trim();
  if (/^[\w-]+$/.test(text)) return text;
  try {
    const url = new URL(text);
    if (!['https:', 'http:'].includes(url.protocol)) return '';
    const code = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() ?? '');
    return /^[\w-]+$/.test(code) ? code : '';
  } catch { return ''; }
}

export function JoinChannelDialog() {
  const backend = useBackend();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [input, setInput] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError('');
    setStatus('');
    const code = inviteCode(input);
    if (!code) { setError('Nhập mã hoặc liên kết mời hợp lệ.'); return; }
    if (!backend) { setStatus('Đây là bản xem thử. Không có kênh thật nào được tham gia.'); return; }
    setBusy(true);
    try {
      await backend.api.request(`/channel-links/${encodeURIComponent(code)}/join`, 'POST');
      setInput('');
      setStatus('Đã tham gia kênh. Bạn có thể mở kênh từ thanh dock.');
      await backend.refresh().catch(backend.report);
    } catch (cause) {
      setError(errorText(cause));
      if (cause instanceof ApiError && cause.status === 401) backend.report(cause);
    } finally { setBusy(false); }
  }

  return <>
    <button ref={trigger} type="button" title="Tham gia kênh bằng mã mời" aria-label="Tham gia kênh bằng mã mời" aria-haspopup="dialog"
      onClick={() => { setError(''); setStatus(''); dialog.current?.showModal(); }}
      className="grid size-10 shrink-0 place-items-center rounded-xl border border-white/10 bg-[#1c172c] text-[#a2d9d3] hover:bg-[#261e3a]">
      <Plus size={18} aria-hidden="true" />
    </button>
    <dialog ref={dialog} aria-labelledby="join-channel-title" onClose={() => trigger.current?.focus()}
      className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-white/15 bg-[#1c172c] p-5 text-[#f4effa] backdrop:bg-black/70">
      <h2 id="join-channel-title" className="mb-4 text-lg font-bold">Tham gia kênh bằng mã mời</h2>
      <form onSubmit={submit} className="space-y-3">
        <label className="block text-sm font-semibold">Mã hoặc liên kết mời
          <input autoFocus required maxLength={2048} value={input} onChange={event => setInput(event.target.value)} disabled={busy}
            className="mt-2 w-full rounded-xl border border-white/15 bg-[#15121d] p-3" />
        </label>
        {error && <p role="alert" className="text-sm text-[#ffa8b5]">{error}</p>}
        {status && <p role="status" className="text-sm text-[#a2d9d3]">{status}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={() => dialog.current?.close()} className="workspace-action rounded-xl px-4 text-[#d4c9dd] hover:bg-white/10">{status ? 'Đóng' : 'Hủy'}</button>
          <button type="submit" disabled={busy || !input.trim()} className="workspace-action rounded-xl bg-[#c8b2f1] px-4 font-semibold text-[#271737] disabled:opacity-50">{busy ? 'Đang tham gia…' : 'Vào ngay'}</button>
        </div>
      </form>
    </dialog>
  </>;
}