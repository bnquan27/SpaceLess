import React, { useEffect, useRef, useState } from "react";
import {
  Menu,
  Download,
  Eye,
  Send,
  UserPlus,
  Clock,
  X,
  ArrowLeft,
} from "lucide-react";
import { ViewProps } from "./types";
import { ForwardDialog, ReplyBanner, MessageQuote, type ComposeMessage } from './message-context';
import { MessageActions } from "./message-actions";
import { useMessageDraft } from './workspace-drafts';
import { messageRateWarning, type MessageSendLimit } from "@/lib/use-message-send-limit";
import { PreviewAvatar } from "./preview-images";
import { useBackend, useRoomMessages, messageView, messageHistoryKey, initials } from "@/lib/workspace-backend";
import { MessageHistoryStatus } from '@/components/ui/app-status-screen';
import { BackendAttachments, BackendFilePicker } from "./backend-files";
import { ApiError, errorText } from "@/lib/api";
import { DM_CONTENT_LIMIT, dmContentLength, visibleMessageText } from '@/lib/message-format';
import { DmComposerToolbar } from './dm-composer-toolbar';
import { DmRichEditor, type DmEditor } from './dm-rich-editor';
import { DmLinkPreview } from './dm-link-preview';
import { WorkspaceTooltip } from './workspace-tooltip';
import { FormattedMessageText } from './formatted-message-text';
import { MessageReactionsDialog } from './message-reactions-dialog';
import { useScrollAfterSend } from '@/lib/use-scroll-after-send';
import { JumpToLatest, OlderChatMessages } from './chat-history-controls';
import { PendingMessage } from './pending-message';

interface FriendContact {
  id: string;
  init: string;
  name: string;
  username: string;
  status: string;
  online: boolean;
  dot: string;
}

function PresenceDot({ online }: { online: boolean | undefined }) {
  const state = online === undefined ? 'unknown' : online ? 'online' : 'offline';
  const label = online === undefined ? 'Chưa xác định' : online ? 'Đang trực tuyến' : 'Ngoại tuyến';
  return <span className="dm-presence-dot" data-presence={state} role="img" aria-label={label} title={label} />;
}

