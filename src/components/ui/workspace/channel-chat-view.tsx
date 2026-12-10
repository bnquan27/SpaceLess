import React, { useEffect, useRef, useState } from "react";
import { ForwardDialog, MessageQuote, type ComposeMessage } from './message-context';
import { MessageActions } from "./message-actions";
import {
  FolderGit2,
  Download,
  Hash,
} from "lucide-react";
import { ViewProps } from "./types";
import { useBackend, useRoomMessages, messageView, messageHistoryKey } from "@/lib/workspace-backend";
import { MessageHistoryStatus } from '@/components/ui/app-status-screen';
import { BackendAttachments } from "./backend-files";
import { DmLinkPreview } from "./dm-link-preview";
import { FormattedMessageText } from "./formatted-message-text";
import { useScrollAfterSend } from '@/lib/use-scroll-after-send';
import { JumpToLatest, OlderChatMessages } from './chat-history-controls';
import { messageRateWarning, type MessageSendLimit } from "@/lib/use-message-send-limit";
import { ChatComposer, ChatTimeline } from './chat-shared';
import type { DmEditor } from './dm-rich-editor';
import { useMessageDraft } from './workspace-drafts';

const previewRoomNames = ['chung', 'thiet-ke-ui-ux', 'bao-cao-tien-do', 'tai-nguyen-assets'];

