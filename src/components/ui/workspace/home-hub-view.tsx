import React, { useState } from "react";
import {
  Plus,
  ArrowRight,
  FolderGit2,
  Headphones,
  MessageSquare,
} from "lucide-react";
import { PreviewAvatar } from "./preview-images";
import { userTarget } from './user-interactions';
import { ChannelMark } from "./channel-mark";
import { VOICE_ROOMS_DATA } from "./voice-stage-view";
import { useBackend, initials } from "@/lib/workspace-backend";
import { visibleMessageText } from "@/lib/message-format";

export interface HomeServerItem {
  id: string;
  name: string;
  shortName: string;
  category: string;
  desc?: string;
  membersCount: number;
  onlineCount: number;
  badge?: number;
  onlineDot?: boolean;
  icon: React.ElementType;
}

interface HomeHubViewProps {
  servers: HomeServerItem[];
  availableServers: HomeServerItem[];
  channelCodes: ReadonlyMap<string, string>;
  onSelectServer: (serverId: string) => void;
  onOpenDm: (friendId?: string) => void;
  onQuickJoinVoice: (serverId: string, roomName: string) => void;
}

export const HomeHubView: React.FC<HomeHubViewProps> = ({
  servers,
  availableServers,
  channelCodes,
  onSelectServer,
  onOpenDm,
  onQuickJoinVoice,
}) => {
  const backend = useBackend();
  const [creatingChannel, setCreatingChannel] = useState(false);
  const [channelName, setChannelName] = useState("");
  const [creating, setCreating] = useState(false);
  const channelShortcuts = servers.length ? servers : availableServers;
  const activeVoiceRooms = backend ? backend.data.rooms.filter(room => room.type === "VOICE" && backend.data.voice_states.some(state => state.room_id === room.room_id && state.state === "CONNECTED" && backend.data.friends.some(person => person.user_id === state.user_id))).map(room => ({ name: room.room_name, serverId: room.channel_id!, friends: backend.data.voice_states.filter(state => state.room_id === room.room_id && state.state === "CONNECTED").filter(state => backend.data.friends.some(person => person.user_id === state.user_id)).map(state => ({ id:state.user_id, name: backend.nameOf(state.user_id), init: initials(backend.nameOf(state.user_id)) })) })) : Object.entries(VOICE_ROOMS_DATA).map(([name, room]) => ({
    name,
    serverId: "uiux",
    friends: room.participants.filter(person => ["Thu Hà", "Quốc Bảo", "Minh Anh", "Hoàng Long"].includes(person.name)).map(person=>({...person,id:undefined})),
  })).filter(room => room.friends.length > 0).slice(0, 3);
  const recentDms = backend ? backend.data.dms.flatMap(dm => {
    const id = dm.member_ids?.find(id => id !== backend.data.profile.user_id);
    if (!id) return [];
    const name = backend.nameOf(id);
    const last = dm.last_message;
    const sender = last?.sender_id === backend.data.profile.user_id ? 'Bạn' : name;
    const text = last && visibleMessageText(last.content).replace(/\s+/g, ' ').trim();
    const preview = last ? text ? `${sender}: ${text}` : last.has_attachments ? `${sender} đã gửi tệp đính kèm` : last.is_forwarded ? `${sender} đã chuyển tiếp một tin nhắn` : `${sender} đã gửi một tin nhắn` : last === null || dm.last_message_sequence === '0' ? 'Chưa có tin nhắn' : '';
    return [{ id, name, unread: dm.unread_count > 0, readOnly: dm.is_read_only, preview, time: last?.time_created }];
  }).sort((a, b) => (b.time ? Date.parse(b.time) : 0) - (a.time ? Date.parse(a.time) : 0) || a.id.localeCompare(b.id)) : [
    { id: 'f1', name: 'Hoàng Đạt', unread: true, readOnly: false, preview: 'Hoàng Đạt: Mình xem được rồi.', time: '2026-12-04T09:42:00' },
    { id: 'f2', name: 'Thu Hà', unread: false, readOnly: false, preview: 'Bạn: Mai mình gửi bản mới nhé.', time: '2026-12-04T09:40:00' },
    { id: 'f3', name: 'Quốc Bảo', unread: false, readOnly: false, preview: 'Quốc Bảo đã gửi tệp đính kèm', time: '2026-12-04T09:32:00' },
    { id: 'f4', name: 'Minh Anh', unread: false, readOnly: true, preview: 'Bạn đã chuyển tiếp một tin nhắn', time: '2026-12-04T09:18:00' },
  ];
  return (
    <main id="workspace-main" tabIndex={-1} aria-labelledby="lobby-title" className="min-h-0 w-full flex-1 overflow-y-auto px-4 py-6 sm:px-7 lg:px-10 xl:px-12">
      <div className="mx-auto w-full max-w-[1800px]">
        <header className="lobby-intro" data-enter>
          <div className="lobby-intro-title">
            <h1 id="lobby-title">Tổng quan</h1>
            <button type="button" onClick={() => setCreatingChannel(value => !value)} aria-expanded={creatingChannel} className="ui-primary-action"><Plus size={17} aria-hidden="true" />Tạo kênh</button>
          </div>
          <dl className="lobby-summary" aria-label="Tóm tắt không gian">
            <div><dt><FolderGit2 size={16} aria-hidden="true" /> Kênh đã tham gia</dt><dd>{availableServers.length}</dd></div>
            <div><dt><MessageSquare size={16} aria-hidden="true" /> Hội thoại chưa đọc</dt><dd>{recentDms.filter(dm => dm.unread).length}</dd></div>
            <div><dt><Headphones size={16} aria-hidden="true" /> Phòng có bạn bè</dt><dd>{activeVoiceRooms.length}</dd></div>
          </dl>
        </header>
        {creatingChannel && <form onSubmit={async event => {
          event.preventDefault();
          if (!backend || creating || !channelName.trim()) return;
          setCreating(true);
          try {
            const value = await backend.api.request<{ channel: { channel_id: string } }>('/channels', 'POST', { channel_name: channelName.trim() });
            await backend.refresh(); setChannelName(''); setCreatingChannel(false); onSelectServer(value.channel.channel_id);
          } catch (error) { backend.report(error); }
          finally { setCreating(false); }
        }} className="mb-6 flex flex-wrap items-end gap-3 rounded-xl border border-white/10 bg-ui-panel p-4">
          <label className="min-w-0 flex-1 text-sm">Tên kênh<input value={channelName} onChange={event => setChannelName(event.target.value)} required maxLength={100} className="mt-2 w-full rounded-lg border border-white/15 bg-ui-canvas p-2.5" /></label>
          <button disabled={!backend || creating || !channelName.trim()} className="rounded-lg bg-ui-accent px-4 py-2.5 text-sm font-semibold text-ui-accent-ink disabled:opacity-50">{creating ? 'Đang tạo…' : 'Lưu kênh'}</button>
          {!backend && <p role="status" className="w-full text-xs text-ui-muted">Đăng nhập để tạo kênh của bạn.</p>}
        </form>}
        <div className="grid grid-cols-1 gap-7 min-[740px]:grid-cols-[minmax(0,1.55fr)_minmax(16rem,1fr)] lg:gap-9 min-[1500px]:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <section aria-labelledby="lobby-dms-title" className="min-w-0">
            <div className="lobby-section-heading flex items-center justify-between gap-3">
              <h2 id="lobby-dms-title"><MessageSquare aria-hidden="true" /> Tin nhắn trực tiếp</h2>
              <button onClick={() => onOpenDm()} className="workspace-action text-xs font-semibold text-ui-accent hover:underline">Mở tất cả</button>
            </div>
            <div className="lobby-list">
              {!recentDms.length && <p className="p-5 text-sm text-ui-muted">Chưa có tin nhắn gần đây. Mở danh sách bạn bè để bắt đầu trò chuyện.</p>}
              {recentDms.map(friend => <button key={friend.id} type="button" {...userTarget(friend.id,friend.name)} onClick={() => onOpenDm(friend.id)} className={`lobby-card-action flex w-full min-w-0 items-center gap-3 border-b border-white/10 px-4 py-3.5 text-left last:border-0 hover:bg-ui-raised focus-visible:-outline-offset-2 ${friend.unread ? 'bg-ui-accent/[0.06]' : ''}`}>
                <span className="relative grid size-10 shrink-0 place-items-center rounded-full bg-ui-raised text-xs"><PreviewAvatar userId={friend.id} name={friend.name} initials={initials(friend.name)} /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2"><span className="truncate text-sm font-semibold text-ui-ink">{friend.name}</span>{friend.time && <time aria-hidden="true" dateTime={friend.time} className="shrink-0 text-xs tabular-nums text-ui-muted">{new Date(friend.time).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</time>}</span>
                  {friend.preview && <span data-dm-preview className="mt-1 block truncate text-xs text-ui-secondary">{friend.preview}</span>}
                  {friend.readOnly && <span className="mt-0.5 block text-xs text-ui-muted">Chỉ đọc</span>}
                </span>
                {friend.unread && <span data-dm-unread role="status" aria-label="Có tin mới" className="size-2 shrink-0 rounded-full bg-ui-signal" />}
              </button>)}
            </div>
          </section>
          <aside className="min-w-0 space-y-6 min-[1500px]:contents">
            <section aria-labelledby="recent-channel-title">
              <div className="lobby-section-heading"><h2 id="recent-channel-title"><FolderGit2 aria-hidden="true" />{servers.length ? 'Kênh gần đây' : 'Kênh của bạn'}</h2></div>
              {channelShortcuts.length === 0 && <p className="text-sm leading-relaxed text-ui-muted">Chưa có kênh. Chọn Thêm kênh ở thanh điều hướng để tạo kênh hoặc tham gia bằng liên kết mời.</p>}
              <div data-recent-channels={servers.length ? '' : undefined} className="lobby-list empty:hidden">
                {channelShortcuts.map(server => <article key={server.id} className="border-b border-white/10 last:border-0"><button type="button" aria-label={`Mở kênh ${server.name}${channelCodes.get(server.id) ? ` (${channelCodes.get(server.id)})` : ''}`} onClick={() => onSelectServer(server.id)} className="lobby-card-action flex w-full min-w-0 items-center gap-3 p-3 text-left hover:bg-ui-raised focus-visible:-outline-offset-2">
                  <ChannelMark id={server.id} initials={server.shortName} className="size-9 rounded-lg text-xs" />
                  <span className="min-w-0 flex-1"><span className="block wrap-anywhere text-sm font-semibold">{server.name}</span><span className="mt-0.5 block text-xs text-ui-muted">{server.membersCount} thành viên{channelCodes.get(server.id) ? ` · ${channelCodes.get(server.id)}` : ''}</span></span><ArrowRight aria-hidden="true" className="size-3.5 shrink-0 text-ui-muted" />
                </button></article>)}
              </div>
            </section>
            <section aria-label="Bạn bè trong phòng thoại" className="min-w-0 min-[1500px]:!mt-0">
              <div className="lobby-section-heading"><h2><Headphones aria-hidden="true" />Hoạt động bạn bè</h2></div>
              <div className="lobby-list">
                {!activeVoiceRooms.length && <p className="flex items-center gap-2 p-4 text-sm text-ui-muted"><Headphones className="size-4 shrink-0 text-ui-signal" />Chưa có bạn bè trong phòng thoại.</p>}
                {activeVoiceRooms.map(room => <div key={`${room.serverId}-${room.name}`} className="flex flex-wrap items-center gap-3 border-b border-white/10 p-3.5 last:border-0">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-ui-signal/10 text-ui-signal"><Headphones className="size-4" /></span>
                  <div className="min-w-0 flex-1 basis-24"><p className="truncate text-sm font-semibold">{room.name}</p><div className="my-2 flex flex-wrap gap-1.5">{room.friends.map(friend=><button key={friend.id??friend.name} type="button" {...userTarget(friend.id,friend.name)} aria-label={`Xem hồ sơ ${friend.name}`} title={friend.name} className="relative grid size-7 shrink-0 place-items-center rounded-full bg-ui-raised text-[10px] font-semibold ring-1 ring-ui-edge hover:ring-ui-accent focus-visible:outline-2 focus-visible:outline-ui-accent"><PreviewAvatar userId={friend.id} name={friend.name} initials={initials(friend.name)}/></button>)}</div><p className="mt-0.5 truncate text-xs text-ui-muted">{backend ? backend.data.channels.find(channel => channel.channel_id === room.serverId)?.channel_name : 'Nhóm Đồ Án - UI/UX'}</p></div>
                  <button onClick={() => onQuickJoinVoice(room.serverId, room.name)} aria-label={`Tham gia ${room.name}`} className="workspace-action rounded-lg border border-ui-signal/30 px-2.5 py-1.5 text-xs font-semibold text-ui-signal hover:bg-ui-signal/10">Tham gia</button>
                </div>)}
              </div>
            </section>
          </aside>
        </div>
      </div>
    </main>
  );
};
