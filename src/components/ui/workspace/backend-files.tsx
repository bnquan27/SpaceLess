import { Paperclip, Download, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { useBackend } from '@/lib/workspace-backend';
import type { ApiMessage } from '@/lib/api';
import { WorkspaceTooltip } from './workspace-tooltip';

const MAX_ATTACHMENT_BYTES = 25_000_000;

export function BackendFilePicker({files,onChange,disabled}: {files:File[];onChange:(files:File[])=>void;disabled:boolean}) {
  const backend = useBackend();
  return <div className="flex flex-wrap items-center gap-2"><WorkspaceTooltip label="Đính kèm tệp · Tối đa 5 tệp, 25 MB mỗi tệp"><label className="workspace-icon-button relative rounded-md text-[#c8b2f1] focus-within:outline-2 focus-within:outline-[#c8b2f1]"><Paperclip size={16}/><input type="file" multiple aria-label="Đính kèm tệp" disabled={disabled} className="absolute inset-0 opacity-0" onChange={event => {
    const next = [...files, ...Array.from(event.target.files ?? [])];
    event.target.value = '';
    if (next.some(file => file.size > MAX_ATTACHMENT_BYTES)) {
      backend?.report(new Error('Tệp vượt giới hạn 25 MB (25.000.000 byte).'));
      return;
    }
    if (next.length > 5 || next.some(file => file.size === 0)) {
      backend?.report(new Error('Chọn tối đa 5 tệp, mỗi tệp từ 1 byte đến 25 MB.'));
      return;
    }
    onChange(next);
  }}/></label></WorkspaceTooltip>{files.map((file,index)=><span key={index} className="flex max-w-56 items-center gap-2 rounded-lg border border-white/15 px-2 py-1 text-xs text-[#c8b2f1]"><span className="truncate">{file.name}</span><WorkspaceTooltip label={`Bỏ tệp ${file.name}`}><button type="button" disabled={disabled} aria-label={`Bỏ tệp ${file.name}`} onClick={()=>onChange(files.filter((_,i)=>i!==index))}><X size={13}/></button></WorkspaceTooltip></span>)}</div>;
}
export function BackendAttachments({attachments}: {attachments:ApiMessage['attachments']}) {
  const backend = useBackend();
  const pending = useRef(false);
  const [saving, setSaving] = useState<string>();
  const [saved, setSaved] = useState<string>();
  return <div className="space-y-2">{attachments.map(file=><button key={file.attachment_id} type="button" disabled={Boolean(saving)} className="mt-3 flex w-full items-center gap-3 rounded-xl border border-white/15 bg-[#15121d] p-3 text-left text-sm text-[#f4effa] disabled:opacity-60" onClick={async () => {
    if (!backend || pending.current) return;
    pending.current = true;
    setSaving(file.attachment_id);
    setSaved(undefined);
    try {
      if (await backend.api.saveAttachment(file.attachment_id, file.file_name) === 'saved') setSaved(file.file_name);
    } catch (error) { backend.report(error); }
    finally { pending.current = false; setSaving(undefined); }
  }}><Download size={16}/><span className="break-all">{file.file_name}<small className="block text-[#a2d9d3]">{saving === file.attachment_id ? 'Đang lưu…' : `${(file.file_size_bytes/1024).toLocaleString('vi-VN',{maximumFractionDigits:1})} KB`}</small></span></button>)}{saved && <p role="status" className="break-all text-xs text-[#a2d9d3]">Đã lưu: {saved}</p>}</div>;
}
