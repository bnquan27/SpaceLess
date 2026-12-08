import { useEffect, useRef, useState, type FormEvent } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Plus } from 'lucide-react';
import { ApiError, errorText } from '@/lib/api';
import { useBackend } from '@/lib/workspace-backend';
import { channelInviteCode } from '@/lib/channel-invite';
import { ChannelModal } from './channel-modal';

export function JoinChannelDialog() {
  const backend = useBackend();
  const trigger = useRef<HTMLButtonElement>(null);
  const inviteInput = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const joining = useRef(false);

  useEffect(() => {
    if (!isTauri() || !backend) return;
    let active = true;
    const receive = async () => {
      if (joining.current) return;
      try {
        const code = await invoke<string | null>('pending_channel_invite');
        if (!active || joining.current || !code || channelInviteCode(code) !== code) return;
        setInput(code); setError(''); setStatus('');
        setOpen(true);
        await invoke('clear_channel_invite', { code });
      } catch (cause) { if (active) backend.report(cause); }
    };
    const subscription = listen('channel-invite', () => void receive());
    void subscription.then(unlisten => { if (!active) unlisten(); else void receive(); }).catch(cause => { if (active) backend.report(cause); });
    return () => { active = false; void subscription.then(unlisten => unlisten()).catch(() => {}); };
  }, [backend?.api, busy]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError('');
    setStatus('');
    const code = channelInviteCode(input);
    if (!code) {
      setError('Mã hoặc liên kết mời chưa hợp lệ. Hãy sao chép mã hoặc liên kết từ người đã mời bạn.');
      inviteInput.current?.focus();
      return;
    }
    if (!backend) { setStatus('Đây là bản xem thử. Không có kênh thật nào được tham gia.'); return; }
    setBusy(true);
    joining.current = true;
    try {
      await backend.api.request(`/channel-links/${encodeURIComponent(code)}/join`, 'POST');
      setInput('');
      setStatus('Đã tham gia kênh. Bạn có thể mở kênh từ thanh dock.');
      await backend.refresh().catch(backend.report);
    } catch (cause) {
      setError(errorText(cause));
      if (cause instanceof ApiError && cause.status === 401) backend.report(cause);
    } finally { joining.current = false; setBusy(false); }
  }

  return <>
    <button ref={trigger} type="button" title="Tham gia kênh bằng mã mời" aria-label="Tham gia kênh bằng mã mời" aria-haspopup="dialog"
      onClick={() => { setError(''); setStatus(''); setOpen(true); }}
      className="grid size-11 shrink-0 place-items-center rounded-xl border border-white/10 bg-ui-panel text-ui-accent hover:bg-ui-raised">
      <Plus size={18} aria-hidden="true" />
    </button>
    <ChannelModal labelledBy="join-channel-title" open={open} returnFocusRef={trigger} onDismiss={() => setOpen(false)}
      className="max-w-md rounded-2xl border border-white/15 bg-ui-panel p-5 text-ui-ink">
      <h2 id="join-channel-title" className="mb-4 text-lg font-bold">Tham gia kênh bằng mã mời</h2>
      <form onSubmit={submit} className="space-y-3">
        <label className="block text-sm font-semibold">Mã hoặc liên kết mời
          <input ref={inviteInput} data-dialog-initial-focus required maxLength={2048} value={input}
            aria-invalid={error ? true : undefined} aria-describedby={error ? 'join-channel-error' : undefined}
            onChange={event => { setInput(event.target.value); setError(''); setStatus(''); }} disabled={busy}
            className="mt-2 w-full rounded-xl border border-white/15 bg-ui-canvas p-3" />
        </label>
        {error && <p id="join-channel-error" role="alert" className="text-sm text-[#ffa8b5]">{error}</p>}
        {status && <p role="status" className="text-sm text-ui-signal">{status}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={() => setOpen(false)} className="workspace-action rounded-xl px-4 text-ui-secondary hover:bg-white/10">{status ? 'Đóng' : 'Hủy'}</button>
          <button type="submit" disabled={busy || !input.trim()} className="workspace-action rounded-xl bg-ui-accent px-4 font-semibold text-ui-accent-ink disabled:opacity-50">{busy ? 'Đang tham gia…' : 'Vào ngay'}</button>
        </div>
      </form>
    </ChannelModal>
  </>;
}
