import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ApiClient, ApiError, errorText, orderedMessages, type ApiEvent, type ApiMessage, type Bootstrap, type FriendPresence, type History } from './api';
import { useApiWorkspace } from './use-api-workspace';
import { useBackendVoice } from './use-backend-voice';
import { AppStatusScreen } from '@/components/ui/app-status-screen';

export interface WorkspaceBackend {
  api: ApiClient;
  data: Bootstrap;
  epoch: number;
  pingMs: number | null;
  friendPresence: Record<string, FriendPresence>;
  refresh: () => Promise<void>;
  report: (error: unknown) => void;
  trackHistory: (id: symbol, completedEpoch: number | null) => () => void;
  subscribe: (listener: (event: ApiEvent) => void) => () => void;
  nameOf: (id: string) => string;
  voice: ReturnType<typeof useBackendVoice>;
}
const Context = createContext<WorkspaceBackend | null>(null);
export const useBackend = () => useContext(Context);
export const initials = (name: string) => name.trim().split(/\s+/).slice(-2).map(part => Array.from(part)[0]).join('').toUpperCase();

export function BackendProvider({ api, onExpired, onLogout, children }: { api: ApiClient; onExpired: () => void; onLogout: () => void; children: ReactNode }) {
  const listeners = useRef(new Set<(event: ApiEvent) => void>());
  const subscribe = useCallback((listener: (event: ApiEvent) => void) => { listeners.current.add(listener); return () => { listeners.current.delete(listener); }; }, []);
  const { data, error, pingMs, friendPresence, historyEpoch, refresh, retry, reportConnection, connection, recoveryEpoch } = useApiWorkspace(api, onExpired, event => listeners.current.forEach(listener => listener(event)));
  const [notice, setNotice] = useState('');
  const [history, setHistory] = useState<Map<symbol, number | null>>(() => new Map());
  const [settledRecovery, setSettledRecovery] = useState<number | null>(null);
  const trackHistory = useCallback((id: symbol, epoch: number | null) => {
    setHistory(previous => new Map(previous).set(id, epoch));
    return () => setHistory(previous => { const next = new Map(previous); next.delete(id); return next; });
  }, []);
  const report = useCallback((error: unknown) => { if (error instanceof ApiError && error.status === 401) onExpired(); else { reportConnection(error); setNotice(errorText(error)); } }, [onExpired, reportConnection]);
  const voice = useBackendVoice(api, data, subscribe, report);
  const nameOf = (id: string) => id === data?.profile.user_id ? data.profile.full_name : data?.friends.find(person => person.user_id === id)?.full_name || data?.channels.flatMap(channel => channel.members).find(person => person.user_id === id)?.full_name || `Thành viên ${id}`;
  const waitingForHistory = recoveryEpoch !== null && recoveryEpoch !== settledRecovery && [...history.values()].some(epoch => epoch === null || epoch < recoveryEpoch);
  useLayoutEffect(() => {
    if (!waitingForHistory && recoveryEpoch !== settledRecovery) setSettledRecovery(recoveryEpoch);
  }, [waitingForHistory, recoveryEpoch, settledRecovery]);
  const blocked = connection !== 'ready' || waitingForHistory;
  const issue = connection === 'ready' || connection === 'reconnecting' ? undefined : connection;
  const content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (blocked) content.current?.querySelectorAll<HTMLDialogElement>('dialog[open]').forEach(dialog => dialog.close());
  }, [blocked]);
  if (!data) return <AppStatusScreen issue={issue} loading="Đang mở không gian của bạn…" error={error && !issue ? error : undefined} onRetry={retry} onLogout={onLogout} />;
  return <Context.Provider value={{ api, data, epoch: historyEpoch, refresh, report, subscribe, pingMs, friendPresence, nameOf, voice, trackHistory }}>
    <div className="workspace-connection-shell">
    <div ref={content} inert={blocked} data-workspace-content>
    {notice && <div role="alert" className="fixed bottom-12 left-1/2 z-[150] flex max-w-[90vw] -translate-x-1/2 items-center gap-3 rounded-xl border border-[#c8b2f1]/40 bg-[#261e3a] p-4 text-sm text-[#f4effa]"><span>{notice}</span><button onClick={() => { setNotice(''); void refresh(); }}>Thử lại</button><button aria-label="Ẩn thông báo" onClick={() => setNotice('')}>×</button></div>}
    {children}
    <div id="workspace-popups" />
    </div>
    {blocked && <AppStatusScreen overlay issue={issue} loading={waitingForHistory && connection === 'ready' ? 'Đang đồng bộ tin nhắn…' : 'Đang kết nối lại…'} onRetry={retry} />}
    </div>
  </Context.Provider>;
}

