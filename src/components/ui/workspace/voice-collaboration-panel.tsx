import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowUp, MessageSquare, Presentation, X } from "lucide-react";
import { type VoiceRoomCollaboration } from "@/lib/voice-collaboration";
import { useMessageDraft } from "./workspace-drafts";
import { UserIdentity } from './user-interactions';

export type VoicePanelMode = "chat" | "board";
const VoiceWhiteboard = lazy(() => {
  Object.assign(window, { EXCALIDRAW_ASSET_PATH: new URL("/excalidraw/", window.location.href).href });
  return import("./voice-excalidraw-board");
});

export function VoiceBoardInvitationNotice({ collaboration, onJoin }: {
  collaboration: VoiceRoomCollaboration;
  onJoin: () => void;
}) {
  const snapshot = useSyncExternalStore(collaboration.subscribe, collaboration.getSnapshot);
  if (!snapshot.invitation) return null;
  return <aside aria-label="Lời mời bảng trắng" aria-live="polite" className="fixed right-4 top-20 z-[60] flex w-80 max-w-[calc(100vw-2rem)] items-start gap-3 rounded-xl border border-ui-signal/40 bg-ui-panel p-4 shadow-xl">
    <Presentation size={20} className="mt-0.5 shrink-0 text-ui-signal" />
    <div className="min-w-0 flex-1">
      <p className="break-words text-sm font-semibold">{snapshot.invitation} mời bạn vào bảng trắng</p>
      <p className="mt-1 text-xs text-ui-muted">Cùng phác thảo trong phòng thoại.</p>
      <button type="button" onClick={onJoin} className="mt-3 rounded-lg bg-ui-signal px-3 py-2 text-xs font-bold text-ui-canvas hover:bg-ui-signal">Tham gia bảng trắng</button>
    </div>
    <button type="button" aria-label="Bỏ qua lời mời bảng trắng" onClick={() => collaboration.dismissInvitation()} className="workspace-icon-button shrink-0 rounded-lg text-ui-muted hover:bg-white/10"><X size={16} /></button>
  </aside>;
}

export function VoiceCollaborationPanel({ draftKey, collaboration, mode, onModeChange, onClose }: {
  draftKey: string;
  collaboration: VoiceRoomCollaboration;
  mode: VoicePanelMode;
  onModeChange: (mode: VoicePanelMode) => void;
  onClose: () => void;
}) {
  const snapshot = useSyncExternalStore(collaboration.subscribe, collaboration.getSnapshot);
  const { draft: { text }, updateDraft, clearDraft } = useMessageDraft(draftKey);
  const [sendError, setSendError] = useState("");
  const messageEnd = useRef<HTMLDivElement>(null);
  useEffect(() => { messageEnd.current?.scrollIntoView({ block: "nearest" }); }, [snapshot.messages, mode]);
  return <aside aria-label={mode === "chat" ? "Trò chuyện phòng thoại" : "Bảng trắng phòng thoại"} data-voice-panel={mode}
    className={`absolute inset-0 z-10 flex min-h-0 flex-col border-l border-white/10 bg-ui-panel md:static md:inset-auto md:shrink-0 ${mode === "board" ? "md:w-[min(55vw,740px)]" : "md:w-80 lg:w-[350px]"}`}>
    <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/10 px-4">
      <h3 className="text-sm font-semibold">{mode === "chat" ? "Trò chuyện phòng thoại" : "Bảng trắng"}</h3>
      <div className="flex items-center gap-1">
        <button type="button" aria-label={mode === "chat" ? "Mở bảng trắng" : "Mở trò chuyện phòng thoại"} title={mode === "chat" ? "Mở bảng trắng và mời mọi người" : "Mở trò chuyện phòng thoại"}
          onClick={() => { if (mode === "chat") collaboration.openBoard(); onModeChange(mode === "chat" ? "board" : "chat"); }}
          className="workspace-icon-button rounded-lg text-ui-accent hover:bg-white/10">{mode === "chat" ? <Presentation size={18} /> : <MessageSquare size={18} />}</button>
        <button type="button" aria-label="Đóng bảng bên phòng thoại" onClick={onClose} className="workspace-icon-button rounded-lg text-ui-muted hover:bg-white/10"><X size={18} /></button>
      </div>
    </header>
    {(snapshot.error || sendError) && <p role="alert" className="border-b border-red-300/20 bg-red-400/10 px-4 py-2 text-xs text-red-200">{snapshot.error || sendError}</p>}
    {mode === "chat" ? <>
      <div role="log" aria-label="Tin nhắn trong phòng thoại" aria-live="polite" className="min-h-0 flex-1 overflow-y-auto p-4">
        {snapshot.messages.length === 0 && <div className="flex h-full min-h-32 flex-col items-center justify-center gap-3 text-center">
          <MessageSquare size={28} className="text-ui-signal" />
          <p className="text-sm font-semibold">Trò chuyện ngay trong cuộc gọi</p>
          <p className="max-w-60 text-xs leading-5 text-ui-muted">Tin nhắn dành riêng cho những người trong phòng thoại này.</p>
        </div>}
        {snapshot.messages.map(message => <article key={message.id} className="mb-4 last:mb-0">
          <p className={`mb-1 break-words text-xs font-semibold ${message.isLocal ? "text-ui-signal" : "text-ui-accent"}`}><UserIdentity name={message.name}/>{message.isLocal ? " (Bạn)" : ""}</p>
          <p className="whitespace-pre-wrap break-words text-sm leading-6 text-ui-ink [overflow-wrap:anywhere]">{message.text}</p>
        </article>)}
        <div ref={messageEnd} />
      </div>
      <form className="shrink-0 border-t border-white/10 p-3" onSubmit={event => {
        event.preventDefault();
        if (!text.trim()) return;
        if (collaboration.sendMessage(text)) { clearDraft(); setSendError(""); }
        else setSendError("Chưa gửi được tin nhắn. Hãy thử lại.");
      }}>
        <div className="flex items-end gap-2 rounded-xl border border-white/15 bg-ui-chrome p-2 focus-within:border-ui-signal/60">
          <textarea aria-label="Tin nhắn phòng thoại" placeholder="Nhắn vào phòng thoại…" rows={2} maxLength={1000} value={text}
            onChange={event => updateDraft({ text: event.target.value })} onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }}
            className="min-h-10 min-w-0 flex-1 resize-none bg-transparent px-1 py-1 text-sm text-ui-ink outline-none placeholder:text-ui-muted" />
          <button type="submit" aria-label="Gửi tin nhắn phòng thoại" disabled={!text.trim()} className="grid size-9 shrink-0 place-items-center rounded-lg bg-ui-signal text-ui-canvas hover:bg-ui-signal disabled:opacity-40"><ArrowUp size={18} /></button>
        </div>
      </form>
    </> : <Suspense fallback={<p role="status" className="p-4 text-sm">Đang mở bảng trắng…</p>}><VoiceWhiteboard collaboration={collaboration} /></Suspense>}
  </aside>;
}
