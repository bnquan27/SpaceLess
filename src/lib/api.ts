import { Channel as IpcChannel, invoke } from '@tauri-apps/api/core';

export interface Person {
  original_name?: string;
  user_id: string;
  username: string;
  full_name: string;
  avatar_url: string | null;
}
export interface Profile extends Person {
  email: string;
  phone: string | null;
  date_of_birth: string | null;
  address: string | null;
}
export interface Channel {
  join_mode: 'PUBLIC_LINK' | 'PRIVATE';
  invite_code?: string | null;
  channel_id: string;
  channel_name: string;
  description: string | null;
  role: string;
  icon_url: string | null;
  members: (Person & { role: string })[];
}
export interface DmLastMessage {
  message_id: string;
  room_sequence: string;
  sender_id: string;
  time_created: string;
  content: string | null;
  is_forwarded: boolean;
  has_attachments: boolean;
}

export interface ApiRoom {
  room_id: string;
  channel_id: string | null;
  room_name: string;
  type: 'TEXT' | 'VOICE' | 'DM';
  is_read_only: boolean;
  member_ids: string[] | null;
  last_message_sequence: string;
  last_read_sequence: string;
  unread_count: number;
  last_message?: DmLastMessage | null;
}
export interface VoiceState {
  room_id: string;
  user_id: string;
  voice_session_id: string;
  state: string;
  screen_video_sid: string | null;
}
/** LiveKit identities belong to voice sessions; social actions must use account IDs. */
export function accountIdForParticipant(id:string|undefined,data:Bootstrap,localIdentity?:string) {
  if(!id)return undefined;
  if(id===localIdentity)return data.profile.user_id;
  if(/^[1-9][0-9]*$/.test(id))return id;
  return data.voice_states.find(state=>id===`voice-${state.voice_session_id}`)?.user_id;
}
export interface Bootstrap {
  profile: Profile;
  channels: Channel[];
  rooms: ApiRoom[];
  dms: ApiRoom[];
  friends: Person[];
  /** Presence of friends and channel co-members, keyed by user id. */
  friend_presence?: Record<string, FriendPresence>;
  friend_requests: { request_id: string; requester_id: string; user: Person }[];
  invitations: { invitation_id: string; channel_id: string; invitee_id: string; channel_name: string }[];
  voice_states: VoiceState[];
  revisions: Record<string, string>;
}
export interface FriendPresence { online: boolean; version: string }
export interface PresenceUpdate extends FriendPresence { user_id: string }
export interface MessageContext { message_id: string; room_id: string; sender_name: string; text: string; has_attachments?: boolean }
export interface ApiMessage {
  reply_context?: MessageContext | null;
  forward_context?: MessageContext | null;
  message_id: string;
  room_id: string;
  sender_id: string;
  client_id: string;
  room_sequence: string;
  content: string;
  time_created: string;
  time_edited: string | null;
  attachments: { attachment_id: string; file_name: string; file_size_bytes: number; mime_type?: string }[];
  reaction_counts: Record<string, number>;
  my_reaction: string | null;
}
export interface MessageReadState { user_id: string; last_read_sequence: string }
export interface History {
  items: ApiMessage[];
  next_cursor: string | null;
  has_more: boolean;
  revision: string;
  last_message_sequence: string;
  read_state?: MessageReadState[];
}
export interface ApiEvent {
  type: string;
  stream: string;
  revision: string;
  data: Partial<ApiMessage> & { voice_session_id?: string; state?: string; user_id?: string; last_read_sequence?: string };
}
export class ApiError extends Error {
  constructor(message: string, public status: number, public code: string) { super(message); }
}
export const errorText = (error: unknown) => error instanceof Error ? error.message : 'Thao tác chưa hoàn tất. Vui lòng thử lại.';

async function workspaceInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try { return await invoke<T>(command, args); }
  catch (error) {
    if (error && typeof error === 'object' && 'status' in error && 'code' in error && 'message' in error) {
      throw new ApiError(String(error.message), Number(error.status), String(error.code));
    }
    throw new ApiError('Không thể kết nối với ứng dụng desktop.', 0, 'IPC_ERROR');
  }
}

