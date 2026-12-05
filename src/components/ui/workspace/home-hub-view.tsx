import React, { useState } from "react";
import {
  Plus,
  MessageSquare,
  ArrowRight,
  FolderGit2,
  Headphones,
} from "lucide-react";
import { PreviewAvatar } from "./preview-images";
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
  channelCodes: ReadonlyMap<string, string>;
  onSelectServer: (serverId: string) => void;
  onOpenDm: (friendId?: string) => void;
  onQuickJoinVoice: (serverId: string, roomName: string) => void;
}

export const HomeHubView: React.FC<HomeHubViewProps> = ({
  servers,
  channelCodes,
  onSelectServer,
  onOpenDm,
  onQuickJoinVoice,
}) => {
  const backend = useBackend();
  const [creatingChannel, setCreatingChannel] = useState(false);
  const [channelName, setChannelName] = useState("");
  const [creating, setCreating] = useState(false);
  const activeVoiceRooms = backend ? backend.data.rooms.filter(room => room.type === "VOICE" && backend.data.voice_states.some(state => state.room_id === room.room_id && state.state === "CONNECTED" && backend.data.friends.some(person => person.user_id === state.user_id))).map(room => ({ name: room.room_name, serverId: room.channel_id!, friends: backend.data.voice_states.filter(state => state.room_id === room.room_id && state.state === "CONNECTED").filter(state => backend.data.friends.some(person => person.user_id === state.user_id)).map(state => ({ name: backend.nameOf(state.user_id), init: initials(backend.nameOf(state.user_id)) })) })) : Object.entries(VOICE_ROOMS_DATA).map(([name, room]) => ({
    name,
    serverId: "uiux",
    friends: room.participants.filter(person => ["Thu Hà", "Quốc Bảo", "Minh Anh", "Hoàng Long"].includes(person.name)),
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
    <main className="grid min-h-0 w-full flex-1 auto-rows-max grid-cols-1 content-start overflow-y-auto lg:grid-cols-[minmax(0,1fr)_clamp(18rem,27vw,26rem)] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden">
          <section aria-labelledby="lobby-title" className="min-h-0 min-w-0 px-4 py-5 sm:px-6 lg:overflow-y-auto xl:px-8">
            <h1 id="lobby-title" className="mb-4 text-lg font-bold text-[#f4effa]">Sảnh chờ</h1>
        {backend && backend.data.invitations.filter(invite => invite.invitee_id === backend.data.profile.user_id).map(invite => <div key={invite.invitation_id} className="flex flex-wrap items-center gap-3 rounded-xl border border-[#c8b2f1]/30 bg-[#1c172c] p-4 text-sm"><span className="flex-1">Lời mời vào kênh <strong>{invite.channel_name}</strong></span>{['ACCEPT','DECLINE'].map(decision => <button key={decision} onClick={() => void backend.api.request(`/invitations/${invite.invitation_id}`,'PATCH',{decision}).then(backend.refresh).catch(backend.report)} className="rounded-lg border border-white/15 px-3 py-2">{decision === 'ACCEPT' ? 'Chấp nhận lời mời kênh' : 'Từ chối'}</button>)}</div>)}
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-xs font-bold uppercase tracking-wider text-[#f4effa] flex items-center gap-2">
                    <FolderGit2 className="w-4 h-4 text-[#c8b2f1] shrink-0" />
                    KÊNH TRUY CẬP GẦN ĐÂY ({servers.length})
                  </h2>
                  <p className="text-xs text-[#b7aabe] mt-0.5">
                    Những kênh bạn đã mở gần đây
                  </p>
                </div>

                <button onClick={() => setCreatingChannel(value => !value)} className="workspace-action px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 font-semibold text-[#f4effa] flex items-center gap-1.5 transition">
                  <Plus className="w-3.5 h-3.5 text-[#c8b2f1] shrink-0" />
                  <span>Tạo kênh</span>
                </button>
              </div>

              {backend && creatingChannel && <form onSubmit={async event => { event.preventDefault(); if (creating) return; setCreating(true); try { const value = await backend.api.request<{channel:{channel_id:string}}>('/channels', 'POST', {channel_name:channelName.trim()}); await backend.refresh(); setChannelName(''); setCreatingChannel(false); onSelectServer(value.channel.channel_id); } catch(error) { backend.report(error); } finally { setCreating(false); } }} className="flex flex-wrap items-end gap-3 rounded-xl bg-[#15121d] p-4"><label className="flex-1 text-sm">Tên kênh<input value={channelName} onChange={event => setChannelName(event.target.value)} required maxLength={100} className="mt-2 w-full rounded-xl border border-white/15 bg-[#1c172c] p-3"/></label><button disabled={creating || !channelName.trim()} className="rounded-xl bg-[#c8b2f1] px-4 py-3 text-sm font-semibold text-[#271737] disabled:opacity-50">{creating ? 'Đang tạo…' : 'Lưu kênh'}</button></form>}
              {servers.length === 0 && <p className="rounded-xl bg-[#15121d]/80 p-5 text-sm text-[#b7aabe]">Chưa có kênh truy cập gần đây. Chọn kênh từ thanh điều hướng phía trên.</p>}
               <div data-recent-channels className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-4">
                {servers.map((srv, index) => {
                  const featured = index === 0;
                  const code = channelCodes.get(srv.id);
                  return (
                    <article
                      key={srv.id}
                      className={`group relative isolate flex w-full max-w-[23rem] min-w-0 flex-col justify-between gap-4 overflow-hidden rounded-xl border p-4 transition-colors hover:border-[#c8b2f1]/60 focus-within:border-[#c8b2f1] ${featured ? 'border-[#ad92d8]/40 bg-gradient-to-br from-[#2b203b] to-[#1b1628]' : 'border-white/10 bg-[#1b1724] hover:bg-[#231c32]'}`}
                    >
                      {featured && <span aria-hidden="true" className="pointer-events-none absolute -right-12 -top-12 -z-10 h-28 w-48 -rotate-[24deg] rounded-[50%] border border-[#c8b2f1]/20 shadow-[0_0_0_12px_rgba(200,178,241,0.05)]" />}
                      <button
                        type="button"
                        aria-label={`Mở kênh ${srv.name}${code ? ` (${code})` : ''}`}
                        onClick={() => onSelectServer(srv.id)}
                        className="lobby-card-action absolute inset-0 z-10 rounded-[inherit]"
                      />
                      <div className="flex min-h-5 flex-wrap items-center gap-2 text-xs">
                        {featured && <span className="rounded-full bg-[#c8b2f1]/15 px-2 py-0.5 font-semibold text-[#e4d4ff]">Mở gần nhất</span>}
                        {Boolean(srv.badge) && <span className="rounded-full bg-[#c8b2f1] px-2 py-0.5 font-bold text-[#271737]">{srv.badge} mới</span>}
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3.5">
                          <ChannelMark id={srv.id} initials={srv.shortName} className="size-12 rounded-xl text-sm" />
                          <div className="min-w-0 [overflow-wrap:anywhere]">
                            <h3 className="text-base font-bold text-[#f4effa] group-hover:text-[#e4d4ff]">
                              {srv.name}
                            </h3>
                            {code && <span className="text-xs text-[#c1b3cc]">{code}</span>}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[#b7aabe]">
                          <span>{srv.membersCount} thành viên</span>
                        </div>

                        <span className={`inline-flex items-center gap-1 text-xs font-bold ${featured ? 'rounded-md bg-[#c8b2f1] px-2 py-1 text-[#271737]' : 'text-[#c8b2f1]'}`}>
                          Mở kênh <ArrowRight aria-hidden="true" className="size-3.5 shrink-0" />
                        </span>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>

            {activeVoiceRooms.length === 0 ? (
              <p className="mt-6 flex items-center gap-2 text-sm text-[#b7aabe]"><Headphones aria-hidden="true" className="size-4 shrink-0 text-[#a2d9d3]" />Chưa có bạn bè trong phòng thoại.</p>
            ) : <section aria-label="Bạn bè trong phòng thoại" className="mt-6 border-t border-white/10 pt-5">
              <div className="mb-3 flex items-center gap-2">
                <Headphones className="h-4 w-4 text-[#a2d9d3]" />
                <h2 className="text-sm font-semibold text-[#f4effa]">Bạn bè trong phòng thoại</h2>
                {!backend && <span className="text-xs text-[#b7aabe]">Dữ liệu mẫu</span>}
              </div>
              <div className="space-y-2">
                {activeVoiceRooms.map(room => (
                  <div key={room.name} className="flex flex-wrap items-center gap-3 workspace-corner-card border border-white/10 bg-[#15121d]/70 p-3">
                    <div className="min-w-0 flex-1 basis-36">
                      <p className="truncate text-sm font-semibold text-[#f4effa]">{room.name}</p>
                      <p className="mt-1 truncate text-xs text-[#b7aabe]">{backend ? backend.data.channels.find(channel => channel.channel_id === room.serverId)?.channel_name : 'Nhóm Đồ Án - UI/UX'}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="flex -space-x-2" aria-label={room.friends.map(friend => friend.name).join(", ")}>
                        {room.friends.slice(0, 4).map(friend => (
                          <span key={friend.name} title={friend.name} className="relative block h-9 w-9 rounded-full border-2 border-[#15121d] bg-[#30243f] text-xs text-white">
                            <PreviewAvatar name={friend.name} initials={friend.init} />
                          </span>
                        ))}
                      </div>
                      <span className="whitespace-nowrap text-xs text-[#b7aabe]">{room.friends.length} bạn</span>
                    </div>
                    <button onClick={() => onQuickJoinVoice(room.serverId, room.name)} aria-label={`Tham gia ${room.name}`} className="workspace-action rounded-lg bg-[#a2d9d3] px-4 py-2 text-sm font-semibold text-[#15121d] hover:bg-[#b5e5df]">Tham gia</button>
                  </div>
                ))}
              </div>
            </section>}
          </section>

          <aside aria-labelledby="lobby-dms-title" className="flex min-h-0 min-w-0 flex-col border-t border-white/10 bg-[#1c172c]/70 p-4 sm:p-6 lg:h-full lg:border-l lg:border-t-0">
            <div className="flex min-h-0 flex-1 flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-x-3">
                <div>
                  <h2 id="lobby-dms-title" className="text-xs font-bold uppercase tracking-wider text-[#f4effa] flex items-center gap-2">
                    <MessageSquare className="w-4 h-4 text-[#a2d9d3] shrink-0" />
                    TIN NHẮN GẦN ĐÂY
                  </h2>
                </div>
                <button
                  onClick={() => onOpenDm()}
                  className="workspace-action font-semibold text-[#c8b2f1] hover:underline"
                >
                  Mở tất cả
                </button>
              </div>

              <div className="min-h-0 space-y-2 lg:overflow-y-auto">
                {!recentDms.length && <p className="text-sm text-[#b7aabe]">Chưa có tin nhắn gần đây.</p>}
                {recentDms.map(friend => (
                  <button
                    key={friend.id}
                    type="button"
                    onClick={() => onOpenDm(friend.id)}
                    className={`lobby-card-action flex w-full min-w-0 items-center gap-2 rounded-lg border px-3 py-2.5 text-left transition-colors hover:border-[#c8b2f1]/65 hover:bg-[#3a2c50] ${friend.unread ? 'border-[#c8b2f1]/45 bg-[#332545]' : 'border-[#c8b2f1]/25 bg-[#282035]'}`}
                  >
                    <span className="flex flex-1 items-center gap-3 min-w-0">
                      <span className="w-9 h-9 rounded-full bg-[#261e3a] text-[#c8b2f1] text-xs font-bold grid place-items-center relative shrink-0">
                        <PreviewAvatar name={friend.name} initials={initials(friend.name)} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-sm font-bold text-[#f4effa]">{friend.name}</span>
                          {friend.time && <time aria-hidden="true" dateTime={friend.time} className="shrink-0 text-xs text-[#c5b9d0]">{new Date(friend.time).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</time>}
                        </span>
                        {friend.preview && <span data-dm-preview className="mt-0.5 block truncate text-xs text-[#d9cce6]">{friend.preview}</span>}
                        {(friend.unread || friend.readOnly) && <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          {friend.unread && <span data-dm-unread className="inline-flex items-center gap-1.5 rounded-full bg-[#a2d9d3]/10 px-2 py-0.5 font-semibold text-[#a2d9d3]"><span aria-hidden="true" className="size-1.5 rounded-full bg-current" />Có tin mới</span>}
                          {friend.readOnly && <span className="text-[#b7aabe]">Chỉ đọc</span>}
                        </span>}
                      </span>
                    </span>

                    <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-[#c8b2f1]" />
                  </button>
                ))}
              </div>
            </div>

          </aside>
    </main>
  );
};
