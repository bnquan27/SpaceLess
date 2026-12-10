import { useEffect, useId, useRef, useState, type FormEventHandler, type ReactNode, type Ref, type RefObject } from 'react';
import { Send } from 'lucide-react';
import type { ApiMessage, Person } from '@/lib/api';
import type { OutboxRow } from '@/lib/message-outbox';
import { messageHistoryKey } from '@/lib/workspace-backend';
import { BackendFilePicker } from './backend-files';
import { DmLinkPreview } from './dm-link-preview';
import { PendingMessage } from './pending-message';
import { ReplyBanner } from './message-context';
import { DmComposerToolbar } from './dm-composer-toolbar';
import { DmRichEditor, type DmEditor } from './dm-rich-editor';
import { DM_CONTENT_LIMIT, dmContentLength } from '@/lib/message-format';

const sameRun = (previous: Date, current: Date) => {
  const gap = current.getTime() - previous.getTime();
  return gap >= 0 && gap <= 300_000 && previous.toDateString() === current.toDateString();
};

export function ChatTimeline<T extends { id: string | number; sender: string; isMe: boolean }>({ messages, raw, unreadAfter, filtered, detached, pending, sender, retry, discard, history, onScroll, rowKey, render, children }: {
  messages: readonly T[]; raw: ReadonlyMap<string, ApiMessage>; unreadAfter?: string; filtered?: boolean; detached?: boolean;
  pending: readonly OutboxRow[]; sender: string; retry?: (id: string) => void; discard: (id: string) => void;
  history: Ref<HTMLDivElement>; onScroll: () => void; rowKey: (id: T['id']) => string;
  render: (message: T, grouped: boolean, exactTime: string | undefined, showDelivery: boolean) => ReactNode; children: ReactNode;
}) {
  const pendingRows = pending.filter(row => row.status !== 'confirmed');
  const lastPending = pendingRows.at(-1);
  let lastSent: T | undefined;
  if (!lastPending && !filtered && !detached) {
    for (let index = messages.length - 1; index >= 0; index--) {
      if (messages[index].isMe) { lastSent = messages[index]; break; }
    }
  }
  return <div ref={history} data-chat-history tabIndex={0} role="region" aria-label="Lịch sử tin nhắn" onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto px-3 py-3 [overflow-anchor:none] sm:px-6 sm:py-5">
    <div className="mx-auto max-w-3xl">
      {children}
      {messages.map((message, index) => {
        const priorMessage = messages[index - 1];
        const current = raw.get(String(message.id));
        const previous = priorMessage && raw.get(String(priorMessage.id));
        const date = current && new Date(current.time_created);
        const prior = previous && new Date(previous.time_created);
        const unread = !!(unreadAfter && previous && current && BigInt(previous.room_sequence) <= BigInt(unreadAfter) && BigInt(current.room_sequence) > BigInt(unreadAfter));
        const grouped = !filtered && !unread && (current && previous && date && prior
          ? current.sender_id === previous.sender_id && sameRun(prior, date)
          : !current && !previous && priorMessage?.sender === message.sender && priorMessage.isMe === message.isMe);
        return <div key={rowKey(message.id)} className={grouped ? 'mt-1' : 'mt-3 first:mt-0'}>
          {!filtered && unread && <div className="my-2 border-t border-ui-accent/40 pt-1 text-center text-xs text-ui-accent">Tin nhắn chưa đọc</div>}
          {render(message, grouped, date?.toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'medium' }), lastSent === message)}
        </div>;
      })}
      {pendingRows.map((row, index) => {
        const previousPending = pendingRows[index - 1];
        const last = messages.at(-1);
        const lastRaw = last && raw.get(String(last.id));
        const prior = previousPending?.createdAt ?? (last?.isMe && lastRaw ? new Date(lastRaw.time_created) : undefined);
        const grouped = !filtered && !!prior && sameRun(prior, row.createdAt);
        return <div key={messageHistoryKey(row.id)} className={grouped ? 'mt-1' : 'mt-3 first:mt-0'}>
          <PendingMessage row={row} sender={sender} grouped={grouped} showDelivery={!filtered && !detached && row === lastPending}
            onRetry={retry && (() => retry(row.id))} onDiscard={() => discard(row.id)} />
        </div>;
      })}
    </div>
  </div>;
}

export function ChatComposer({ onSubmit, editorRef, label, placeholder, onChange, reply, onCancelReply, text, files, onFiles, disabled, rateWarning }: {
  onSubmit: FormEventHandler<HTMLFormElement>; editorRef: RefObject<DmEditor | null>;
  label: string; placeholder: string; onChange: (text: string) => void;
  reply: Parameters<typeof ReplyBanner>[0]['message'] | null; onCancelReply: () => void;
  text: string; files: File[]; onFiles?: (files: File[]) => void;
  disabled: boolean; rateWarning?: string;
}) {
  const form = useRef<HTMLFormElement>(null);
  const id = useId();
  const [style, setStyle] = useState<'bold' | 'italic' | 'code' | null>(null);
  const invalid = dmContentLength(text) > DM_CONTENT_LIMIT;
  useEffect(()=>{
    const mention=(event:Event)=>{if(disabled)return;const person=(event as CustomEvent<Person>).detail;event.preventDefault();onChange(`${text}${text?' ':''}@${person.username||person.full_name} `);editorRef.current?.focus()};
    window.addEventListener('spaceless-mention',mention);return()=>window.removeEventListener('spaceless-mention',mention);
  },[disabled,text,onChange,editorRef]);
  const blocked = disabled || invalid || !!rateWarning || (!text.trim() && !files.length);
  const describedBy = [invalid && `${id}-length`, rateWarning && `${id}-rate`].filter(Boolean).join(' ') || undefined;

  return <form ref={form} data-chat-composer onSubmit={event => {
    if (blocked) { event.preventDefault(); return; }
    onSubmit(event);
  }} className="shrink-0 border-t border-white/10 bg-ui-chrome p-2 sm:px-6 sm:py-3">
    <div className="workspace-corner-panel mx-auto max-w-3xl space-y-2 border border-white/15 bg-ui-panel p-2">
      {reply && <ReplyBanner formatted message={reply} onCancel={onCancelReply} />}
      <DmComposerToolbar input={editorRef} disabled={disabled} active={style} />
      <DmRichEditor editorRef={editorRef} disabled={disabled} value={text} label={label} placeholder={placeholder}
        onChange={onChange} onStyle={setStyle} onSend={() => form.current?.requestSubmit()} invalid={invalid} describedBy={describedBy}
        className="w-full bg-ui-canvas/80 border border-white/10 workspace-corner-control px-4 py-2.5 text-sm text-ui-ink placeholder-ui-muted focus:border-ui-accent transition" />
      {!disabled && <DmLinkPreview content={text} draft />}
      {invalid && <p id={`${id}-length`} role="alert" className="text-xs text-[#ffa8b5]">Tin nhắn vượt quá 4.000 ký tự.</p>}
      {rateWarning && <p id={`${id}-rate`} role="alert" className="text-xs font-semibold text-[#ffc5b5]">{rateWarning}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>{onFiles && <BackendFilePicker files={files} onChange={onFiles} disabled={disabled} />}</div>
        <button type="submit" aria-label="Gửi" disabled={blocked} className="workspace-action workspace-corner-control flex items-center gap-1.5 bg-ui-accent px-4 py-2 font-semibold text-ui-accent-ink hover:bg-ui-accent-hover disabled:opacity-50">Gửi <Send size={15} aria-hidden="true" /></button>
      </div>
    </div>
  </form>;
}