type SocketEvent = { kind: 'open' } | { kind: 'closed'; reason: 'transport' | 'timeout' | 'handshake'; status?: number } | { kind: 'event'; data: ApiEvent } | { kind: 'presence'; data: PresenceUpdate } | { kind: 'latency'; ms: number | null };

export class ApiClient {
  private refreshing?: Promise<string>;
  private generation = 0;

  expiry() { return workspaceInvoke<string>('workspace_expiry'); }
  refreshSession() {
    return this.refreshing ??= workspaceInvoke<string>('workspace_refresh')
      .then(expiry => { this.generation += 1; return expiry; })
      .finally(() => { this.refreshing = undefined; });
  }

  async upload(roomId: string, file: File, signal?: AbortSignal): Promise<string> {
    return this.uploadFile({ command: 'workspace_upload', roomId }, file, signal);
  }

  async uploadChannelIcon(channelId: string, file: File): Promise<string> {
    return this.uploadFile({ command: 'workspace_upload_channel_icon', channelId }, file);
  }

  private async uploadFile(
    { command, ...scope }: { command: 'workspace_upload'; roomId: string } | { command: 'workspace_upload_channel_icon'; channelId: string },
    file: File,
    signal?: AbortSignal,
  ): Promise<string> {
    signal?.throwIfAborted();
    const encoded = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      const abort = () => reader.abort();
      signal?.addEventListener('abort', abort, { once: true });
      reader.onloadend = () => {
        signal?.removeEventListener('abort', abort);
        if (typeof reader.result !== 'string') { reject(reader.error ?? signal?.reason ?? new Error('Không đọc được tệp đính kèm.')); return; }
        resolve(reader.result.slice(reader.result.indexOf(',') + 1));
      };
      reader.readAsDataURL(file);
    });
    await this.refreshing;
    signal?.throwIfAborted();
    return workspaceInvoke(command, { input: { ...scope, fileName: file.name, mimeType: file.type || 'application/octet-stream', encoded } });
  }

  async saveAttachment(attachmentId: string, suggestedName: string, destinationMode: 'downloads' | 'choose' = 'choose') {
    await this.refreshing;
    return workspaceInvoke<'saved' | 'cancelled'>('workspace_save_attachment', { attachmentId, suggestedName, destinationMode });
  }

  async download(path: string): Promise<Blob> {
    await this.refreshing;
    const bytes = await workspaceInvoke<ArrayBuffer>('workspace_download', { path });
    return new Blob([bytes]);
  }

  async request<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();
    await this.refreshing;
    const generation = this.generation;
    const send = async () => {
      signal?.throwIfAborted();
      const value = await workspaceInvoke<T>('workspace_request', { path, method, body });
      signal?.throwIfAborted();
      return value;
    };
    try {
      return await send();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401 && (this.refreshing || generation !== this.generation)) {
        await this.refreshing;
        return send();
      }
      throw error;
    }
  }

  socket(onMessage: (message: SocketEvent) => void, onError: (error: unknown) => void) {
    const id = crypto.randomUUID();
    let closed = false;
    const events = new IpcChannel<SocketEvent>(message => { if (!closed) onMessage(message); });
    const started = (async () => {
      await this.refreshing;
      if (!closed) await workspaceInvoke('workspace_socket_open', { id, events });
    })().catch(error => { if (!closed) onError(error); });
    return { close: () => {
      closed = true;
      void started.then(() => workspaceInvoke('workspace_socket_close', { id })).catch(() => {});
    } };
  }
}

export function orderedMessages(items: ApiMessage[]) {
  return [...new Map(items.map(item => [item.message_id, item])).values()]
    .sort((a, b) => BigInt(a.room_sequence) < BigInt(b.room_sequence) ? -1 : BigInt(a.room_sequence) > BigInt(b.room_sequence) ? 1 : 0);
}
