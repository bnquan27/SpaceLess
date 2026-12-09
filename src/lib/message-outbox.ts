import { ApiError, errorText, type ApiClient, type ApiMessage, type ApiRoom, type MessageContext } from './api';

interface Draft {
  id: string;
  content: string;
  files: readonly File[];
  reply?: MessageContext;
  createdAt: Date;
  uploadIds: (string | undefined)[];
}

export type OutboxRow =
  | (Draft & { status: 'queued' | 'uploading' | 'sending' })
  | (Draft & { status: 'failed'; error: string })
  | { status: 'confirmed'; id: string; message: ApiMessage };

const empty: readonly OutboxRow[] = [];

export class MessageOutbox {
  private rooms = new Map<string, readonly OutboxRow[]>();
  private listeners = new Set<() => void>();
  private running = new Set<string>();
  private dmRooms = new Map<string, string>();
  private lifetime = new AbortController();

  constructor(private api: Pick<ApiClient, 'request' | 'upload'>, private reportConnection: (error: ApiError) => void) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  rows(roomId?: string) {
    return roomId ? this.rooms.get(roomId) ?? empty : empty;
  }

  private update(roomId: string, rows: readonly OutboxRow[]) {
    if (rows.length) this.rooms.set(roomId, rows);
    else this.rooms.delete(roomId);
    this.listeners.forEach(listener => listener());
  }

  private replace(roomId: string, row: OutboxRow) {
    this.update(roomId, this.rows(roomId).map(previous => previous.id === row.id ? row : previous));
  }

  dmRoom(peer: string) { return this.dmRooms.get(peer); }

  enqueue(roomId: string, content: string, files: readonly File[], reply?: MessageContext) {
    if (this.lifetime.signal.aborted) return;
    const id = crypto.randomUUID();
    this.update(roomId, [...this.rows(roomId), { id, content, files, reply, createdAt: new Date(), uploadIds: [], status: 'queued' }]);
    void this.drain(roomId);
    return id;
  }

  retry(roomId: string, id: string) {
    const row = this.rows(roomId).find(row => row.id === id);
    if (this.lifetime.signal.aborted || row?.status !== 'failed') return;
    this.update(roomId, [...this.rows(roomId).filter(item => item !== row), { ...row, status: 'queued' }]);
    void this.drain(roomId);
  }

  discard(roomId: string, id: string) {
    const rows = this.rows(roomId);
    const next = rows.filter(row => row.id !== id || row.status !== 'failed');
    if (next.length !== rows.length) this.update(roomId, next);
  }

  observe(roomId: string, clientIds: ReadonlySet<string>, through?: string) {
    const rows = this.rows(roomId);
    const next = rows.filter(row => !clientIds.has(row.id) && (row.status !== 'confirmed' || through === undefined || BigInt(row.message.room_sequence) > BigInt(through)));
    if (next.length !== rows.length) this.update(roomId, next);
  }

  open() { if (this.lifetime.signal.aborted) this.lifetime = new AbortController(); }

  close() {
    this.lifetime.abort();
    this.rooms.clear();
    this.dmRooms.clear();
  }

  private async drain(roomId: string) {
    if (this.running.has(roomId)) return;
    this.running.add(roomId);
    try {
      while (!this.lifetime.signal.aborted) {
        const draft = this.rows(roomId).find(row => row.status === 'queued');
        if (!draft || draft.status !== 'queued') return;
        await this.deliver(roomId, draft);
      }
    } finally {
      this.running.delete(roomId);
    }
  }

  private async deliver(roomId: string, draft: Draft) {
    const delivering: OutboxRow = { ...draft, status: draft.files.length ? 'uploading' : 'sending' };
    const signal = this.lifetime.signal;
    const isCurrent = () => !signal.aborted && this.rows(roomId).some(row => row.id === draft.id);
    this.replace(roomId, delivering);
    try {
      if (roomId.startsWith('dm:')) {
        const peer = roomId.slice(3);
        const room = await this.api.request<ApiRoom>('/dms', 'POST', { target_user_id: peer }, signal);
        if (!isCurrent()) return;
        const actual = room.room_id;
        this.dmRooms.set(peer, actual);
        const migrating = this.rows(roomId).map(row => row.id === draft.id ? { ...draft, status: 'queued' as const } : row);
        this.rooms.delete(roomId);
        this.update(actual, [...this.rows(actual), ...migrating]);
        void this.drain(actual);
        return;
      }
      const uploads = await Promise.allSettled(draft.files.map(async (file, index) =>
        draft.uploadIds[index] ??= await this.api.upload(roomId, file, signal)));
      if (!isCurrent()) return;
      const uploadIds = uploads.map(upload => {
        if (upload.status === 'rejected') throw upload.reason;
        return upload.value;
      });

      if (delivering.status === 'uploading') this.replace(roomId, { ...draft, status: 'sending' });
      const message = await this.api.request<ApiMessage>(`/rooms/${roomId}/messages`, 'POST', {
        client_id: draft.id,
        content: draft.content,
        upload_ids: uploadIds,
        ...(draft.reply ? { reply_to: draft.reply.message_id } : {}),
      }, signal);
      if (isCurrent()) this.replace(roomId, { status: 'confirmed', id: draft.id, message });
    } catch (error) {
      if (!isCurrent()) return;
      this.replace(roomId, { ...draft, status: 'failed', error: errorText(error) });
      if (error instanceof ApiError && (error.status === 401 || error.status >= 500 || error.code === 'NETWORK_ERROR')) this.reportConnection(error);
    }
  }
}
