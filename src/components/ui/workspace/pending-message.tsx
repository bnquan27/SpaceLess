import { AlertCircle, Clock3, Paperclip, RotateCcw, X } from 'lucide-react';
import { messageHistoryKey } from '@/lib/workspace-backend';
import type { OutboxRow } from '@/lib/message-outbox';
import { FormattedMessageText } from './formatted-message-text';
import { MessageQuote } from './message-context';
import { WorkspaceTooltip } from './workspace-tooltip';

export function PendingMessage({ row, sender, grouped, showDelivery, onRetry, onDiscard }: {
  row: Exclude<OutboxRow, { status: 'confirmed' }>;
  sender: string;
  grouped: boolean;
  showDelivery: boolean;
  onRetry?: () => void;
  onDiscard: () => void;
}) {
  const status = { queued: 'Đang chờ gửi', uploading: 'Đang tải tệp lên', sending: 'Đang gửi', failed: 'Chưa gửi được' }[row.status];
  const failed = row.status === 'failed';
  return <div data-message-frame data-history-message={messageHistoryKey(row.id)} className="workspace-message flex flex-col items-end rounded-xl px-2">
    {!grouped && <div className="mb-1 flex items-center gap-1.5 px-1 text-xs text-ui-muted">
      <strong className="text-ui-ink">{sender}</strong>
      <span>{row.createdAt.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</span>
    </div>}
    <div className="workspace-message-bubble workspace-outbound-bubble workspace-corner-card min-h-11 max-w-full wrap-anywhere rounded-br-none px-3 py-2.5 text-sm leading-relaxed lg:max-w-xl">
      <MessageQuote context={row.reply} formatted/>
      {row.content && <span className="workspace-message-text whitespace-pre-wrap"><FormattedMessageText text={row.content} links={false}/></span>}
      {!!row.files.length && <ul aria-label="Tệp đính kèm" className="space-y-1.5">
        {row.files.map((file, index) => <li key={index} className="mt-2 flex items-center gap-2 rounded-lg bg-black/10 px-2.5 py-2">
          <Paperclip aria-hidden="true" size={15} className="shrink-0"/>
          <span className="break-all">{file.name}</span>
        </li>)}
      </ul>}
    </div>
    {(failed || showDelivery) && <div data-message-delivery={failed ? undefined : ''} className={`mt-1 flex max-w-full flex-wrap items-center justify-end gap-1.5 text-xs ${failed ? 'text-[#ffa8b5]' : 'text-ui-secondary'}`}>
      <span role={failed ? 'alert' : 'status'} className="inline-flex items-center gap-1.5">
        {failed ? <AlertCircle aria-hidden="true" size={13} className="shrink-0"/> : <Clock3 aria-hidden="true" size={13}/>}
        {failed ? `${status}. ${row.error}` : status}
      </span>
      {failed && <>
        <WorkspaceTooltip label="Thử gửi lại"><button type="button" aria-label="Thử gửi lại" disabled={!onRetry} className="workspace-icon-button rounded-lg hover:bg-white/10 disabled:opacity-50" onClick={onRetry}><RotateCcw size={15}/></button></WorkspaceTooltip>
        <WorkspaceTooltip label="Bỏ bản tin chưa gửi"><button type="button" aria-label="Bỏ bản tin chưa gửi" className="workspace-icon-button rounded-lg hover:bg-white/10" onClick={onDiscard}><X size={16}/></button></WorkspaceTooltip>
      </>}
    </div>}
  </div>;
}
