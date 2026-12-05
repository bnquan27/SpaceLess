import { useEffect, useState } from 'react';
import { Link2 } from 'lucide-react';
import { useBackend } from '@/lib/workspace-backend';
import { firstMessageLink } from '@/lib/message-format';
import type { ApiClient } from '@/lib/api';

type Preview = { status: 'blocked' | 'not_listed' | 'unverified' | 'unavailable'; title?: string; thumbnail?: string };
const sample = 'https://example.com/';
const cache = new WeakMap<object, Map<string, { value: Preview; expires: number }>>();

async function load(api: ApiClient, url: string, signal?: AbortSignal) {
  let entries = cache.get(api);
  if (!entries) { entries = new Map(); cache.set(api, entries); }
  const saved = entries.get(url);
  if (saved && saved.expires > Date.now()) return saved.value;
  const value = await api.request<Preview>('/link-previews', 'POST', { url }, signal);
  if (entries.size >= 40) entries.delete(entries.keys().next().value!);
  entries.set(url, { value, expires: Date.now() + (value.status === 'unavailable' ? 15_000 : 300_000) });
  return value;
}

export async function linkIsBlocked(api: NonNullable<ReturnType<typeof useBackend>>['api'], url: string) {
  return (await load(api, url)).status === 'blocked';
}

export function DmLinkPreview({ content, draft = false }: { content: string; draft?: boolean }) {
  const api = useBackend()?.api;
  const url = firstMessageLink(content);
  const [resolved, setResolved] = useState<{ url: string; value: Preview }>();
  useEffect(() => {
    if (!url || !api) return;
    const abort = new AbortController();
    const timer = window.setTimeout(() => {
      void load(api, url, abort.signal).then(value => {
        if (!abort.signal.aborted) setResolved({ url, value });
      }).catch(() => { if (!abort.signal.aborted) setResolved({ url, value: { status: 'unavailable' } }); });
    }, draft ? 550 : 0);
    return () => { window.clearTimeout(timer); abort.abort(); };
  }, [url, api, draft]);
  if (!url) return null;
  const example = !api && url === sample;
  const preview = example ? { title: 'Example Domain', thumbnail: '/assets/link-preview-example.svg', status: 'unverified' } : resolved?.url === url ? resolved.value : undefined;
  const domain = new URL(url).hostname;
  return <aside aria-label="Xem trước liên kết" className="mt-2 flex min-w-0 items-center gap-3 rounded-lg border border-white/15 bg-[#251e30] p-2 text-[#f4effa]">
    {preview?.thumbnail ? <img src={preview.thumbnail} alt="" className="h-12 w-20 shrink-0 rounded object-cover" /> : <Link2 size={18} className="shrink-0"/>}
    <div className="min-w-0 text-xs">
      <p className="truncate font-bold">{preview?.title || domain}</p>
      {preview?.title && <p className="truncate text-[#b7aabe]">{domain}</p>}
      <p className={preview?.status === 'blocked' ? 'text-[#ffa8b5]' : 'text-[#b7aabe]'} role="status">{example ? 'Bản xem trước mẫu' : preview?.status === 'blocked' ? 'Liên kết bị cảnh báo nguy hiểm' : preview?.status === 'not_listed' ? 'Không phát hiện cảnh báo đã biết' : !preview && api ? 'Đang tải bản xem trước…' : 'Chưa xác minh được liên kết'}</p>
    </div>
  </aside>;
}