export const ChannelChatView: React.FC<Pick<ViewProps, "currentUser" | "channelId" | "roomId" | "chatChannels" | "selectedChatChannel"> & { sendLimit: MessageSendLimit; visible?: boolean }> = ({
  sendLimit,
  currentUser,
  selectedChatChannel = "chung",
  channelId,
  roomId,
  chatChannels = [],
  visible = true,
}) => {
  const backend = useBackend();
  const live = useRoomMessages(backend ? roomId : undefined);
  const draftKey = roomId ? (backend ? `rich-channel:${roomId}` : `rich-channel:${channelId}:${roomId}`) : undefined;
  const { draft: { text: msgInput, files, reply }, updateDraft, clearDraft } = useMessageDraft(draftKey);
  const [forward, setForward] = useState<ComposeMessage | null>(null);
  const composer = useRef<DmEditor>(null);

  const activeChannel = selectedChatChannel;

  const [messagesByChannel, setMessagesByChannel] = useState(() => new Map<string, any[]>(Object.entries({
    chung: [
      {
        id: 1,
        sender: "Minh Anh",
        time: "10:14 SA",
        isMe: false,
        text: "Chào mọi người, mình gửi file đóng gói toàn bộ giao diện bản hoàn chỉnh nhé. Các bạn kiểm tra trước buổi họp chiều nay.",
        file: {
          name: "Ban_Thiet_Ke_UIUX_Final.zip",
          size: "18.4 MB",
        },
      },
      {
        id: 2,
        sender: `Bạn (${currentUser})`,
        time: "10:18 SA",
        isMe: true,
        text: "Cảm ơn Minh Anh! Mình đã đồng bộ luôn phần tin nhắn trong nhóm giống với phần tin nhắn trực tiếp (DM) cho dễ nhìn rồi nhé.",
      },
      {
        id: 3,
        sender: "Quốc Bảo",
        time: "10:22 SA",
        isMe: false,
        text: "Giao diện nhìn thoáng và gọn hơn hẳn rồi đấy. Nhớ kiểm tra thêm phần thông báo góc phải nhé!",
      },
    ],
    "thiet-ke-ui-ux": [
      {
        id: 101,
        sender: "Thu Hà",
        time: "09:50 SA",
        isMe: false,
        text: "Em vừa chỉnh lại thanh Dock ẩn xuống dưới đáy, khi nào bấm nút mũi tên mới hiện lên để không che thanh chat ạ.",
      },
      {
        id: 102,
        sender: `Bạn (${currentUser})`,
        time: "09:55 SA",
        isMe: true,
        text: "Chuẩn luôn Hà ơi, nhìn gọn gàng hơn rất nhiều!",
      },
    ],
    "bao-cao-tien-do": [
      {
        id: 201,
        sender: "Hoàng Long",
        time: "09:00 SA",
        isMe: false,
        text: "Đã hoàn thành tính năng kết bạn và danh sách chờ phản hồi trong trang DM.",
      },
    ],
    "tai-nguyen-assets": [
      {
        id: 301,
        sender: "Minh Anh",
        time: "Hôm qua",
        isMe: false,
        text: "Gửi mọi người bộ Icon & Hình nền phi hành gia Space Orbit.",
        file: {
          name: "Space_Orbit_Assets.rar",
          size: "64.2 MB",
        },
      },
    ],
  })));

  useEffect(() => { setForward(null); }, [draftKey]);

  const currentMessages = backend ? live.items.map(item => messageView(item, backend)) : (messagesByChannel.get(activeChannel) ?? []);
  const rawMessages = new Map(live.items.map(item => [item.message_id, item]));
  const historyKey = (id: string | number) => {
    const raw = rawMessages.get(String(id));
    return raw?.client_id && raw.sender_id === backend?.data.profile.user_id ? messageHistoryKey(raw.client_id) : String(id);
  };
  const historyRows = [...currentMessages.map(message => ({ id: historyKey(message.id) })), ...live.pending.map(row => ({ id: messageHistoryKey(row.id) }))];
  const composerDisabled = !draftKey || !!backend && (!backend.connected || live.loading || !!live.error || !!backend.data.rooms.find(room => room.room_id === roomId)?.is_read_only);
  const chatHistory = useScrollAfterSend(roomId ?? activeChannel, historyRows, {
    ...live, ready: visible && (!backend || live.ready),
    autoOlder: live.hasMore && !live.olderError ? live.older : undefined,
  });
  const { history, scrollAfterSend } = chatHistory;

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    if (composerDisabled || (!msgInput.trim() && !files.length)) return;
    if (backend) {
      if (!roomId) return;
      const sent = live.send(msgInput, files, reply ? { message_id: String(reply.id), room_id: roomId, sender_name: reply.sender, text: reply.text, has_attachments: !!reply.file } : undefined);
      if (sent) { clearDraft(); scrollAfterSend(messageHistoryKey(sent)); }
      return;
    }
    if (!msgInput.trim() || !sendLimit.trySend()) return;
    const newMsg = {
      id: Date.now(),
      sender: `Bạn (${currentUser})`,
      time: "Vừa xong",
      isMe: true,
      text: msgInput,
        reply: reply ? {message_id:String(reply.id),room_id:'preview',sender_name:reply.sender,text:reply.text} : undefined,
    };
    setMessagesByChannel(previous => new Map(previous).set(activeChannel, [...(previous.get(activeChannel) ?? []), newMsg]));
    clearDraft();
    scrollAfterSend(newMsg.id);
  };

  return (
    <main id={visible ? 'workspace-main' : undefined} tabIndex={-1} aria-labelledby={visible ? 'room-chat-title' : undefined} className="relative flex-1 min-h-0 flex overflow-hidden">
      {visible && forward && <ForwardDialog message={forward} sourceRoom={roomId} onClose={() => setForward(null)} previewTargets={(chatChannels.length ? chatChannels : previewRoomNames.map(name => ({ id: name, name }))).map(room => ({ id: room.name, name: room.name, detail: 'Phòng văn bản' }))} onPreviewSend={(target, message, note) => setMessagesByChannel(previous => new Map(previous).set(target, [...(previous.get(target) ?? []), {id:Date.now(),sender:currentUser,isMe:true,time:'Vừa xong',text:note,forwarded:message.forwarded || {message_id:String(message.id),room_id:'preview',sender_name:message.sender,text:message.text}}]))}/>}
      <div className="flex-1 min-w-0 flex flex-col bg-ui-canvas overflow-hidden">
        <header className="workspace-conversation-header flex min-h-15 shrink-0 items-center gap-2.5 border-b border-white/10 px-3 sm:px-6">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-ui-accent/10 text-ui-accent"><Hash size={17} aria-hidden="true" /></span>
          <h1 id={visible ? 'room-chat-title' : undefined} className="min-w-0 truncate text-base font-semibold" title={roomId ? activeChannel : undefined}>{roomId ? `#${activeChannel}` : 'Phòng chat'}</h1>
        </header>
        <ChatTimeline history={history} onScroll={chatHistory.onScroll} messages={currentMessages} raw={rawMessages} detached={live.detached} unreadAfter={backend ? live.readState[backend.data.profile.user_id] : undefined} pending={live.pending} sender={currentUser} rowKey={historyKey} retry={composerDisabled ? undefined : id => { live.retrySend(id); scrollAfterSend(messageHistoryKey(id)); }} discard={live.discardSend} render={(m, grouped, exactTime, showDelivery) => (
              <MessageActions
                grouped={grouped} exactTime={exactTime}
                messageId={String(m.id)}
                historyId={historyKey(m.id)}
                sender={m.sender}
                senderId={rawMessages.get(String(m.id))?.sender_id}
                timestamp={m.time}
                isMe={m.isMe}
                delivery={showDelivery ? 'Đã gửi' : undefined}
                onDelete={() => backend ? live.remove(String(m.id)) : setMessagesByChannel(previous => new Map(previous).set(activeChannel, (previous.get(activeChannel) ?? []).filter(message => message.id !== m.id)))}
                onReaction={backend ? emoji => live.react(String(m.id), emoji) : undefined}
                reactionCounts={rawMessages.get(String(m.id))?.reaction_counts}
                myReaction={rawMessages.get(String(m.id))?.my_reaction}
                readOnly={composerDisabled}
                hasAttachments={!!rawMessages.get(String(m.id))?.attachments.length}
                text={m.text} onReply={() => { updateDraft({ reply: m }); composer.current?.focus(); }} onForward={() => setForward(m)}
              >
                <div
                    className={`workspace-message-bubble min-h-11 w-fit max-w-full lg:max-w-xl px-3 py-2.5 workspace-corner-card text-sm leading-relaxed wrap-anywhere ${
                    m.isMe
                      ? "workspace-outbound-bubble rounded-br-none"
                      : "bg-ui-panel border border-white/10 text-ui-ink rounded-bl-none"
                  }`}
                >
                  <MessageQuote context={m.reply}/>
                  <MessageQuote context={m.forwarded} forwarded/>
                  <span className="workspace-message-text whitespace-pre-wrap"><FormattedMessageText text={m.text}/></span>
                  <DmLinkPreview content={m.text}/>
                  {backend && <BackendAttachments attachments={rawMessages.get(String(m.id))?.attachments || []}/>}

                  {!backend && m.file && (
                    <div className="mt-3 p-3 rounded-xl bg-ui-canvas border border-white/10 flex items-center justify-between gap-4">
                      <div className="flex items-center gap-2.5">
                        <FolderGit2 className="w-4 h-4 text-ui-accent shrink-0" />
                        <div>
                          <div className="font-semibold text-ui-ink">
                            {m.file.name}
                          </div>
                          <div className="text-xs text-ui-signal">
                            {m.file.size}
                          </div>
                        </div>
                      </div>
                      <button className="workspace-action shrink-0 px-2.5 py-1.5 rounded-lg bg-ui-accent text-ui-accent-ink font-bold flex items-center gap-1">
                        <Download className="w-3 h-3 shrink-0" /> Tải về
                      </button>
                    </div>
                  )}
                </div>

              </MessageActions>
            )}>
            {backend && <MessageHistoryStatus {...live} />}
            {backend && live.hasMore && <OlderChatMessages loading={live.loadingOlder} error={live.olderError} onLoad={() => void live.older()} />}
            </ChatTimeline>

        {chatHistory.showJump && <JumpToLatest hasNew={chatHistory.hasNew} onJump={() => { live.showLatest(); chatHistory.jumpToLatest(); }} />}
        <ChatComposer key={draftKey} onSubmit={handleSend} disabled={composerDisabled} text={msgInput} files={files} reply={reply}
          editorRef={composer} label={`Nhắn tin tới #${activeChannel}`} placeholder={reply ? `Nhắn @${reply.sender}` : `Nhắn tin tới #${activeChannel}…`}
          onChange={text => updateDraft({ text })} onCancelReply={() => { updateDraft({ reply: null }); composer.current?.focus(); }}
          onFiles={backend ? files => updateDraft({ files }) : undefined} rateWarning={!backend && sendLimit.blocked ? messageRateWarning : undefined} />
      </div>
    </main>
  );
};
