import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { ArrowLeft, CircleCheck, ImagePlus, Plus, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, errorText, type Channel } from '@/lib/api';
import { channelInviteCode } from '@/lib/channel-invite';
import { useBackend } from '@/lib/workspace-backend';
import { useExclusiveTask } from '@/lib/use-exclusive-task';
import { ChannelModal } from './channel-modal';

const avatarTypes = ['image/jpeg', 'image/png', 'image/webp'];
const fieldClass = 'mt-2 w-full rounded-xl border border-ui-edge bg-ui-canvas px-3 py-2.5 text-ui-ink focus-visible:outline-2 focus-visible:outline-ui-accent disabled:opacity-60';
const actionClass = 'workspace-action rounded-xl bg-ui-accent px-4 font-semibold text-ui-accent-ink disabled:opacity-50';
type ChannelSummary = Pick<Channel, 'channel_id' | 'channel_name'>;
type View = 'create' | 'join';

export function AddChannelDialog() {
  const backend = useBackend();
  const trigger = useRef<HTMLButtonElement>(null);
  const textInput = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<View | null>(null);
  const [name, setName] = useState('');
  const [link, setLink] = useState('');
  const [avatar, setAvatar] = useState<{ file: File; uploadId?: string }>();
  const [avatarUrl, setAvatarUrl] = useState<string>();
  const [created, setCreated] = useState<ChannelSummary>();
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(false);
  const submission = useExclusiveTask();
  const busy = submission.busy;
  const [notice, setNotice] = useState<{ action: View; name: string }>();

  const avatarFile = avatar?.file;
  useEffect(() => {
    setAvatarUrl(undefined);
    if (!avatarFile) return;

    let active = true;
    void createImageBitmap(avatarFile).then(bitmap => {
      try {
        if (!active) return;

        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 144;
        const context = canvas.getContext('2d');
        if (!context) return;

        const cropSize = Math.min(bitmap.width, bitmap.height);
        context.drawImage(bitmap,
          (bitmap.width - cropSize) / 2, (bitmap.height - cropSize) / 2, cropSize, cropSize,
          0, 0, canvas.width, canvas.height);
        setAvatarUrl(canvas.toDataURL('image/png'));
      } finally {
        bitmap.close();
      }
    }).catch(() => {
      if (active) setAvatarUrl(undefined);
    });

    return () => { active = false; };
  }, [avatarFile]);

  useLayoutEffect(() => {
    if (view) textInput.current?.focus({ preventScroll: true });
  }, [view]);

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(undefined), 5000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  useEffect(() => {
    if (!isTauri() || !backend) return;
    let active = true;
    const receive = async () => {
      if (submission.isRunning()) return;
      try {
        const code = await invoke<string | null>('pending_channel_invite');
        if (!active || submission.isRunning() || !code || channelInviteCode(code) !== code) return;
        setLink(code);
        switchView('join');
        await invoke('clear_channel_invite', { code });
      } catch (cause) { if (active) backend.report(cause); }
    };
    const subscription = listen('channel-invite', () => void receive());
    void subscription.then(unlisten => { if (!active) unlisten(); else void receive(); }).catch(cause => { if (active) backend.report(cause); });
    return () => { active = false; void subscription.then(unlisten => unlisten()).catch(() => {}); };
  }, [backend?.api, busy]);

  function switchView(next: View) {
    setError('');
    setPreview(false);
    setView(next);
  }

  function close() {
    setView(null);
    setName('');
    setLink('');
    setAvatar(undefined);
    setCreated(undefined);
    setError('');
    setPreview(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submission.isRunning() || !view) return;
    const mode = view;
    setError('');
    setPreview(false);
    const code = mode === 'join' ? channelInviteCode(link) : '';
    if (mode === 'join' && !code) {
      setError('Liên kết mời chưa hợp lệ. Hãy kiểm tra lại liên kết.');
      textInput.current?.focus();
      return;
    }
    if (mode === 'create' && !name.trim()) return;
    if (!backend) { setPreview(true); return; }

    await submission.run(async () => {
      let channel = mode === 'create' ? created : undefined;
      try {
        if (mode === 'join') {
          channel = await backend.api.request<ChannelSummary>(`/channel-links/${encodeURIComponent(code)}/join`, 'POST');
        } else {
          channel ??= (await backend.api.request<{ channel: ChannelSummary }>('/channels', 'POST', { channel_name: name.trim() })).channel;
          setCreated(channel);
          if (avatar) {
            const uploadId = avatar.uploadId ?? await backend.api.uploadChannelIcon(channel.channel_id, avatar.file);
            setAvatar({ file: avatar.file, uploadId });
            await backend.api.request(`/channels/${channel.channel_id}`, 'PATCH', { icon_upload_id: uploadId });
          }
        }
        close();
        setNotice({ action: mode, name: channel.channel_name });
        await backend.refresh().catch(backend.report);
      } catch (cause) {
        if (channel && mode === 'create') {
          setError(`Kênh đã tạo. Ảnh đại diện chưa được lưu. ${errorText(cause)}`);
          void backend.refresh().catch(backend.report);
        } else {
          setError(errorText(cause));
        }
        if (cause instanceof ApiError && cause.status === 401) backend.report(cause);
      }
    });
  }

  const creating = view === 'create';
  const createLabel = created ? (avatar ? 'Thử lại' : 'Hoàn tất') : 'Tạo kênh';
  const savingLabel = created ? 'Đang lưu ảnh…' : 'Đang tạo kênh…';
  const submitLabel = creating ? (busy ? savingLabel : createLabel) : (busy ? 'Đang tham gia…' : 'Tham gia kênh');

  return <>
    <button ref={trigger} type="button" title="Thêm kênh" aria-label="Thêm kênh" aria-haspopup="dialog"
      onClick={() => switchView('create')}
      className="workspace-dock-button focus-visible:outline-2 focus-visible:outline-ui-accent">
      <Plus size={18} aria-hidden="true" />
      <span className="workspace-dock-caption" aria-hidden="true">Thêm kênh</span>
    </button>

    <ChannelModal labelledBy="add-channel-title" open={view !== null} returnFocusRef={trigger}
      onDismiss={() => { if (!submission.isRunning()) close(); }}
      className="max-w-md overflow-y-auto rounded-2xl border border-ui-edge bg-ui-panel text-ui-ink shadow-xl">
      <header className="flex items-center gap-2 border-b border-ui-edge px-5 py-4">
        {view === 'join' && <button type="button" aria-label="Quay lại Thêm kênh" disabled={busy} onClick={() => switchView('create')}
          className="grid size-8 shrink-0 place-items-center rounded-lg text-ui-secondary hover:bg-ui-raised hover:text-ui-ink">
          <ArrowLeft size={17} aria-hidden="true" />
        </button>}
        <h2 id="add-channel-title" className="min-w-0 flex-1 text-lg font-semibold">{creating ? 'Thêm kênh' : 'Tham gia kênh'}</h2>
        <button type="button" aria-label="Đóng hộp thoại" disabled={busy} onClick={close}
          className="grid size-8 shrink-0 place-items-center rounded-lg text-ui-secondary hover:bg-ui-raised hover:text-ui-ink disabled:opacity-50">
          <X size={17} aria-hidden="true" />
        </button>
      </header>
      <form onSubmit={submit} className="space-y-4 px-5 py-5">
        {creating ? <>
          <div className="flex items-center gap-2">
            <label className="relative flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-xl border border-dashed border-ui-edge bg-ui-canvas p-3 transition-colors hover:border-ui-accent focus-within:outline-2 focus-within:outline-ui-accent">
              <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-xl bg-ui-raised text-ui-accent">
                {avatarUrl ? <img alt="" src={avatarUrl} className="size-full object-cover" /> : <ImagePlus size={20} />}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{avatar ? 'Đổi ảnh đại diện' : 'Tải ảnh đại diện'}</span>
                <span className="mt-0.5 block truncate text-xs text-ui-muted">{avatar?.file.name ?? 'JPG, PNG hoặc WebP, tối đa 2 MB'}</span>
              </span>
              <input type="file" accept={avatarTypes.join(',')} aria-label="Tải ảnh đại diện" disabled={busy}
                className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-default"
                onChange={event => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (!file) return;
                  if (!avatarTypes.includes(file.type) || file.size === 0 || file.size > 2_000_000) {
                    setError('Chọn ảnh JPG, PNG hoặc WebP có dung lượng từ 1 byte đến 2 MB.');
                    return;
                  }
                  setAvatar({ file });
                  setError('');
                }} />
            </label>
            {avatar && <button type="button" aria-label="Bỏ ảnh đại diện" disabled={busy} onClick={() => { setAvatar(undefined); setError(''); }}
              className="grid size-8 shrink-0 place-items-center rounded-lg text-ui-secondary hover:bg-ui-raised hover:text-ui-ink">
              <X size={16} aria-hidden="true" />
            </button>}
          </div>
          <label className="block text-sm font-semibold">Tên kênh
            <input ref={textInput} data-dialog-initial-focus required maxLength={100} value={name} disabled={busy || Boolean(created)}
              onChange={event => { setName(event.target.value); setError(''); setPreview(false); }} className={fieldClass} />
          </label>
        </> : <label className="block text-sm font-semibold">Liên kết mời
          <input ref={textInput} data-dialog-initial-focus required maxLength={2048} value={link} disabled={busy}
            aria-invalid={error ? true : undefined} aria-describedby={error ? 'add-channel-error' : undefined}
            onChange={event => { setLink(event.target.value); setError(''); setPreview(false); }} className={fieldClass} />
        </label>}
        {error && <p id="add-channel-error" role="alert" className="text-sm text-[#ffa8b5]">{error}</p>}
        {preview && <p role="status" className="text-sm text-ui-signal">Đây là bản xem thử. {creating ? 'Không có kênh thật nào được tạo.' : 'Không có kênh thật nào được tham gia.'}</p>}
        <div className="flex justify-end">
          <button type="submit" disabled={busy || !(creating ? name : link).trim()} className={actionClass}>{submitLabel}</button>
        </div>
      </form>
      {creating && !created && <footer className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-ui-edge bg-ui-canvas/60 px-5 py-3">
        <p className="text-sm text-ui-secondary">Bạn đã nhận được lời mời rồi?</p>
        <button type="button" disabled={busy} onClick={() => switchView('join')}
          className="workspace-action rounded-lg px-2 text-sm font-semibold text-ui-accent hover:bg-ui-raised disabled:opacity-50">Tham gia kênh</button>
      </footer>}
    </ChannelModal>

    <div role="status" aria-atomic="true" className="pointer-events-none fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-3 z-50 max-w-[calc(100%-1.5rem)] sm:right-6">
      {notice && <p className="flex items-start gap-2 rounded-xl border border-ui-edge bg-ui-panel px-4 py-3 text-sm text-ui-ink shadow-lg">
        <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-ui-signal" />
        <span className="break-words">{notice.action === 'create' ? 'Đã tạo kênh ' : 'Đã tham gia kênh '}<strong>{notice.name}</strong> thành công.</span>
      </p>}
    </div>
  </>;
}
