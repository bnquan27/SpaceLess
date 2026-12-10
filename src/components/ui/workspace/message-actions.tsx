import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { visibleMessageText } from '@/lib/message-format';
import { WorkspaceTooltip } from './workspace-tooltip';
import { UserIdentity } from './user-interactions';
import { SmilePlus, MoreHorizontal, Copy, Reply, Forward, Pin, Bookmark, Bell, Headphones, Link2, Info, Trash2, Flag, Fingerprint, Pencil } from "lucide-react";

const reactions = ["❤️", "👍", "😂", "🔥"];

function DeleteMessageDialog({ text, hasAttachments, disabled, onCancel, onConfirm }: {
  text: string;
  hasAttachments?: boolean;
  disabled: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const preview = visibleMessageText(text).trim() || (hasAttachments ? 'Tệp đính kèm' : 'Tin nhắn');

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    cancelRef.current?.focus();
    return () => dialog.close();
  }, []);

  const cancel = () => { dialogRef.current?.close(); onCancel(); };

  return <dialog ref={dialogRef} role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descriptionId}
    onCancel={event => { event.preventDefault(); cancel(); }}
    className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto overscroll-contain workspace-corner-dialog border border-white/15 bg-ui-panel p-6 text-ui-ink shadow-xl backdrop:bg-black/70">
    <h2 id={titleId} className="text-lg font-semibold">Xóa tin nhắn?</h2>
    <p id={descriptionId} className="mt-2 text-sm text-ui-secondary">Bạn sẽ không thể khôi phục tin nhắn này sau khi xóa.</p>
    <blockquote dir="auto" className="mt-4 line-clamp-3 rounded-lg bg-ui-canvas px-3 py-2 text-sm whitespace-pre-wrap wrap-anywhere text-ui-ink">{preview}</blockquote>
    <div className="mt-5 flex flex-wrap justify-end gap-2">
      <button ref={cancelRef} type="button" onClick={cancel} className="min-h-10 rounded-lg px-4 text-sm font-medium hover:bg-white/10">Hủy</button>
      <button type="button" disabled={disabled} onClick={() => { dialogRef.current?.close(); onConfirm(); }} className="min-h-10 rounded-lg bg-[#9b2c42] px-4 text-sm font-semibold text-white hover:bg-[#ac304a] disabled:opacity-50">Xóa tin nhắn</button>
    </div>
  </dialog>;
}