export const DirectMessageView: React.FC<Pick<ViewProps, 'currentUser'> & {
  friendId?: string;
  onSelectFriend: (id?: string) => void;
  sendLimit: MessageSendLimit;
}> = ({
  sendLimit,
  currentUser,
  friendId,
  onSelectFriend,
}) => {
  const backend = useBackend();
  const contactTitle = useRef<HTMLHeadingElement>(null);
  const conversation = useRef<HTMLElement>(null);
  const [dmFilter, setDmFilter] = useState<
    "all" | "online" | "pending"
  >("all");
  const requestInFlight = useRef(new Set<string>());
  const [busyRequests, setBusyRequests] = useState<Set<string>>(new Set());
  const [requestNotice, setRequestNotice] = useState('');
  const selectedFriendId = friendId ?? '';
  const [forward, setForward] = useState<ComposeMessage | null>(null);
  const composer = useRef<DmEditor>(null);
  const editInput = useRef<DmEditor>(null);
  const [composeStyle, setComposeStyle] = useState<'bold' | 'italic' | 'code' | null>(null);
  const [editStyle, setEditStyle] = useState<'bold' | 'italic' | 'code' | null>(null);
  const [edit, setEdit] = useState<{ id: string; text: string; busy: boolean; error: string } | null>(null);
  const editRequest = useRef<symbol | null>(null);
  const [reactionMessage, setReactionMessage] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailTab, setDetailTab] = useState("Tệp");
  const [messageSearch, setMessageSearch] = useState("");
  const [pinnedMessages, setPinnedMessages] = useState<Record<string, string[]>>({});
  const [addUsernameInput, setAddUsernameInput] = useState("");
  const addDialog = useRef<HTMLDialogElement>(null);
  const addInput = useRef<HTMLInputElement>(null);
  const addTrigger = useRef<HTMLButtonElement>(null);
  const addInFlight = useRef(false);
  const [addingFriend, setAddingFriend] = useState(false);
  const [addError, setAddError] = useState("");

  function openAddFriend(event: React.MouseEvent<HTMLButtonElement>) {
    addTrigger.current = event.currentTarget;
    setAddError("");
    addDialog.current?.showModal();
    addInput.current?.focus();
  }

  // Danh sách bạn bè hiện tại
  const [previewFriends] = useState<FriendContact[]>([
    {
      id: "f1",
      init: "HĐ",
      name: "Hoàng Đạt",
      username: "@hoangdat",
      status: "Đang trực tuyến",
      online: true,
      dot: "var(--ui-signal)",
    },
    {
      id: "f2",
      init: "TH",
      name: "Thu Hà",
      username: "@thuha",
      status: "Đang trực tuyến",
      online: true,
      dot: "var(--ui-signal)",
    },
    {
      id: "f3",
      init: "QB",
      name: "Quốc Bảo",
      username: "@quocbao",
      status: "Đang trực tuyến",
      online: true,
      dot: "var(--ui-signal)",
    },
    {
      id: "f4",
      init: "MA",
      name: "Minh Anh",
      username: "@minhanh",
      status: "Ngoại tuyến (2 giờ trước)",
      online: false,
      dot: "#6b7280",
    },
    {
      id: "f5",
      init: "ĐK",
      name: "Đăng Khoa",
      username: "@dangkhoa",
      status: "Ngoại tuyến",
      online: false,
      dot: "#6b7280",
    },
  ]);

  // Danh sách người mình đã bấm Kết bạn nhưng đang chờ họ phản hồi
  const [previewPendingRequests, setPendingRequests] = useState<
    { id: string; init: string; name: string; username: string; time: string }[]
  >([
    {
      id: "p1",
      init: "TN",
      name: "Tuấn Nghĩa",
      username: "@tuannghia.ui",
      time: "Đã gửi 10 phút trước",
    },
    {
      id: "p2",
      init: "KL",
      name: "Khánh Linh",
      username: "@khanhlinh.design",
      time: "Đã gửi hôm qua",
    },
  ]);

  // Danh sách gợi ý kết bạn trong tab "Thêm bạn"
  const [previewSuggestions] = useState([
    {
      id: "s1",
      init: "VH",
      name: "Việt Hoàng",
      username: "@viethoang.fe",
      mutual: "4 bạn chung",
    },
    {
      id: "s2",
      init: "PL",
      name: "Phương Thảo",
      username: "@phuongthao.ux",
      mutual: "2 bạn chung",
    },
    {
      id: "s3",
      init: "ĐM",
      name: "Đức Mạnh",
      username: "@ducmanh.dev",
      mutual: "Cùng nhóm Đồ Án",
    },
  ]);

  const [messagesByFriend, setMessagesByFriend] = useState<Record<string, {id: number; sender: string; time: string; isMe: boolean; text: string; reply?: import("@/lib/api").MessageContext | null; forwarded?: import("@/lib/api").MessageContext | null; file?: {name: string; size: string}}[]>>({ f1: [
    {
      id: 1,
      sender: "Hoàng Đạt",
      time: "09:40 SA",
      isMe: false,
      text: "Chào Minh! Mình gửi tài liệu tổng hợp giao diện nhé, bạn xem qua rồi phản hồi giúp mình.",
      file: {
        name: "Tai_Lieu_Giao_Dien_v2.pdf",
        size: "2.4 MB",
      },
    },
    {
      id: 2,
      sender: `Bạn (${currentUser})`,
      time: "09:45 SA",
      isMe: true,
      text: "Cảm ơn Đạt nhé! Mình đã nhận được file rồi, giao diện nhìn rất gọn và đẹp.",
    },
    {
      id: 3,
      sender: "Hoàng Đạt",
      time: "09:46 SA",
      isMe: false,
      text: "Khi nào rảnh anh em mình bấm gọi thoại trao đổi nhanh một chút nhé!",
    },
  ] });

  const friendIds = new Set(backend?.data.friends.map(person => person.user_id));
  const friends: FriendContact[] = backend ? [...backend.data.friends.map(person => ({id:person.user_id,init:initials(person.full_name),name:person.full_name,username:`@${person.username}`,status:"Bạn bè",online:backend.friendPresence[person.user_id]?.online === true,dot:""})), ...backend.data.dms.flatMap(room => (room.member_ids || []).filter(id => id !== backend.data.profile.user_id && !friendIds.has(id)).map(id => ({id,init:initials(backend.nameOf(id)),name:backend.nameOf(id),username:"",status:"DM chỉ đọc",online:false,dot:""})))].filter((person,index,all) => all.findIndex(item => item.id === person.id) === index) : previewFriends;
  const pendingRequests = backend ? backend.data.friend_requests.map(request => {
    const outgoing = request.requester_id === backend.data.profile.user_id;
    return { id:request.request_id, init:initials(request.user.full_name), name:request.user.full_name, username:`@${request.user.username}`, outgoing, time:outgoing ? 'Đã gửi · đang chờ phản hồi' : 'Lời mời kết bạn' };
  }) : previewPendingRequests.map(request => ({ ...request, outgoing: true }));
  const updateFriendRequest = async (id: string, decision: 'ACCEPT' | 'DECLINE' | 'CANCEL') => {
    if (!backend) { setPendingRequests(previous => previous.filter(request => request.id !== id)); return; }
    if (requestInFlight.current.has(id)) return;
    requestInFlight.current.add(id);
    setBusyRequests(new Set(requestInFlight.current));
    setRequestNotice('');
    try {
      const path = `/friends/requests/${id}`;
      if (decision === 'CANCEL') await backend.api.request(path, 'DELETE');
      else await backend.api.request(path, 'PATCH', { decision });
      await backend.refresh();
    } catch (error) {
      if (error instanceof ApiError && [404, 409].includes(error.status)) {
        await backend.refresh();
        setRequestNotice('Lời mời có thể đã thay đổi hoặc không còn chờ xử lý.');
      } else if (decision === 'CANCEL' && error instanceof ApiError && error.status === 405) {
        setRequestNotice('Máy chủ chưa hỗ trợ hủy lời mời.');
      } else backend.report(error);
    } finally {
      requestInFlight.current.delete(id);
      setBusyRequests(new Set(requestInFlight.current));
    }
  };
  const suggestions = backend ? [] : previewSuggestions;
  const activeFriend = friends.find(f => f.id === selectedFriendId) || { id:"", name:"Chọn một người bạn", init:"", username:"", status:"", online:false, dot:"var(--ui-muted)" };
  const dmRoom = backend?.data.dms.find(room => room.member_ids?.includes(activeFriend.id));
  const conversationId = backend ? dmRoom?.room_id : activeFriend.id;
  const draftKey = conversationId ? `dm:${conversationId}` : undefined;
  const { draft: { text: dmInput, files, reply }, updateDraft, clearDraft } = useMessageDraft(draftKey);
  const live = useRoomMessages(dmRoom?.room_id);
  const locked = !!backend && (!dmRoom || dmRoom.is_read_only || !backend.connected || live.loading || !!live.error);
  const composerDisabled = locked;
  const overLimit = dmContentLength(dmInput) > DM_CONTENT_LIMIT;
  useEffect(() => {
    setForward(null); setEdit(null); setReactionMessage(null); setMessageSearch('');
    editRequest.current = null;
  }, [activeFriend.id]);
  useEffect(() => {
    if (dmRoom?.is_read_only || (backend && !backend.connected)) {
      setForward(null); setEdit(null); editRequest.current = null;
    }
  }, [dmRoom?.is_read_only, backend?.connected]);
  const editingId = edit?.id;
  useEffect(() => { if (editingId) editInput.current?.focus(); }, [editingId]);
  useEffect(() => {
    if (friendId && !activeFriend.id) onSelectFriend(undefined);
  }, [friendId, activeFriend.id, onSelectFriend]);
  useEffect(() => {
    if (!backend || !activeFriend.id || dmRoom || !backend.data.friends.some(person => person.user_id === activeFriend.id)) return;
    let active = true;
    void backend.api.request('/dms', 'POST', {target_user_id:activeFriend.id}).then(() => { if (active) return backend.refresh(); }).catch(backend.report);
    return () => { active = false; };
  }, [backend?.api, activeFriend.id, dmRoom?.room_id]);
  const dmMessages = backend ? live.items.map(item => messageView(item, backend)) : messagesByFriend[selectedFriendId] || [];
  const searchTerm = messageSearch.trim().toLocaleLowerCase('vi');
  const matchesSearch = (text: string) => visibleMessageText(text).toLocaleLowerCase('vi').includes(searchTerm);
  const visibleMessages = dmMessages.filter(message => matchesSearch(message.text));
  const rawMessages = new Map(live.items.map(item => [item.message_id, item]));
  const historyKey = (id: string | number) => {
    const raw = rawMessages.get(String(id));
    return raw?.client_id && raw.sender_id === backend?.data.profile.user_id ? messageHistoryKey(raw.client_id) : String(id);
  };
  const pendingMessages = live.pending.filter(row => matchesSearch(row.content));
  const historyRows = [...visibleMessages.map(message => ({ id: historyKey(message.id) })), ...pendingMessages.map(row => ({ id: messageHistoryKey(row.id) }))];
  const chatHistory = useScrollAfterSend(dmRoom?.room_id ?? activeFriend.id, historyRows, {
    ...live, ready: !backend || live.ready, filtered: !!searchTerm,
    autoOlder: live.hasMore && !live.olderError ? live.older : undefined,
  });
  const { history, scrollAfterSend } = chatHistory;
  const peerRead = live.readState[activeFriend.id];
  const seenId = peerRead && peerRead !== '0' ? live.items.filter(item => BigInt(item.room_sequence) <= BigInt(peerRead)).at(-1)?.message_id : undefined;
  const presenceKnown = !backend || (backend.connected && backend.data.friends.every(person => backend.friendPresence[person.user_id] !== undefined));
  const onlineCount = friends.filter(friend => friend.online).length;
  const detailFiles = live.items.flatMap(message => message.attachments).filter(file => detailTab === 'Tệp' || /^(image|video)\//i.test(file.mime_type ?? ''));

  async function saveEdit(event: React.FormEvent) {
    event.preventDefault();
    if (!edit || locked || editRequest.current) return;
    const original = rawMessages.get(edit.id);
    if (!original || (!edit.text.trim() && !original.attachments.length) || dmContentLength(edit.text) > DM_CONTENT_LIMIT) return;
    const request = Symbol();
    editRequest.current = request;
    setEdit({ ...edit, busy: true, error: '' });
    try {
      await live.edit(edit.id, edit.text);
      if (editRequest.current === request) { setEdit(null); composer.current?.focus(); }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) backend?.report(error);
      if (editRequest.current === request) setEdit({ ...edit, busy: false, error: errorText(error) });
    } finally { if (editRequest.current === request) editRequest.current = null; }
  }


  const displayedFriends =
    dmFilter === "online" ? friends.filter((f) => f.online && (!backend || backend.connected)) : friends;

  const handleSendDm = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (composerDisabled || overLimit || (!dmInput.trim() && !files.length)) return;
    if (backend) {
      if (!dmRoom) return;
      const sent = live.send(dmInput, files, reply ? { message_id: String(reply.id), room_id: dmRoom.room_id, sender_name: reply.sender, text: reply.text, has_attachments: !!reply.file } : undefined);
      if (sent) {
        clearDraft();
        if (!matchesSearch(dmInput)) setMessageSearch('');
        scrollAfterSend(messageHistoryKey(sent));
      }
      return;
    }
    if (!dmInput.trim() || !sendLimit.trySend()) return;
    const id = Date.now();
    setMessagesByFriend(previous => ({ ...previous, [selectedFriendId]: [
      ...(previous[selectedFriendId] || []),
      {
        id,
        sender: `Bạn (${currentUser})`,
        time: "Vừa xong",
        isMe: true,
        text: dmInput,
        reply: reply ? {message_id:String(reply.id),room_id:'preview',sender_name:reply.sender,text:reply.text} : undefined,
      },
    ] }));
    clearDraft();
    if (!matchesSearch(dmInput)) setMessageSearch('');
    scrollAfterSend(id);
  };

  const handleSendFriendRequest = (person: {
    id: string;
    init: string;
    name: string;
    username: string;
  }) => {
    if (pendingRequests.some((p) => p.username === person.username)) return;
    setPendingRequests((prev) => [
      {
        id: `p_${Date.now()}`,
        init: person.init,
        name: person.name,
        username: person.username,
        time: "Vừa gửi lời mời",
      },
      ...prev,
    ]);
  };

  const handleAddByInput = async (e: React.FormEvent) => {
    e.preventDefault();
    if (addInFlight.current || !addUsernameInput.trim()) return;
    setAddError("");
    const raw = addUsernameInput.trim();
    if (backend) {
      addInFlight.current = true;
      setAddingFriend(true);
      try {
        const result = await backend.api.request<{items:{user_id:string;username:string}[]}>(`/users/search?q=${encodeURIComponent(raw.replace(/^@/,''))}&limit=50`);
        const person = result.items.find(person => person.username.toLocaleLowerCase() === raw.replace(/^@/,'').toLocaleLowerCase());
        if (!person) throw new Error("Không tìm thấy tên đăng nhập chính xác. Vui lòng kiểm tra lại.");
        await backend.api.request('/friends/requests','POST',{target_user_id:person.user_id});
        void backend.refresh();
        setAddUsernameInput('');
        setDmFilter('pending');
        addDialog.current?.close();
      } catch(error) {
        if (error instanceof ApiError && error.status === 401) backend.report(error);
        else setAddError(errorText(error));
      } finally {
        addInFlight.current = false;
        setAddingFriend(false);
      }
      return;
    }
    const initials = raw.slice(0, 2).toUpperCase();
    setPendingRequests((prev) => [
      {
        id: `p_${Date.now()}`,
        init: initials,
        name: raw,
        username: raw.startsWith("@")
          ? raw
          : `@${raw.toLowerCase().replace(/\s+/g, "")}`,
        time: "Vừa gửi lời mời",
      },
      ...prev,
    ]);
    setAddUsernameInput("");
    setDmFilter("pending");
    addDialog.current?.close();
  };

  return (
    <div id="workspace-main" tabIndex={-1} className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
      {forward && !locked && <ForwardDialog formatted message={forward} sourceRoom={dmRoom?.room_id} onClose={() => setForward(null)} previewTargets={friends.map(friend => ({id:friend.id,name:friend.name,detail:friend.username,friend:true}))} onPreviewSend={(target, message, note) => setMessagesByFriend(previous => ({...previous,[target]:[...(previous[target] || []),{id:Date.now(),sender:currentUser,isMe:true,time:'Vừa xong',text:note,forwarded:message.forwarded || {message_id:String(message.id),room_id:'preview',sender_name:message.sender,text:message.text}}]}))}/>}
      {backend && dmRoom && reactionMessage && rawMessages.has(reactionMessage) && <MessageReactionsDialog key={`${dmRoom.room_id}:${reactionMessage}`} api={backend.api} room={dmRoom.room_id} message={reactionMessage} onClose={() => setReactionMessage(null)}/>}
      {/* Cột Danh bạ & Bộ lọc bên trái */}
      <aside aria-label="Danh bạ" className={`w-full min-h-0 sm:w-60 lg:w-76 bg-ui-chrome sm:border-r border-white/10 p-3 sm:p-4 sm:flex flex-col sm:shrink-0 ${activeFriend.id ? 'max-sm:hidden' : 'flex max-sm:flex-1'}`}>
        <div className="space-y-4 flex-1 overflow-y-auto p-1">
          <div className="flex items-center justify-between">
            <h1 ref={contactTitle} tabIndex={-1} className="text-lg font-semibold sm:hidden">Bạn bè & Tin nhắn</h1>
            <span className="hidden text-sm font-semibold sm:inline">Danh bạ</span>
            <span className="text-xs px-2 py-0.5 rounded-full bg-ui-signal/15 text-ui-signal font-semibold">
              {backend ? "Bạn bè" : `${friends.filter((f) => f.online).length} trực tuyến`}
            </span>
          </div>

          {/* 4 Nút Tab: Tất cả | Trực tuyến | Chờ phản hồi | Thêm bạn */}
          <div className="grid grid-cols-2 gap-1.5 bg-ui-panel p-1.5 rounded-xl border border-white/10 text-xs">
            <button
              onClick={() => setDmFilter("all")}
              aria-pressed={dmFilter === "all"}
              className={`workspace-action py-1.5 rounded-lg font-semibold transition ${
                dmFilter === "all"
                  ? "bg-ui-accent text-ui-accent-ink"
                  : "text-ui-muted hover:text-ui-ink"
              }`}
            >
              Tất cả ({friends.length})
            </button>
            <button
              onClick={() => setDmFilter("online")}
              aria-pressed={dmFilter === "online"}
              className={`workspace-action py-1.5 rounded-lg font-semibold transition ${
                dmFilter === "online"
                  ? "bg-ui-accent text-ui-accent-ink"
                  : "text-ui-muted hover:text-ui-ink"
              }`}
            >
              {presenceKnown ? `Trực tuyến (${onlineCount})` : 'Trực tuyến'}
            </button>
            <button
              onClick={() => setDmFilter("pending")}
              aria-pressed={dmFilter === "pending"}
              className={`workspace-action py-1.5 rounded-lg font-semibold transition flex items-center justify-center gap-1 ${
                dmFilter === "pending"
                  ? "bg-ui-accent text-ui-accent-ink"
                  : "text-ui-muted hover:text-ui-ink"
              }`}
            >
              <span>Chờ phản hồi</span>
              {pendingRequests.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-ui-signal text-ui-canvas text-xs font-bold">
                  {pendingRequests.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={openAddFriend}
              aria-haspopup="dialog"
              className="workspace-action py-1.5 rounded-lg font-bold transition flex items-center justify-center gap-1 text-ui-signal hover:bg-white/5"
            >
              <UserPlus className="w-3 h-3 shrink-0" />
              <span>Thêm bạn</span>
            </button>
          </div>

          {/* NỘI DUNG TỪNG TAB */}
          {(dmFilter === "all" || dmFilter === "online") && (
            <div className="space-y-2 pt-1">
              {dmFilter === 'online' && (!presenceKnown || !displayedFriends.length) && <p className="px-2 text-xs text-ui-muted" role="status">{!presenceKnown ? 'Đang đồng bộ trạng thái trực tuyến…' : 'Không có bạn bè trực tuyến.'}</p>}
              {displayedFriends.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    onSelectFriend(f.id);
                    setMessageSearch("");
                    if (window.matchMedia('(max-width: 639px)').matches) requestAnimationFrame(() => conversation.current?.focus());
                  }}
                  aria-pressed={selectedFriendId === f.id}
                  className={`w-full text-left p-3 workspace-corner-card border transition flex items-center justify-between ${
                    selectedFriendId === f.id
                      ? "bg-ui-panel border-ui-accent/50 shadow-md"
                      : "border-transparent hover:bg-white/5"
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <span className="w-9 h-9 rounded-full bg-ui-raised text-ui-accent text-xs font-bold grid place-items-center relative shrink-0">
                      <PreviewAvatar name={f.name} initials={f.init} />
                      {backend ? friendIds.has(f.id) && <PresenceDot online={backend.friendPresence[f.id]?.online} /> : <span
                        className="w-2.5 h-2.5 rounded-full border-2 border-ui-chrome absolute -bottom-0.5 -right-0.5"
                        style={{ backgroundColor: f.dot }}
                      />}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-ui-ink truncate">
                        {f.name}
                      </span>
                      <span className="block text-xs text-ui-muted truncate mt-0.5">
                        {f.status}
                      </span>
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* TAB: CHỜ PHẢN HỒI */}
          {dmFilter === "pending" && (
            <div className="space-y-2.5 pt-1">
              <div className="text-xs font-bold uppercase tracking-wider text-ui-muted px-1">
                LỜI MỜI KẾT BẠN ({pendingRequests.length})
              </div>
              {requestNotice && <p className="text-xs text-ui-ink" role="status">{requestNotice}</p>}
              {pendingRequests.length === 0 ? (
                <p className="text-xs text-ui-muted p-3 rounded-xl bg-ui-panel/50">
                  Chưa có lời mời kết bạn nào đang chờ phản hồi.
                </p>
              ) : (
                ([false, true] as const).map(outgoing => {
                  const requests = pendingRequests.filter(req => req.outgoing === outgoing);
                  if (!requests.length) return null;
                  const heading = outgoing ? 'Đã gửi' : 'Đã nhận';
                  return <section key={heading} aria-label={heading} className="space-y-2">
                    <h3 className="px-1 text-xs font-semibold text-ui-secondary">{heading}</h3>
                    {requests.map((req) => (
                  <div
                    key={req.id}
                    aria-busy={busyRequests.has(req.id)}
                    className="p-3 workspace-corner-card bg-ui-panel/80 border border-white/10 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="relative w-9 h-9 rounded-full bg-ui-raised text-ui-accent text-xs font-bold grid place-items-center shrink-0">
                        <PreviewAvatar name={req.name} initials={req.init} />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-ui-ink truncate">
                          {req.name}
                        </div>
                        <div className="text-xs text-ui-signal flex items-center gap-1 mt-0.5">
                          <Clock className="w-3 h-3 shrink-0" />
                          <span className="truncate" title={req.username}>{req.time}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {!outgoing && <button type="button" disabled={busyRequests.has(req.id)} onClick={() => void updateFriendRequest(req.id, 'ACCEPT')} className="workspace-corner-control min-h-8 bg-ui-accent px-2 text-xs font-bold text-ui-accent-ink disabled:opacity-50">Chấp nhận</button>}
                      <button type="button" disabled={busyRequests.has(req.id)} onClick={() => void updateFriendRequest(req.id, outgoing ? 'CANCEL' : 'DECLINE')} className="workspace-corner-control min-h-8 bg-white/5 px-2 text-xs font-semibold text-ui-ink hover:bg-red-500/20 disabled:opacity-50">{outgoing ? 'Hủy lời mời' : 'Từ chối'}</button>
                    </div>
                  </div>
                    ))}
                  </section>;
                })
              )}
            </div>
          )}

        </div>
      </aside>

      <dialog ref={addDialog} aria-labelledby="dm-add-title" onClose={() => addTrigger.current?.focus()} onCancel={event => { if (addInFlight.current) event.preventDefault(); }} className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto workspace-corner-dialog border border-white/15 bg-ui-panel p-5 text-ui-ink shadow-xl backdrop:bg-black/65 sm:p-6">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id="dm-add-title" className="text-lg font-bold">Thêm bạn</h2>
      <WorkspaceTooltip label="Đóng"><button type="button" aria-label="Đóng" disabled={addingFriend} onClick={() => addDialog.current?.close()} className="workspace-icon-button rounded-lg hover:bg-white/10"><X size={18} /></button></WorkspaceTooltip>
        </div>
        <div className="space-y-4">
              <form onSubmit={handleAddByInput} className="space-y-2">
                <label htmlFor="dm-add-contact" className="block text-xs font-bold uppercase tracking-wider text-ui-muted">
                  {backend ? "TÊN ĐĂNG NHẬP CỦA BẠN BÈ" : "NHẬP TÊN HOẶC ID NGƯỜI DÙNG"}
                </label>
                <div className="flex gap-1.5">
                  <input
                    id="dm-add-contact"
                    ref={addInput}
                    type="text"
                    required
                    disabled={addingFriend}
                    value={addUsernameInput}
                    onChange={(e) => { setAddUsernameInput(e.target.value); setAddError(""); }}
                    placeholder={backend ? "Nhập tên đăng nhập của bạn bè" : "VD: Minh Khoa hoặc @minhkhoa"}
                    className="flex-1 min-w-0 bg-ui-panel border border-white/10 workspace-corner-control px-3 py-2 text-sm text-ui-ink placeholder-ui-muted focus:border-ui-accent"
                  />
                  <button
                    type="submit"
                     disabled={addingFriend}
                     className="px-3 py-2 workspace-corner-control bg-ui-accent text-ui-accent-ink text-xs font-bold shrink-0"
                  >
                    {addingFriend ? "Đang gửi…" : "Kết bạn"}
                  </button>
                </div>
                {addError && <p role="alert" className="text-sm text-[#ffa8b5]">{addError}</p>}
              </form>

              {suggestions.length > 0 && <div className="space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-ui-muted">
                  GỢI Ý KẾT BẠN
                </div>
                {suggestions.map((sug) => {
                  const isSent = pendingRequests.some(
                    (p) => p.username === sug.username,
                  );
                  return (
                    <div
                      key={sug.id}
                      className="p-3 rounded-xl bg-ui-panel/70 border border-white/10 flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="relative w-8 h-8 rounded-full bg-ui-raised text-ui-accent text-xs font-bold grid place-items-center shrink-0">
                          <PreviewAvatar name={sug.name} initials={sug.init} />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-ui-ink truncate">
                            {sug.name}
                          </div>
                          <div className="text-xs text-ui-muted truncate">
                            {sug.mutual}
                          </div>
                        </div>
                      </div>

                      <button
                        onClick={() => handleSendFriendRequest(sug)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition shrink-0 ${
                          isSent
                            ? "bg-ui-signal/20 text-ui-signal"
                            : "bg-ui-accent text-ui-accent-ink hover:bg-ui-accent-hover"
                        }`}
                      >
                        {isSent ? "Chờ phản hồi" : "+ Kết bạn"}
                      </button>
                    </div>
                  );
                })}
              </div>}
        </div>
      </dialog>

      {/* Khu vực Trò chuyện 1-1 */}
      <main ref={conversation} tabIndex={-1} aria-label="Tin nhắn trực tiếp" className={`flex-1 min-w-0 min-h-0 flex flex-col bg-ui-canvas overflow-hidden ${activeFriend.id ? '' : 'max-sm:hidden'}`}>
        {!activeFriend.id ? <section aria-labelledby="dm-empty-title" className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 flex flex-col">
          <div className="m-auto flex max-w-sm flex-col items-center gap-3 text-center">
            <span className="grid size-12 place-items-center rounded-2xl bg-ui-raised text-ui-accent"><UserPlus size={23} aria-hidden="true" /></span>
            <h1 id="dm-empty-title" className="text-xl font-bold">{friends.length ? 'Bạn bè & Tin nhắn' : 'Bạn chưa có bạn bè'}</h1>
            <p className="text-sm leading-relaxed text-ui-muted">{friends.length ? 'Chọn một người ở danh sách để mở cuộc trò chuyện.' : 'Nhập tên đăng nhập của người bạn muốn kết nối để gửi lời mời kết bạn.'}</p>
            {!friends.length && <button type="button" aria-haspopup="dialog" onClick={openAddFriend} className="workspace-action mt-1 rounded-xl bg-ui-accent px-5 font-bold text-ui-accent-ink hover:bg-ui-accent-hover">Thêm bạn</button>}
          </div>
        </section> : <>
        <header className="workspace-conversation-header min-h-15 px-3 lg:px-6 py-2 border-b border-white/10 flex gap-2 items-center justify-between shrink-0">
          <div className="flex min-w-0 items-center gap-3.5">
            <button type="button" aria-label="Về danh bạ" className="workspace-icon-button dm-back rounded-lg hover:bg-white/10 sm:hidden" onClick={() => {
              onSelectFriend(undefined);
              requestAnimationFrame(() => contactTitle.current?.focus());
            }}><ArrowLeft size={19} aria-hidden="true" /></button>
            <div className="relative w-9 h-9 shrink-0 rounded-full bg-ui-raised border border-ui-accent/40 text-ui-accent text-xs font-bold grid place-items-center">
              <PreviewAvatar name={activeFriend.name} initials={activeFriend.init} />
              {backend ? friendIds.has(activeFriend.id) && <PresenceDot online={backend.friendPresence[activeFriend.id]?.online} /> : <PresenceDot online={undefined} />}
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold">
                <h1 className="truncate" title={activeFriend.name}>{activeFriend.name}</h1>
                <span className="block truncate text-xs font-normal text-ui-muted">
                  {activeFriend.username}
                </span>
              </div>
            </div>
          </div>

          <div className="relative">
            <WorkspaceTooltip label="Thông tin hội thoại"><button aria-label="Thông tin hội thoại" aria-expanded={detailsOpen} onClick={() => setDetailsOpen(!detailsOpen)} className="workspace-icon-button rounded-lg bg-ui-raised hover:bg-ui-raised"><Menu size={19}/></button></WorkspaceTooltip>
            {detailsOpen && <div className="absolute right-0 top-full z-30 mt-2 w-72 max-w-[90vw] workspace-corner-card border border-white/15 bg-ui-panel p-3 shadow-xl">
              <div className="flex flex-wrap gap-1">{['Tệp', 'Phương tiện', 'Tìm tin nhắn', ...(!backend ? ['Tin nhắn đã ghim'] : [])].map(tab => <button key={tab} aria-pressed={detailTab === tab} onClick={() => { setDetailTab(tab); if (tab !== 'Tìm tin nhắn') setMessageSearch(''); }} className={`rounded-lg px-2 py-2 text-xs ${detailTab===tab ? "bg-ui-accent text-ui-accent-ink" : "hover:bg-white/10"}`}>{tab}</button>)}</div>
              {detailTab === 'Tìm tin nhắn' ? <label className="mt-3 block text-xs">Tìm trong tin nhắn đã tải<input value={messageSearch} onChange={e=>setMessageSearch(e.target.value)} className="mt-2 w-full rounded-lg border border-white/15 bg-ui-canvas p-2 text-sm" placeholder="Nhập nội dung"/></label>
                : backend ? <div className="mt-3 max-h-48 overflow-y-auto text-sm text-ui-secondary">{detailFiles.length ? <BackendAttachments attachments={detailFiles}/> : <p>Chưa có {detailTab === 'Tệp' ? 'tệp đính kèm' : 'phương tiện'} trong tin nhắn đã tải.</p>}</div>
                : detailTab === 'Tin nhắn đã ghim' ? <div className="mt-3 space-y-2 text-sm text-ui-secondary">{(pinnedMessages[selectedFriendId] || []).length ? pinnedMessages[selectedFriendId].map(text => <p key={text} className="rounded-lg bg-ui-canvas p-2">{text}</p>) : <p>Chưa có tin nhắn đã ghim.</p>}</div>
                : detailTab === 'Tệp' ? <div className="mt-3 space-y-2 text-sm text-ui-secondary">{dmMessages.filter(message => message.file).map(message => <p key={message.id} className="rounded-lg bg-ui-canvas p-2">{message.file?.name} · {message.file?.size}</p>)}</div>
                : <p className="mt-4 text-sm text-ui-muted">Chưa có phương tiện trong bản xem thử.</p>}
            </div>}
          </div>
        </header>

        {/* Lịch sử Tin nhắn 1-1 */}
        <div ref={history} data-chat-history tabIndex={0} role="region" aria-label="Lịch sử tin nhắn" onScroll={chatHistory.onScroll} className="flex-1 min-h-0 overflow-y-auto [overflow-anchor:none] px-4 lg:px-8 py-4 sm:py-6">
          <div className="mx-auto max-w-3xl space-y-2">
            {backend && <MessageHistoryStatus {...live} />}
            {backend && dmRoom?.is_read_only && <p role="status" className="rounded-xl bg-ui-raised p-3 text-sm text-ui-accent">DM đang ở chế độ chỉ đọc. Cần kết bạn để tiếp tục nhắn tin.</p>}
            {backend && live.hasMore && !searchTerm && <OlderChatMessages loading={live.loadingOlder} error={live.olderError} onLoad={() => void live.older()} />}
            {visibleMessages.map((dm) => {
              const raw = rawMessages.get(String(dm.id));
              const editing = edit?.id === dm.id ? edit : null;
              return (
              <MessageActions
                key={`${draftKey}:${dm.id}`}
                messageId={String(dm.id)}
                historyId={historyKey(dm.id)}
                sender={dm.sender}
                timestamp={dm.time}
                edited={!!raw?.time_edited}
                isMe={dm.isMe}
                onDelete={() => { if (backend) return live.remove(String(dm.id)); setMessagesByFriend(previous => ({ ...previous, [selectedFriendId]: (previous[selectedFriendId] || []).filter(message => message.id !== dm.id) })); setPinnedMessages(previous => ({ ...previous, [selectedFriendId]: (previous[selectedFriendId] || []).filter(text => text !== dm.text) })); }}
                onReaction={backend ? emoji => live.react(String(dm.id), emoji) : undefined}
                reactionCounts={raw?.reaction_counts}
                myReaction={raw?.my_reaction}
                readOnly={locked}
                liveDm={!!backend}
                hasAttachments={!!raw?.attachments.length}
                onEdit={raw && dm.isMe ? () => { editRequest.current = null; setEdit({ id: raw.message_id, text: raw.content, busy: false, error: '' }); } : undefined}
                onViewReactions={raw && Object.keys(raw.reaction_counts).length ? () => setReactionMessage(raw.message_id) : undefined}
                text={dm.text} onReply={() => { updateDraft({ reply: dm }); composer.current?.focus(); }} onForward={raw?.attachments.length ? undefined : () => setForward(dm)} onPin={(text, pinned) => setPinnedMessages(previous => ({ ...previous, [selectedFriendId]: pinned ? [...(previous[selectedFriendId] || []), text] : (previous[selectedFriendId] || []).filter(item => item !== text) }))}
              >
                <div
                  className={`workspace-message-bubble w-fit max-w-full lg:max-w-xl p-4 workspace-corner-card text-sm leading-relaxed wrap-anywhere ${
                    dm.isMe
                      ? "workspace-outbound-bubble rounded-br-none"
                      : "bg-ui-panel border border-white/10 text-ui-ink rounded-bl-none"
                  }`}
                >
                  <MessageQuote context={dm.reply} formatted/>
                  <MessageQuote context={dm.forwarded} formatted forwarded/>
                  {editing && !dmRoom?.is_read_only ? <form onSubmit={saveEdit} className="min-w-0 space-y-2">
                    <p className="block text-xs font-bold">Sửa tin nhắn</p>
                    <div className="rounded-md bg-ui-panel px-1 text-ui-ink"><DmComposerToolbar key={editing.id} input={editInput} disabled={locked || editing.busy} active={editStyle}/></div>
                    <DmRichEditor key={editing.id} editorRef={editInput} label="Sửa tin nhắn" disabled={locked || editing.busy} value={editing.text} onStyle={setEditStyle} onChange={text => setEdit({ ...editing, text, error: '' })} className="min-h-18 w-full min-w-0 rounded-md border border-current/30 bg-white/10 p-2"/>
                    <DmLinkPreview content={editing.text} draft/>
                    {(editing.error || dmContentLength(editing.text) > DM_CONTENT_LIMIT) && <p role="alert">{editing.error || 'Tin nhắn vượt quá 4.000 ký tự.'}</p>}
                    <div className="flex flex-wrap gap-2"><button type="submit" disabled={locked || editing.busy || dmContentLength(editing.text) > DM_CONTENT_LIMIT || (!editing.text.trim() && !raw?.attachments.length)} className="workspace-action rounded-md bg-ui-accent-ink px-3 text-ui-ink disabled:opacity-50">{editing.busy ? 'Đang lưu…' : 'Lưu'}</button><button type="button" disabled={editing.busy} onClick={() => { setEdit(null); composer.current?.focus(); }} className="workspace-action rounded-md border border-current/30 px-3">Hủy</button></div>
                  </form> : <><span className="workspace-message-text whitespace-pre-wrap"><FormattedMessageText text={dm.text}/></span><DmLinkPreview content={dm.text}/></>}
                  {!!raw?.attachments.length && <BackendAttachments attachments={raw.attachments}/>}

                  {!backend && dm.file && (
                    <div className="mt-3 p-3 rounded-xl bg-ui-canvas border border-white/10 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold text-ui-ink">
                          {dm.file.name}
                        </div>
                        <div className="text-xs text-ui-signal mt-0.5">
                          {dm.file.size}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs flex items-center gap-1 text-ui-ink">
                          <Eye size={12} /> Xem
                        </button>
                        <button aria-label="Tải tệp đính kèm" className="workspace-icon-button rounded-lg bg-ui-accent/20 text-ui-accent">
                          <Download size={13} />
                        </button>
                      </div>
                    </div>
                  )}


                </div>
                {(dm.isMe || seenId === dm.id) && (
                  <span className="text-xs text-ui-signal mt-1">
                    {seenId === dm.id ? '✓ Đã xem' : '✓ Đã gửi'}
                  </span>
                )}
              </MessageActions>
            ); })}
            {pendingMessages.map(row => <PendingMessage key={row.id} row={row} sender={currentUser} onRetry={() => { live.retrySend(row.id); scrollAfterSend(messageHistoryKey(row.id)); }} onDiscard={() => live.discardSend(row.id)} />)}
          </div>
        </div>

        {chatHistory.showJump && <JumpToLatest hasNew={chatHistory.hasNew} onJump={() => { setMessageSearch(''); live.showLatest(); chatHistory.jumpToLatest(); }} />}
        {/* Khung Nhập tin nhắn 1-1 (Đã bỏ chữ P2P Stream) */}
        <form
          onSubmit={handleSendDm}
          className="px-3 lg:px-8 py-2 sm:py-4 border-t border-white/10 bg-ui-chrome shrink-0"
        >
          <div className="max-w-3xl mx-auto workspace-corner-panel bg-ui-panel border border-white/15 p-3 space-y-2 shadow-lg">
            {reply && <ReplyBanner formatted message={reply} onCancel={() => { updateDraft({ reply: null }); composer.current?.focus(); }}/>}
            <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs text-ui-muted">
              <DmComposerToolbar key={draftKey} input={composer} disabled={composerDisabled} active={composeStyle}/>
            </div>

            <DmRichEditor
              key={draftKey}
              disabled={composerDisabled}
              editorRef={composer}
              value={dmInput}
              label={`Nhắn tin riêng cho ${activeFriend.name}`}
              onChange={text => updateDraft({ text })}
              onStyle={setComposeStyle}
              onSend={() => void handleSendDm()}
              invalid={overLimit}
              placeholder={reply ? `Nhắn @${reply.sender}` : `Nhắn tin riêng cho ${activeFriend.name}...`}
              className="w-full bg-ui-canvas/80 border border-white/10 workspace-corner-control px-4 py-2.5 text-sm text-ui-ink placeholder-ui-muted focus:border-ui-accent transition"
            />
            {!composerDisabled && <DmLinkPreview key={`preview-${activeFriend.id}`} content={dmInput} draft/>}
            {overLimit && <p id="dm-length-error" role="alert" className="text-xs text-[#ffa8b5]">Tin nhắn vượt quá 4.000 ký tự.</p>}

            {!backend && sendLimit.blocked && (
              <p role="alert" className="text-xs font-semibold text-[#ffc5b5]">
                {messageRateWarning}
              </p>
            )}
            <div className="flex items-center justify-between pt-1">
              <div className="flex items-center gap-2.5">
                {backend && <BackendFilePicker files={files} onChange={files => updateDraft({ files })} disabled={composerDisabled}/>}
              </div>
              <button
                type="submit"
                disabled={composerDisabled || overLimit || (!dmInput.trim() && !files.length) || (!backend && sendLimit.blocked)}
                className="workspace-action px-4 py-2 workspace-corner-control bg-ui-accent hover:bg-ui-accent-hover text-ui-accent-ink font-bold flex items-center gap-1.5 shadow transition disabled:opacity-50"
              >
                Gửi <Send size={13} />
              </button>
            </div>
          </div>
        </form>
        </>}
      </main>
    </div>
  );
};
