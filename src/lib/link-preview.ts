import type { ApiClient } from './api';

export type LinkPreview = { status: 'blocked' | 'not_listed' | 'unverified' | 'unavailable'; title?: string | null; thumbnail?: string | null };
type Pending = { promise: Promise<LinkPreview>; controller: AbortController; consumers: number };
type PreviewStore = {
  entries: Map<string, { value: LinkPreview; expires: number }>;
  pending: Map<string, Pending>;
  running: number;
  queue: (() => void)[];
};
const stores = new WeakMap<object, PreviewStore>();

function enqueue(store: PreviewStore, work: () => Promise<LinkPreview>) {
  if (store.queue.length >= 80) return Promise.reject(new Error('Quá nhiều bản xem trước đang chờ.'));
  return new Promise<LinkPreview>((resolve, reject) => {
    const run = () => {
      store.running++;
      void Promise.resolve().then(work).then(resolve, reject).finally(() => {
        store.running--;
        store.queue.shift()?.();
      });
    };
    if (store.running < 3) run(); else store.queue.push(run);
  });
}

function subscribe(store: PreviewStore, url: string, pending: Pending, signal?: AbortSignal) {
  pending.consumers++;
  return new Promise<LinkPreview>((resolve, reject) => {
    let finished = false;
    const release = () => {
      if (finished) return false;
      finished = true;
      signal?.removeEventListener('abort', abort);
      pending.consumers--;
      if (!pending.consumers && store.pending.get(url) === pending) pending.controller.abort();
      return true;
    };
    const abort = () => { if (release()) reject(new DOMException('Preview cancelled', 'AbortError')); };
    signal?.addEventListener('abort', abort, { once: true });
    pending.promise.then(value => { if (release()) resolve(value); }, error => { if (release()) reject(error); });
    if (signal?.aborted) abort();
  });
}

export function loadLinkPreview(api: Pick<ApiClient, 'request'>, url: string, signal?: AbortSignal): Promise<LinkPreview> {
  if (signal?.aborted) return Promise.reject(new DOMException('Preview cancelled', 'AbortError'));
  let store = stores.get(api);
  if (!store) {
    store = { entries: new Map(), pending: new Map(), running: 0, queue: [] };
    stores.set(api, store);
  }
  const saved = store.entries.get(url);
  if (saved && saved.expires > Date.now()) return Promise.resolve(saved.value);
  let pending = store.pending.get(url);
  if (!pending || pending.controller.signal.aborted) {
    const state = store;
    const controller = new AbortController();
    const request: Pending = {
      controller, consumers: 0,
      promise: enqueue(state, async () => {
        controller.signal.throwIfAborted();
        const value = await api.request<LinkPreview>('/link-previews', 'POST', { url }, controller.signal);
        if (value.status !== 'unavailable') {
          if (state.entries.size >= 40) {
            const oldest = state.entries.keys().next();
            if (!oldest.done) state.entries.delete(oldest.value);
          }
          state.entries.set(url, { value, expires: Date.now() + 300_000 });
        }
        return value;
      }),
    };
    request.promise = request.promise.finally(() => { if (state.pending.get(url) === request) state.pending.delete(url); });
    state.pending.set(url, request);
    pending = request;
  }
  return subscribe(store, url, pending, signal);
}