export function MessageActions({ text, messageId, historyId = messageId, sender, senderId, timestamp, grouped, exactTime, edited, isMe, onReply, onForward, onPin, onDelete, children, delivery, onReaction, reactionCounts, myReaction, readOnly = false, liveDm = false, onEdit, onViewReactions, hasAttachments }: {
  text: string;
  messageId: string;
  historyId?: string;
  sender: string;
  senderId?: string;
  timestamp: string;
  grouped?: boolean;
  exactTime?: string;
  edited?: boolean;
  isMe: boolean;
  onReply: (text: string) => void;
  onForward?: () => void;
  onPin?: (text: string, pinned: boolean) => void;
  onDelete: () => void | Promise<void>;
  children: ReactNode;
  delivery?: 'Đã gửi' | 'Đã xem';
  onReaction?: (emoji: string) => Promise<void>;
  reactionCounts?: Record<string, number>;
  myReaction?: string | null;
  readOnly?: boolean;
  liveDm?: boolean;
  onEdit?: () => void;
  onViewReactions?: () => void;
  hasAttachments?: boolean;
}) {
  const [reaction, setReaction] = useState("");
  const [pinned, setPinned] = useState(false);
  const [saved, setSaved] = useState(false);
  const [unread, setUnread] = useState(false);
  const [notice, setNotice] = useState("");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [popup, setPopup] = useState<{ x: number; y: number; picker: boolean } | null>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const reacting = useRef(false);
  const [reactionBusy, setReactionBusy] = useState(false);
  const canWrite = !readOnly;

  useLayoutEffect(() => {
    if (!popup || !popupRef.current) return;
    const menu = popupRef.current;
    const bounds = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(popup.x, window.innerWidth - bounds.width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(popup.y, window.innerHeight - bounds.height - 8))}px`;
    menu.querySelector<HTMLButtonElement>("button")?.focus();
  }, [popup]);

  useEffect(() => {
    if (!popup) return;
    const outside = (event: PointerEvent) => {
      if (!popupRef.current?.contains(event.target as Node)) setPopup(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setPopup(null); moreRef.current?.focus(); }
    };
    const dismiss = () => setPopup(null);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", dismiss);
    };
  }, [popup]);

  const react = async (emoji: string) => {
    if (!canWrite || reacting.current) return;
    if (popup) moreRef.current?.focus();
    setPopup(null);
    if (!onReaction) { setReaction(previous => previous === emoji ? "" : emoji); return; }
    reacting.current = true; setReactionBusy(true);
    try { await onReaction(emoji); }
    finally { reacting.current = false; setReactionBusy(false); }
  };
  const action = (callback: () => void) => { moreRef.current?.focus(); setPopup(null); callback(); };
  const openDeleteConfirmation = () => action(() => setConfirmingDelete(true));
  const confirmDelete = async () => {
    setConfirmingDelete(false);
    if (!isMe || !canWrite || deleting) return;
    moreRef.current?.closest<HTMLElement>('[data-chat-history]')?.focus({ preventScroll: true });
    setDeleting(true);
    try { await onDelete(); }
    finally { setDeleting(false); }
  };
  const open = (button: HTMLButtonElement, picker = false) => {
    const box = button.getBoundingClientRect();
    setPopup({ x: box.right - 248, y: box.bottom + 4, picker });
  };
  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); setNotice("Đã sao chép."); }
    catch { setNotice("Chưa sao chép được. Vui lòng kiểm tra quyền clipboard."); }
  };
  const itemClass = "flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left text-sm hover:bg-ui-edge focus-visible:bg-ui-edge disabled:cursor-default disabled:opacity-50";

  return <div data-message-frame data-history-message={historyId} className={`workspace-message group relative flex flex-col rounded-xl px-2 hover:bg-white/5 focus-within:bg-white/5 ${isMe ? "items-end" : "items-start"}`}
    onContextMenu={event => { if (confirmingDelete || event.target instanceof Element && event.target.closest('input, textarea, [contenteditable="true"]')) return; event.preventDefault(); setPopup({ x: event.clientX, y: event.clientY, picker: false }); }}
    onKeyDown={event => {
      const trigger = moreRef.current;
      if (confirmingDelete || event.defaultPrevented || !trigger || !(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) return;
      if (confirmingDelete || event.target instanceof Element && event.target.closest('input, textarea, [contenteditable="true"], [role="menu"]')) return;
      event.preventDefault(); open(trigger);
    }}>
    {!grouped && <div className={`mb-1 flex max-w-full flex-wrap items-baseline gap-x-1.5 px-1 text-xs text-ui-muted ${isMe ? 'justify-end' : ''}`}>
        <UserIdentity name={sender} userId={senderId} className="min-w-0 wrap-anywhere text-ui-ink"/>
        <span className="relative whitespace-nowrap" tabIndex={exactTime ? 0 : undefined}><span aria-hidden="true">• </span>{timestamp}{edited && ' · Đã chỉnh sửa'}{exactTime && <span className="pointer-events-none absolute top-full z-10 hidden rounded bg-ui-raised px-1.5 py-1 text-ui-ink shadow group-hover:block group-focus-within:block" style={isMe ? { right: 0 } : { left: 0 }}>{exactTime}</span>}</span>
      </div>}
    <div className={`flex w-full items-center gap-1 ${isMe ? 'flex-row-reverse' : ''}`}>
      <div className="min-w-0" title={grouped ? `${sender} · ${exactTime ?? timestamp}${edited ? ' · Đã chỉnh sửa' : ''}` : undefined}>
        {children}
      </div>
      <div role="toolbar" aria-label="Tương tác tin nhắn" className="message-toolbar pointer-events-none flex shrink-0 items-center gap-0.5 rounded-lg border border-white/15 bg-ui-raised p-0.5 opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 max-sm:pointer-events-auto max-sm:opacity-100">
        {(!liveDm || canWrite) && <>
          {reactions.slice(0, 3).map(emoji => <WorkspaceTooltip key={emoji} label={`${(myReaction ?? reaction) === emoji ? 'Gỡ' : 'Thả'} biểu cảm ${emoji}`}><button className="message-quick-action grid h-8 w-8 place-items-center rounded-md hover:bg-white/10" disabled={readOnly || reactionBusy} aria-label={`Biểu cảm ${emoji}`} onClick={() => void react(emoji)}>{emoji}</button></WorkspaceTooltip>)}
          <WorkspaceTooltip label="Thêm biểu cảm"><button aria-label="Thêm biểu cảm" disabled={reactionBusy} className="message-quick-action workspace-icon-button rounded-md hover:bg-white/10" onClick={event => open(event.currentTarget, true)}><SmilePlus size={17}/></button></WorkspaceTooltip>
          <WorkspaceTooltip label="Trả lời"><button aria-label="Trả lời" disabled={readOnly} className="message-quick-action workspace-icon-button rounded-md hover:bg-white/10" onClick={() => onReply(text)}><Reply size={17}/></button></WorkspaceTooltip>
        </>}
        <WorkspaceTooltip label="Thao tác tin nhắn"><button ref={moreRef} aria-label="Thao tác tin nhắn" aria-haspopup="menu" aria-expanded={Boolean(popup)} className="workspace-icon-button rounded-md hover:bg-white/10" onClick={event => open(event.currentTarget)}><MoreHorizontal size={17}/></button></WorkspaceTooltip>
      </div>
    </div>
    {reactionCounts && Object.keys(reactionCounts).length > 0 && <div className="mt-2 flex flex-wrap gap-2 text-xs">{Object.entries(reactionCounts).map(([emoji,count]) => <button disabled={readOnly || reactionBusy} key={emoji} aria-pressed={myReaction === emoji} className="rounded-full border border-ui-accent/30 bg-ui-accent/15 px-2 py-1" onClick={() => void react(emoji)}>{emoji} {count}</button>)}</div>}
    {(reaction || pinned || saved || unread) && <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ui-accent">
      {reaction && <button className="rounded-full bg-ui-accent/20 px-2 py-1" aria-label="Gỡ biểu cảm" onClick={() => setReaction("")}>{reaction} 1</button>}
      {pinned && <span>Đã ghim</span>}{saved && <span>Đã lưu</span>}{unread && <span>Chưa đọc</span>}
    </div>}
    {delivery && <span data-message-delivery className="mt-1 text-xs text-ui-signal">✓ {delivery}</span>}
    {notice && <p role="status" className="mt-1 text-xs text-ui-accent">{notice}</p>}
    {confirmingDelete && <DeleteMessageDialog text={text} hasAttachments={hasAttachments} disabled={!canWrite}
      onCancel={() => setConfirmingDelete(false)} onConfirm={() => void confirmDelete()} />}
    {popup && createPortal(<div ref={popupRef} role="menu" aria-label={popup.picker ? "Chọn biểu cảm" : "Thao tác tin nhắn"} onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }}
      onKeyDown={event => {
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
      }}
      className="fixed z-[100] w-[248px] max-w-[calc(100vw-16px)] max-h-[calc(100dvh-16px)] overflow-y-auto workspace-corner-card border border-white/15 bg-ui-panel p-2 text-ui-ink shadow-[0_12px_36px_#0008]"
      style={{ left: popup.x, top: popup.y }}>
      {!popup.picker && grouped && <p className="px-2.5 py-1 text-xs text-ui-muted">{sender} · {exactTime ?? timestamp}{edited && ' · Đã chỉnh sửa'}</p>}
      {(!liveDm || canWrite) && <div className="flex justify-between gap-1 p-1">{(popup.picker ? [...reactions, "🎉"] : reactions).map(emoji => <button key={emoji} role="menuitem" className="grid h-10 flex-1 place-items-center rounded-lg bg-white/5 text-lg hover:bg-white/15" disabled={readOnly || reactionBusy} aria-label={`Biểu cảm ${emoji}`} onClick={() => void react(emoji)}>{emoji}</button>)}</div>}
      {!popup.picker && (!liveDm || canWrite) && <button role="menuitem" className={itemClass} disabled={readOnly || reactionBusy} onClick={() => setPopup({ ...popup, picker: true })}><SmilePlus size={17}/>Thêm biểu cảm</button>}
      {(!popup.picker || (liveDm && !canWrite)) && (liveDm ? <>
        {canWrite && <>
          <button role="menuitem" className={itemClass} onClick={() => action(() => onReply(text))}><Reply size={17}/>Trả lời</button>
          {onForward && <button role="menuitem" className={itemClass} onClick={() => action(onForward)}><Forward size={17}/>Chuyển tiếp</button>}
          {hasAttachments && <p className="px-2.5 py-2 text-xs text-ui-secondary">Chưa hỗ trợ chuyển tiếp tin có tệp.</p>}
          {onEdit && <button role="menuitem" className={itemClass} onClick={() => action(onEdit)}><Pencil size={17}/>Sửa tin nhắn</button>}
        </>}
        {onViewReactions && <button role="menuitem" className={itemClass} onClick={() => action(onViewReactions)}><Info size={17}/>Xem biểu cảm</button>}
        {text && <button role="menuitem" className={itemClass} onClick={() => action(() => void copy(text))}><Copy size={17}/>Sao chép nội dung</button>}
        <button role="menuitem" className={itemClass} onClick={() => action(() => void copy(messageId))}><Fingerprint size={17}/>Sao chép ID tin nhắn</button>
        {canWrite && isMe && <button role="menuitem" className={`${itemClass} text-[#ff9ba9]`} disabled={deleting} onClick={openDeleteConfirmation}><Trash2 size={17}/>Xóa tin nhắn</button>}
      </> : <>
        <div className="my-1 border-t border-white/10"/>
        <button role="menuitem" className={itemClass} disabled={readOnly} onClick={() => action(() => onReply(text))}><Reply size={17}/>Trả lời</button>
        <button role="menuitem" className={itemClass} disabled={!onForward} onClick={() => action(() => onForward?.())}><Forward size={17}/>Chuyển tiếp</button>
        <div className="my-1 border-t border-white/10"/>
        <button role="menuitem" className={itemClass} disabled={!!onReaction || readOnly} onClick={() => action(() => { onPin?.(text, !pinned); setPinned(!pinned); })}><Pin size={17}/>{pinned ? "Bỏ ghim" : "Ghim tin nhắn"}</button>
        <button role="menuitem" className={itemClass} disabled={!!onReaction || readOnly} onClick={() => action(() => setSaved(!saved))}><Bookmark size={17}/>{saved ? "Bỏ lưu tin nhắn" : "Lưu tin nhắn"}</button>
        <button role="menuitem" disabled title="Chưa kết nối nhắc nhở" className={itemClass}><Bell size={17}/>Tạo thông báo nhắc nhở</button>
        <button role="menuitem" className={itemClass} disabled={!!onReaction || readOnly} onClick={() => action(() => setUnread(!unread))}><Headphones size={17}/>Đánh dấu {unread ? "đã đọc" : "chưa đọc"}</button>
        <button role="menuitem" disabled title="Chưa có liên kết tin nhắn trong bản xem thử" className={itemClass}><Link2 size={17}/>Sao chép liên kết tin nhắn</button>
        <button role="menuitem" className={itemClass} onClick={() => action(() => setNotice(reaction ? `Biểu cảm của bạn: ${reaction} · 1 lượt` : "Chưa có biểu cảm."))}><Info size={17}/>Xem thông tin tương tác</button>
        <button role="menuitem" className={itemClass} onClick={() => action(() => { void copy(text); })}><Copy size={17}/>Sao chép nội dung</button>
        <div className="my-1 border-t border-white/10"/>
        {isMe && <button role="menuitem" className={`${itemClass} text-[#ff9ba9]`} disabled={readOnly || deleting} onClick={openDeleteConfirmation}><Trash2 size={17}/>Xóa tin nhắn</button>}
        <button role="menuitem" disabled title="Chưa kết nối báo cáo" className={`${itemClass} text-[#ff9ba9]`}><Flag size={17}/>Báo cáo tin nhắn</button>
        <div className="my-1 border-t border-white/10"/>
        <button role="menuitem" className={itemClass} onClick={() => action(() => { void copy(messageId); })}><Fingerprint size={17}/>Sao chép ID tin nhắn</button>
      </>)}
    </div>, document.getElementById('workspace-popups') ?? document.body)}
  </div>;
}
