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
  connected: boolean;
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
  return <Context.Provider value={{ api, data, epoch: historyEpoch, refresh, report, subscribe, pingMs, connected: !blocked, friendPresence, nameOf, voice, trackHistory }}>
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

function applyMessageEvent(items: ApiMessage[], event: ApiEvent) {
  const { message_id, room_sequence } = event.data;
  if (!message_id) return items;
  if (event.type === 'MESSAGE_CREATE' && room_sequence) {
    return orderedMessages([...items.filter(item => item.message_id !== message_id), event.data as ApiMessage]);
  }
  if (event.type === 'MESSAGE_UPDATE') return items.map(item => item.message_id === message_id ? { ...item, ...event.data } : item);
  if (event.type === 'MESSAGE_DELETE') return items.filter(item => item.message_id !== message_id);
  if (event.type === 'MESSAGE_REACTION_UPDATE') return items.map(item => item.message_id === message_id ? { ...item, reaction_counts: event.data.reaction_counts || {}, my_reaction: event.data.my_reaction ?? null } : item);
  return items;
}

export function useRoomMessages(roomId?: string) {
  const backend = useBackend();
  const api = backend?.api;
  const subscribe = backend?.subscribe;
  const epoch = backend?.epoch;
  const [items, setItems] = useState<ApiMessage[]>([]);
  const [readState, setReadState] = useState<Record<string, string>>({});
  const [request, setRequest] = useState<{ roomId: string; generation: number; state: 'loading' | 'loaded' | 'error'; epoch: number; error?: string }>();
  const [retryCount, setRetryCount] = useState(0);
  const [historyId] = useState(() => Symbol());
  const trackHistory = backend?.trackHistory;
  const activeRoom = useRef(roomId);
  const generation = useRef(0);
  if (activeRoom.current !== roomId) {
    activeRoom.current = roomId;
    generation.current++;
  }
  const requestMatches = request?.roomId === roomId && request?.generation === generation.current;
  const loadedRoom = requestMatches && request?.state === 'loaded';
  const loading = !!roomId && (!requestMatches || request?.state === 'loading');
  const error = requestMatches ? request?.error ?? '' : '';
  const completedEpoch = requestMatches && request?.state !== 'loading' ? request?.epoch ?? null : null;
  useLayoutEffect(() => {
    if (roomId) return trackHistory?.(historyId, completedEpoch);
  }, [roomId, trackHistory, historyId, completedEpoch]);
  const [sending, setSending] = useState(false);
  const sendPending = useRef<symbol | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState('');
  const [tail, setTail] = useState<History>();
  const viewportAtEnd = useRef(true);
  const pagination = useRef<{ cursor: string | null; detached: boolean; more: boolean }>({ cursor: null, detached: false, more: false });
  const olderRequest = useRef<{ abort: AbortController; events: ApiEvent[] } | null>(null);
  const receipt = useRef<{ client_id: string; content: string; upload_ids: string[]; reply_to?: string } | null>(null);
  const uploaded = useRef(new Map<File,string>());
  const loaded = useRef<{ generation?: number; snapshot?: History }>({});
  const latestItems = useRef(items);
  latestItems.current = items;
  const [latestSequence, setLatestSequence] = useState('0');
  const [incomingSequence, setIncomingSequence] = useState('0');
  const readPending = useRef<{ generation: number; sequence: string } | undefined>(undefined);
  const liveSequence = useRef('0');
  const current = useRef(backend);
  current.current = backend;
  useEffect(() => {
    const loadGeneration = generation.current;
    if (loaded.current.generation !== loadGeneration) {
      loaded.current = { generation: loadGeneration }; setItems([]); setReadState({}); setHasMore(false);
      pagination.current = { cursor: null, detached: false, more: false }; viewportAtEnd.current = true;
      setTail(undefined); setLatestSequence('0'); setIncomingSequence('0'); liveSequence.current = '0'; setOlderError('');
    }
    if (!api || !roomId || !subscribe || epoch === undefined) return;
    const abort = new AbortController();
    let waiting = true;
    let queued: ApiEvent[] = [];
    let revision = '0';
    const apply = (event: ApiEvent) => {
      if (generation.current !== loadGeneration || event.data.room_id !== roomId || BigInt(event.revision) <= BigInt(revision)) return;
      revision = event.revision;
      olderRequest.current?.events.push(event);
      if (pagination.current.detached) {
        setTail(previous => previous && { ...previous, items: applyMessageEvent(previous.items, event),
          last_message_sequence: event.type === 'MESSAGE_CREATE' ? event.data.room_sequence ?? previous.last_message_sequence : previous.last_message_sequence });
      }
      if (event.type === 'MESSAGE_CREATE' || event.type === 'MESSAGE_UPDATE') {
        if (event.type === 'MESSAGE_CREATE' && event.data.room_sequence) {
          liveSequence.current = event.data.room_sequence;
          setLatestSequence(event.data.room_sequence);
          if (event.data.sender_id !== current.current?.data.profile.user_id) setIncomingSequence(event.data.room_sequence);
        }
      }
      if (event.type !== 'MESSAGE_CREATE' || !pagination.current.detached) setItems(previous => applyMessageEvent(previous, event));
      if (event.type === 'MESSAGE_READ_UPDATE') {
        const { user_id, last_read_sequence } = event.data;
        if (user_id && last_read_sequence) setReadState(previous => ({ ...previous, [user_id]: last_read_sequence }));
      }
    };
    const unsubscribe = subscribe(event => { if (waiting) queued.push(event); else apply(event); });
    setRequest({ roomId, generation: loadGeneration, state: 'loading', epoch });
    const snapshot = async () => {
      const root = `/rooms/${roomId}/messages`;
      const first = await api.request<History>(`${root}?limit=50`, 'GET', undefined, abort.signal);
      const items = [...first.items];
      const previous = latestItems.current;
      if (loaded.current.snapshot && !viewportAtEnd.current && previous.length && first.has_more && first.next_cursor &&
          BigInt(first.next_cursor) > BigInt(previous[0].room_sequence)) {
        const page = await api.request<History>(`${root}?before_sequence=${first.next_cursor}&limit=50`, 'GET', undefined, abort.signal);
        if (page.revision === first.revision) return { ...first, items: [...items, ...page.items], next_cursor: page.next_cursor, has_more: page.has_more };
      }
      return first;
    };
    snapshot().then(value => {
      if (abort.signal.aborted || generation.current !== loadGeneration) return;
      const sorted = orderedMessages(value.items);
      const previous = loaded.current.snapshot ? latestItems.current : [];
      const first = sorted[0];
      const overlap = !!first && previous.some(item => BigInt(item.room_sequence) >= BigInt(first.room_sequence));
      const preserve = previous.length > 0 && !viewportAtEnd.current && !!first && value.has_more;
      const detached = preserve && !overlap;
      if (detached) {
        pagination.current.detached = true;
        setTail(value);
      } else {
        const prefix = preserve ? previous.filter(item => BigInt(item.room_sequence) < BigInt(first.room_sequence)) : [];
        const cursor = prefix.length ? pagination.current.cursor : value.next_cursor;
        const more = !!cursor && (prefix.length ? pagination.current.more : value.has_more);
        pagination.current = { cursor, detached: false, more };
        setItems([...prefix, ...sorted]); setHasMore(more);
        setTail(undefined);
      }
      const priorSequence = liveSequence.current;
      const incoming = loaded.current.snapshot && [...sorted].reverse().find(item => item.sender_id !== current.current?.data.profile.user_id && BigInt(item.room_sequence) > BigInt(priorSequence));
      if (incoming) setIncomingSequence(incoming.room_sequence);
      loaded.current.snapshot = value;
      liveSequence.current = value.last_message_sequence;
      setLatestSequence(value.last_message_sequence);
      revision = value.revision;
      setReadState(Object.fromEntries((value.read_state ?? []).map(state => [state.user_id, state.last_read_sequence])));
      waiting = false; queued.forEach(apply); queued = [];
      setRequest({ roomId, generation: loadGeneration, state: 'loaded', epoch });
    }).catch(error => {
      if (abort.signal.aborted) return;
      waiting = false; queued = [];
      setRequest({ roomId, generation: loadGeneration, state: 'error', epoch, error: errorText(error) });
      if (error instanceof ApiError && (error.status === 401 || error.status >= 500 || error.code === 'NETWORK_ERROR')) current.current?.report(error);
    });
    return () => { abort.abort(); unsubscribe(); olderRequest.current?.abort.abort(); olderRequest.current = null; setLoadingOlder(false); };
  }, [api, roomId, subscribe, epoch, retryCount]);
  useEffect(() => { receipt.current=null; uploaded.current.clear(); sendPending.current=null; setSending(false); setLoadingOlder(false); },[roomId]);
  const markLatestRead = () => {
    if (document.hidden || !api || !roomId || !loadedRoom || epoch !== completedEpoch || !current.current?.connected || pagination.current.detached) return;
    const own = current.current.data.profile.user_id;
    const pending = readPending.current;
    const token = { generation: generation.current, sequence: latestSequence };
    if (BigInt(latestSequence) <= BigInt(readState[own] ?? '0') ||
      (pending?.generation === token.generation && BigInt(pending.sequence) >= BigInt(latestSequence))) return;
    readPending.current = token;
    void api.request<{ last_read_sequence: string }>(`/rooms/${roomId}/read-state`, 'PUT', { last_read_sequence: latestSequence })
      .then(value => {
        if (generation.current === token.generation) setReadState(previous => ({ ...previous,
          [own]: BigInt(previous[own] ?? '0') > BigInt(value.last_read_sequence) ? previous[own] : value.last_read_sequence }));
      }).catch(error => { if (generation.current === token.generation) current.current?.report(error); })
      .finally(() => { if (readPending.current === token) readPending.current = undefined; });
  };
  function showLatest() {
    if (!tail) return;
    olderRequest.current?.abort.abort(); olderRequest.current = null;
    pagination.current = { cursor: tail.next_cursor, more: tail.has_more, detached: false };
    setItems(orderedMessages(tail.items)); setHasMore(tail.has_more); setTail(undefined); setLoadingOlder(false); setOlderError('');
  }
  async function send(content: string, files: File[] = [], replyTo?: string) {
    if (!api || !roomId || sendPending.current || loading || error) return null;
    const operation = Symbol();
    const roomGeneration = generation.current;
    sendPending.current = operation;
    const uploadCache = uploaded.current;
    setSending(true);
    try {
      const uploads = await Promise.all(files.map(async file => {const cached=uploadCache.get(file);if(cached)return cached;const id=await api.upload(roomId,file);if(sendPending.current===operation)uploadCache.set(file,id);return id;}));
      if (sendPending.current !== operation || generation.current !== roomGeneration) return null;
      if (!receipt.current || receipt.current.content !== content || receipt.current.reply_to !== replyTo || receipt.current.upload_ids.join(',') !== uploads.join(',')) receipt.current = { client_id: crypto.randomUUID(), content, upload_ids: uploads, ...(replyTo ? {reply_to: replyTo} : {}) };
      const value = await api.request<ApiMessage>(`/rooms/${roomId}/messages`, 'POST', receipt.current);
      if (sendPending.current !== operation || generation.current !== roomGeneration) return null;
      showLatest();
      setItems(previous => previous.some(item => item.message_id === value.message_id) ? previous : orderedMessages([...previous, value]));
      receipt.current = null; uploaded.current.clear();
      return value;
    } catch (error) { current.current?.report(error); return null; }
    finally { if (sendPending.current === operation) { sendPending.current = null; setSending(false); } }
  }
  async function edit(id: string, content: string) {
    if (!api || !roomId) throw new Error('Hội thoại không còn khả dụng.');
    // MESSAGE_UPDATE (or the reconnect snapshot) is the authoritative render update.
    await api.request<ApiMessage>(`/rooms/${roomId}/messages/${id}`, 'PATCH', { content });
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
    const cursor = pagination.current.cursor;
    if (!api || !roomId || !cursor || !hasMore || !loadedRoom || olderRequest.current) return;
    const pageGeneration = generation.current;
    const pageRequest = { abort: new AbortController(), events: [] as ApiEvent[] };
    olderRequest.current = pageRequest;
    setLoadingOlder(true); setOlderError('');
    try {
      const value = await api.request<History>(`/rooms/${roomId}/messages?before_sequence=${cursor}&limit=50`, 'GET', undefined, pageRequest.abort.signal);
      if (pageRequest.abort.signal.aborted || generation.current !== pageGeneration) return;
      const updates = pageRequest.events.filter(event => event.type !== 'MESSAGE_CREATE' && BigInt(event.revision) > BigInt(value.revision));
      const page = updates.reduce(applyMessageEvent, value.items);
      pagination.current.cursor = value.next_cursor; pagination.current.more = value.has_more;
      setItems(previous => orderedMessages([...new Map([...page, ...previous].map(item => [item.message_id, item])).values()]));
      setHasMore(value.has_more);
    } catch (error) {
      if (pageRequest.abort.signal.aborted || generation.current !== pageGeneration) return;
      setOlderError(errorText(error));
      if (error instanceof ApiError && error.status === 401) current.current?.report(error);
    } finally {
      if (olderRequest.current === pageRequest) { olderRequest.current = null; setLoadingOlder(false); }
    }
  }
  return { items: requestMatches ? items : [], readState: requestMatches ? readState : {}, loading, ready: !!loadedRoom, error, empty: loadedRoom && !items.length, retry: () => setRetryCount(value => value + 1), sending, send, edit, remove, react, older, hasMore: requestMatches && hasMore, loadingOlder, olderError, incomingSequence: requestMatches ? incomingSequence : '0', latestSequence: requestMatches ? latestSequence : '0', detached: requestMatches && !!tail, showLatest, markLatestRead, viewportAtEnd };
}

export function messageView(message: ApiMessage, backend: WorkspaceBackend) {
  return { reply: message.reply_context, forwarded: message.forward_context, id: message.message_id, sender: backend.nameOf(message.sender_id), isMe: message.sender_id === backend.data.profile.user_id, text: message.content, time: new Date(message.time_created).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }), file: message.attachments[0] ? { name: message.attachments[0].file_name, size: `${(message.attachments[0].file_size_bytes / 1024).toLocaleString('vi-VN')} KB`, id: message.attachments[0].attachment_id } : undefined };
}