export function useRoomMessages(roomId?: string) {
  const backend = useBackend();
  const api = backend?.api;
  const subscribe = backend?.subscribe;
  const epoch = backend?.epoch;
  const [items, setItems] = useState<ApiMessage[]>([]);
  const [request, setRequest] = useState<{ roomId: string; state: 'loading' | 'loaded' | 'error'; epoch: number; error?: string }>();
  const [retryCount, setRetryCount] = useState(0);
  const [historyId] = useState(() => Symbol());
  const trackHistory = backend?.trackHistory;
  const requestMatches = request?.roomId === roomId;
  const loadedRoom = requestMatches && request?.state === 'loaded';
  const loading = !!roomId && (!requestMatches || request?.state === 'loading');
  const error = requestMatches ? request?.error ?? '' : '';
  const completedEpoch = requestMatches && request?.state !== 'loading' ? request?.epoch ?? null : null;
  useLayoutEffect(() => {
    if (roomId) return trackHistory?.(historyId, completedEpoch);
  }, [roomId, trackHistory, historyId, completedEpoch]);
  const [sending, setSending] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const receipt = useRef<{ client_id: string; content: string; upload_ids: string[]; reply_to?: string } | null>(null);
  const uploaded = useRef(new Map<File,string>());
  const activeRoom = useRef(roomId);
  activeRoom.current = roomId;
  const loaded = useRef<{ room?: string; first?: string }>({});
  const lastSequence = items.at(-1)?.room_id === roomId ? items.at(-1)?.room_sequence : undefined;
  const current = useRef(backend);
  current.current = backend;
  useEffect(() => {
    if (loaded.current.room !== roomId) {
      loaded.current = { room: roomId }; setItems([]); setHasMore(false);
    }
    if (!api || !roomId || !subscribe || epoch === undefined) return;
    const abort = new AbortController();
    let waiting = true;
    let queued: ApiEvent[] = [];
    let revision = '0';
    const apply = (event: ApiEvent) => {
      if (event.data.room_id !== roomId || BigInt(event.revision) <= BigInt(revision)) return;
      revision = event.revision;
      if (event.type === 'MESSAGE_CREATE' || event.type === 'MESSAGE_UPDATE') {
        const item = event.data as ApiMessage;
        if (item.message_id && item.room_sequence) setItems(previous => orderedMessages([...previous.filter(value => value.message_id !== item.message_id), item]));
      } else if (event.type === 'MESSAGE_DELETE') setItems(previous => previous.filter(item => item.message_id !== event.data.message_id));
      else if (event.type === 'MESSAGE_REACTION_UPDATE') setItems(previous => previous.map(item => item.message_id === event.data.message_id ? { ...item, reaction_counts: event.data.reaction_counts || {}, my_reaction: event.data.my_reaction ?? null } : item));
    };
    const unsubscribe = subscribe(event => { if (waiting) queued.push(event); else apply(event); });
    setRequest({ roomId, state: 'loading', epoch });
    const snapshot = async () => {
      const root = `/rooms/${roomId}/messages`;
      const first = await api.request<History>(`${root}?limit=50`, 'GET', undefined, abort.signal);
      const items = [...first.items];
      let page = first;
      // Reconcile the previously visible range, including edits/deletions and gaps of >50 messages.
      const floor = loaded.current.first;
      while (floor && page.has_more && page.next_cursor && (!items.length || BigInt(items.at(-1)!.room_sequence) > BigInt(floor))) {
        page = await api.request<History>(`${root}?before_sequence=${page.next_cursor}&limit=50`, 'GET', undefined, abort.signal);
        if (page.revision !== first.revision) return snapshot();
        items.push(...page.items);
      }
      return { ...first, items, has_more: page.has_more };
    };
    snapshot().then(value => {
      if (abort.signal.aborted) return;
      const sorted = orderedMessages(value.items);
      loaded.current.first = sorted[0]?.room_sequence;
      revision = value.revision; setItems(sorted); setHasMore(value.has_more);
      waiting = false; queued.forEach(apply); queued = [];
      setRequest({ roomId, state: 'loaded', epoch });
    }).catch(error => {
      if (abort.signal.aborted) return;
      waiting = false; queued = [];
      setRequest({ roomId, state: 'error', epoch, error: errorText(error) });
      if (error instanceof ApiError && (error.status === 401 || error.status >= 500 || error.code === 'NETWORK_ERROR')) current.current?.report(error);
    });
    return () => { abort.abort(); unsubscribe(); };
  }, [api, roomId, subscribe, epoch, retryCount]);
  useEffect(() => { receipt.current=null; uploaded.current.clear(); setSending(false); },[roomId]);
  useEffect(() => {
    const mark = () => {
      if (!document.hidden && api && roomId && lastSequence) void api.request(`/rooms/${roomId}/read-state`, 'PUT', { last_read_sequence: lastSequence }).catch(error => current.current?.report(error));
    };
    mark(); document.addEventListener('visibilitychange', mark);
    return () => document.removeEventListener('visibilitychange', mark);
  }, [api, roomId, lastSequence]);
  async function send(content: string, files: File[] = [], replyTo?: string) {
    if (!api || !roomId || sending || loading || error) return false;
    setSending(true);
    try {
      const uploads = await Promise.all(files.map(async file => {const cached=uploaded.current.get(file);if(cached)return cached;const id=await api.upload(roomId,file);uploaded.current.set(file,id);return id;}));
      if (activeRoom.current !== roomId) return false;
      if (!receipt.current || receipt.current.content !== content || receipt.current.reply_to !== replyTo || receipt.current.upload_ids.join(',') !== uploads.join(',')) receipt.current = { client_id: crypto.randomUUID(), content, upload_ids: uploads, ...(replyTo ? {reply_to: replyTo} : {}) };
      const value = await api.request<ApiMessage>(`/rooms/${roomId}/messages`, 'POST', receipt.current);
      if (activeRoom.current === roomId) { setItems(previous => orderedMessages([...previous.filter(item => item.message_id !== value.message_id), value])); receipt.current = null; uploaded.current.clear(); }
      return activeRoom.current === roomId;
    } catch (error) { current.current?.report(error); return false; }
    finally { if (activeRoom.current === roomId) setSending(false); }
  }
  async function remove(id: string) {
    if (!api || !roomId) return;
    try { await api.request(`/rooms/${roomId}/messages/${id}`, 'DELETE'); if (activeRoom.current === roomId) setItems(previous => previous.filter(item => item.message_id !== id)); }
    catch (error) { current.current?.report(error); }
  }
  async function react(id: string, emoji: string) {
    if (!api || !roomId) return;
    const item = items.find(item => item.message_id === id);
    if (!item) return;
    try {
      await api.request(`/rooms/${roomId}/messages/${id}/reactions/me`, item.my_reaction === emoji ? 'DELETE' : 'PUT', item.my_reaction === emoji ? undefined : { reaction_type: emoji });
      const value = await api.request<History>(`/rooms/${roomId}/messages?after_sequence=${BigInt(item.room_sequence) - 1n}&through_sequence=${item.room_sequence}&limit=1`);
      if (activeRoom.current === roomId && value.items[0]) setItems(previous => previous.map(item => item.message_id === id ? value.items[0] : item));
    } catch (error) { current.current?.report(error); }
  }
  async function older() {
    if (!api || !roomId || !items[0] || loadingOlder) return;
    setLoadingOlder(true);
    try { const value = await api.request<History>(`/rooms/${roomId}/messages?before_sequence=${items[0].room_sequence}&limit=50`); if (activeRoom.current === roomId) { loaded.current.first = value.items.at(-1)?.room_sequence ?? loaded.current.first; setItems(previous => orderedMessages([...value.items, ...previous])); setHasMore(value.has_more); } }
    catch (error) { current.current?.report(error); }
    finally { setLoadingOlder(false); }
  }
  return { items: requestMatches ? items : [], loading, error, empty: loadedRoom && !items.length, retry: () => setRetryCount(value => value + 1), sending, send, remove, react, older, hasMore: requestMatches && hasMore, loadingOlder };
}

export function messageView(message: ApiMessage, backend: WorkspaceBackend) {
  return { reply: message.reply_context, forwarded: message.forward_context, id: message.message_id, sender: backend.nameOf(message.sender_id), isMe: message.sender_id === backend.data.profile.user_id, text: message.content, time: new Date(message.time_created).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }), file: message.attachments[0] ? { name: message.attachments[0].file_name, size: `${(message.attachments[0].file_size_bytes / 1024).toLocaleString('vi-VN')} KB`, id: message.attachments[0].attachment_id } : undefined };
}
