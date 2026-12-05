import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClient, ApiError, errorText, type ApiEvent, type ApiMessage, type Bootstrap, type DmLastMessage, type FriendPresence, type History } from './api';
import { checkConnection, type ConnectionIssue } from './connection';

function dmPreview({ message_id, room_sequence, sender_id, time_created, content, attachments, forward_context }: Partial<ApiMessage>): DmLastMessage | undefined {
  if (!message_id || !room_sequence || !sender_id || !time_created || typeof content !== 'string') return;
  return { message_id, room_sequence, sender_id, time_created, content, has_attachments: !!attachments?.length, is_forwarded: !!forward_context };
}

export function useApiWorkspace(api: ApiClient, onExpired: () => void, onEvent: (event: ApiEvent) => void) {
  const [data, setData] = useState<Bootstrap | null>(null);
  const [error, setError] = useState('');
  const [pingMs, setPingMs] = useState<number | null>(null);
  const [friendPresence, setFriendPresence] = useState<Record<string, FriendPresence>>({});
  const [historyEpoch, setHistoryEpoch] = useState(0);
  const [connection, setConnection] = useState<ConnectionIssue | 'reconnecting' | 'ready'>('ready');
  const [recoveryEpoch, setRecoveryEpoch] = useState<number | null>(null);
  const callbacks = useRef({ onExpired, onEvent });
  callbacks.current = { onExpired, onEvent };
  const refreshRef = useRef<() => Promise<void>>(async () => {});
  const retryRef = useRef<() => void>(() => {});
  const reportRef = useRef<(error: unknown) => void>(() => {});
  const epochRef = useRef(0);

  useEffect(() => {
    let stopped = false;
    let socket: ReturnType<ApiClient['socket']> | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let refreshTimer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    let generation = 0;
    let socketOpen = false;
    let recovering = false;
    let degraded: 'unavailable' | 'maintenance' | undefined;
    let latencyTimer: ReturnType<typeof setTimeout>;
    const clearLatency = () => { clearTimeout(latencyTimer); setPingMs(null); };
    let syncing: Promise<void> | null = null;
    let dirty = false;
    let queued: ApiEvent[] = [];
    let presence: Record<string, FriendPresence> = {};
    const presenceQueue = new Map<string, FriendPresence>();
    const newer = (next: FriendPresence, previous: FriendPresence | undefined) =>
      !previous || BigInt(next.version) > BigInt(previous.version);
    const clearPresence = () => { presence = {}; presenceQueue.clear(); setFriendPresence(presence); };
    let revisions: Record<string, string> = {};
    const abort = new AbortController();
    let legacyDms = new Set<string>();
    const previews = new Map<string, { revision: string; last: DmLastMessage | null }>();
    const previewRequests = new Map<string, number>();
    const roomRevision = (id: string) => revisions[`room:${id}`] ?? '0';

    const loadPreview = (id: string) => {
      const current = generation;
      if (!legacyDms.has(id) || previewRequests.get(id) === current || previews.get(id)?.revision === roomRevision(id)) return;
      const startedRevision = roomRevision(id);
      previewRequests.set(id, current);
      let recheck = false;
      void api.request<History>(`/rooms/${id}/messages?limit=1`, 'GET', undefined, abort.signal)
        .then(history => {
          if (stopped || generation !== current || !legacyDms.has(id)) return;
          if (syncing || history.revision !== roomRevision(id)) {
            recheck = startedRevision !== roomRevision(id) || !!syncing;
            return;
          }
          const last = history.items.length ? dmPreview(history.items[0]) : null;
          if (last === undefined) return;
          previews.set(id, { revision: history.revision, last });
          setData(snapshot => {
            if (!snapshot) return snapshot;
            return { ...snapshot, dms: snapshot.dms.map(dm => dm.room_id === id ? { ...dm, last_message: last } : dm) };
          });
        })
        .catch(() => { /* Optional preview: retry at the next workspace sync. */ })
        .finally(() => {
          if (previewRequests.get(id) !== current) return;
          previewRequests.delete(id);
          if (recheck && !stopped && generation === current) {
            if (syncing) void syncing.then(() => loadPreview(id));
            else loadPreview(id);
          }
        });
    };

    const classify = async (current: number, allowTransportIssue = true) => {
      const result = await checkConnection();
      if (stopped || generation !== current) return;
      if (result === 'maintenance' || result === 'unavailable') {
        degraded = result;
        recovering = true;
        setConnection(result);
      } else if (!degraded && allowTransportIssue && (result === 'offline' || result === 'configuration_error' || (result === 'unreachable' && attempts > 1))) {
        setConnection(result);
      } else if (recovering && !degraded) setConnection('reconnecting');
      return result;
    };
    reportRef.current = error => {
      if (error instanceof ApiError && (error.code === 'NETWORK_ERROR' || error.status >= 500)) void classify(generation, recovering);
    };

    const expire = (error: unknown) => {
      if (stopped) return;
      if (error instanceof ApiError && error.status === 401) callbacks.current.onExpired();
      else { setError(errorText(error)); reportRef.current(error); }
    };
    const deliver = (event: ApiEvent) => {
      if (!/^\d+$/.test(event.revision)) { void refresh(); return; }
      const previous = BigInt(revisions[event.stream] || '0');
      const next = BigInt(event.revision);
      if (next <= previous) return;
      if (next !== previous + 1n) { void refresh(); return; }
      revisions[event.stream] = event.revision;
      const id = event.data.room_id;
      const preview = event.type === 'MESSAGE_CREATE' || event.type === 'MESSAGE_UPDATE' ? dmPreview(event.data) : undefined;
      if (id && event.stream === `room:${id}` && legacyDms.has(id)) {
        const cached = previews.get(id);
        if (preview && event.type === 'MESSAGE_CREATE') previews.set(id, { revision: event.revision, last: preview });
        else if (event.type !== 'MESSAGE_DELETE' && event.type !== 'MESSAGE_CREATE' && cached?.revision === previous.toString()) {
          previews.set(id, { revision: event.revision, last: preview && cached.last?.message_id === preview.message_id ? preview : cached.last });
        }
        if (event.type === 'MESSAGE_DELETE') previews.delete(id);
      }
      if (event.type === 'MESSAGE_CREATE' || event.type === 'MESSAGE_READ_UPDATE' || event.type === 'MESSAGE_UPDATE') {
        setData(snapshot => {
          if (!snapshot) return snapshot;
          const update = (room: Bootstrap['rooms'][number]) => {
            if (room.room_id !== event.data.room_id) return room;
            const { room_sequence, sender_id } = event.data;
            const last = room.type === 'DM' ? preview : undefined;
            if (event.type === 'MESSAGE_CREATE' && room_sequence) return { ...room, ...(last ? { last_message: last } : {}), last_message_sequence: room_sequence, unread_count: Math.min(100, room.unread_count + (sender_id !== snapshot.profile.user_id ? 1 : 0)) };
            if (event.type === 'MESSAGE_UPDATE' && last && last.message_id === room.last_message?.message_id) return { ...room, last_message: last };
            if (event.data.user_id === snapshot.profile.user_id && event.data.last_read_sequence) return { ...room, last_read_sequence: event.data.last_read_sequence, unread_count: BigInt(event.data.last_read_sequence) >= BigInt(room.last_message_sequence) ? 0 : room.unread_count };
            return room;
          };
          return { ...snapshot, rooms: snapshot.rooms.map(update), dms: snapshot.dms.map(update) };
        });
      }
      callbacks.current.onEvent(event);
      if (event.type === 'MESSAGE_DELETE') void refresh();
      else if (id && event.stream === `room:${id}` && !syncing) loadPreview(id);
      if (!event.type.startsWith('MESSAGE_') && event.type !== 'READ_STATE_UPDATE' && event.type !== 'NOTIFICATIONS_CHANGED') void refresh();
    };
    const refresh = (): Promise<void> => {
      if (stopped) return Promise.resolve();
      if (syncing) { dirty = true; return syncing.then(() => syncing ?? undefined); }
      const current = generation;
      const subscribed = socketOpen;
      let loaded = false;
      syncing = (async () => {
        try {
          const value = await api.request<Bootstrap>('/bootstrap', 'GET', undefined, abort.signal);
          if (stopped || generation !== current) return;
          revisions = value.revisions;
          legacyDms = new Set(value.dms.filter(dm => dm.last_message === undefined && dm.last_message_sequence !== '0').map(dm => dm.room_id));
          for (const id of previews.keys()) if (!legacyDms.has(id)) previews.delete(id);
          setData({ ...value, dms: value.dms.map(dm => {
            const cached = previews.get(dm.room_id);
            return cached?.revision === roomRevision(dm.room_id) ? { ...dm, last_message: cached.last } : dm;
          }) });
          loaded = true;
          if (subscribed && socketOpen) {
            const next: Record<string, FriendPresence> = {};
            for (const friend of value.friends) {
              const id = friend.user_id;
              const entry = value.friend_presence?.[id];
              if (!entry || typeof entry.online !== 'boolean' || typeof entry.version !== 'string' || !/^\d+$/.test(entry.version)) continue;
              next[id] = entry;
              for (const candidate of [presence[id], presenceQueue.get(id)]) {
                if (candidate && newer(candidate, next[id])) next[id] = candidate;
              }
            }
            presenceQueue.clear();
            presence = next;
            setFriendPresence(presence);
          }
          const epoch = ++epochRef.current;
          setHistoryEpoch(epoch);
          if (recovering && subscribed && socketOpen) {
            recovering = false; degraded = undefined; attempts = 0;
            setRecoveryEpoch(epoch); setConnection('ready');
          }
          setError('');
        } catch (error) {
          if (!stopped && generation === current) {
            expire(error);
            if (recovering && socketOpen && !(error instanceof ApiError && error.status === 401)) {
              clearTimeout(timer);
              timer = setTimeout(() => void refresh(), 2000);
            }
          }
        }
        finally {
          syncing = null;
          if (!stopped) {
            if (generation === current && socketOpen) {
              // If bootstrap failed, known peers can still use the latest received frame.
              if (subscribed) {
                for (const [id, entry] of presenceQueue) {
                  if (presence[id] && newer(entry, presence[id])) presence = { ...presence, [id]: entry };
                }
                presenceQueue.clear();
                setFriendPresence(presence);
              }
              const events = queued;
              queued = [];
              events.forEach(deliver);
            }
            if (dirty) { dirty = false; void refresh(); }
            if (loaded && !syncing && generation === current) legacyDms.forEach(loadPreview);
          }
        }
      })();
      return syncing;
    };
    refreshRef.current = refresh;
    const connect = () => {
      if (stopped) return;
      const current = ++generation;
      socketOpen = false;
      queued = [];
      clearPresence();
      clearLatency();
      clearTimeout(timer);
      socket?.close();
      const disconnected = () => {
        const disconnectedGeneration = ++generation;
        socketOpen = false;
        recovering = true;
        queued = [];
        clearPresence();
        clearLatency();
        if (!degraded) setConnection(previous => previous === 'ready' ? 'reconnecting' : previous);
        clearTimeout(timer);
        const delay = Math.min(30000, 1000 * 2 ** Math.min(attempts++, 5));
        const started = Date.now();
        void classify(disconnectedGeneration).then(() => {
          if (!stopped && generation === disconnectedGeneration) timer = setTimeout(() => connect(), Math.max(0, delay - (Date.now() - started)));
        });
      };
      socket = api.socket(message => {
        if (stopped || generation !== current) return;
        if (message.kind === 'open') {
          socketOpen = true;
          if (!recovering) attempts = 0;
          // Subscribe before the snapshot so events during bootstrap can be replayed.
          void refresh();
        } else if (message.kind === 'closed') {
          socketOpen = false;
          clearPresence();
          if (message.status === 401) void refresh().then(() => { if (!stopped && generation === current) disconnected(); });
          else disconnected();
        }
        else if (message.kind === 'latency') {
          clearTimeout(latencyTimer);
          setPingMs(message.ms);
          if (message.ms !== null) latencyTimer = setTimeout(clearLatency, 10_000);
        } else if (message.kind === 'presence') {
          const update = message.data;
          if (!socketOpen || !update || typeof update.user_id !== 'string' || !/^\d+$/.test(update.user_id) || typeof update.version !== 'string' || !/^\d+$/.test(update.version) || typeof update.online !== 'boolean') return;
          const { user_id: id, online, version } = update;
          const entry = { online, version };
          if (syncing) {
            if (newer(entry, presenceQueue.get(id))) presenceQueue.set(id, entry);
          } else if (presence[id] && newer(entry, presence[id])) {
            presence = { ...presence, [id]: entry };
            setFriendPresence(presence);
          }
        } else if (message.kind === 'event') {
          if (syncing) queued.push(message.data);
          else deliver(message.data);
        }
      }, error => {
        if (stopped || generation !== current) return;
        expire(error);
        if (!stopped && !(error instanceof ApiError && error.status === 401)) disconnected();
      });
    };
    const schedule = (expiry: string) => {
      if (stopped) return;
      const remaining = Date.parse(expiry) - Date.now();
      if (!Number.isFinite(remaining)) return;
      refreshTimer = setTimeout(renew, Math.max(0, remaining - 60_000));
    };
    const renew = async () => {
      if (stopped) return;
      try { const expiry = await api.refreshSession(); if (!stopped) { schedule(expiry); connect(); } }
      catch (error) {
        expire(error);
        if (!stopped && !(error instanceof ApiError && error.status === 401)) refreshTimer = setTimeout(renew, 15_000);
      }
    };
    void api.expiry().then(schedule).catch(expire);
    retryRef.current = () => { connect(); if (!recovering) void refresh(); };
    const online = () => { if (recovering) retryRef.current(); };
    const offline = () => {
      const current = generation;
      void classify(current).then(result => {
        if (result === 'offline' && !stopped && generation === current) { recovering = true; connect(); }
      });
    };
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    // Lightweight readiness only: no workspace snapshot polling while the socket is healthy.
    const statusTimer = setInterval(() => {
      if (!socketOpen || recovering) return;
      const current = generation;
      void classify(current, false).then(result => {
        if ((result === 'unavailable' || result === 'maintenance') && !stopped && generation === current) connect();
      });
    }, 30_000);
    connect();
    // Begin the initial snapshot while the socket handshake is in flight.
    void refresh();
    return () => { stopped = true; abort.abort(); clearTimeout(timer); clearTimeout(refreshTimer); clearTimeout(latencyTimer); clearInterval(statusTimer); socket?.close(); window.removeEventListener('online', online); window.removeEventListener('offline', offline); };
  }, [api]);

  const refresh = useCallback(() => refreshRef.current(), []);
  const retry = useCallback(() => retryRef.current(), []);
  const reportConnection = useCallback((error: unknown) => reportRef.current(error), []);
  return { data, error, pingMs, friendPresence, historyEpoch, refresh, retry, reportConnection, connection, recoveryEpoch };
}
