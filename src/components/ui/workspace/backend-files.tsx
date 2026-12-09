import { Paperclip, Download, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useBackend } from '@/lib/workspace-backend';
import type { ApiMessage } from '@/lib/api';
import { WorkspaceTooltip } from './workspace-tooltip';

const MAX_ATTACHMENT_BYTES = 25_000_000;

export function BackendFilePicker({files,onChange,disabled}: {files:File[];onChange:(files:File[])=>void;disabled:boolean}) {
  const backend = useBackend();
  const input = useRef<HTMLInputElement>(null);
  function add(incoming: File[]) {
    if (disabled || !incoming.length) return;
    const next = [...files, ...incoming];
    if (next.some(file => file.size > MAX_ATTACHMENT_BYTES)) {
      backend?.report(new Error('Tệp vượt giới hạn 25 MB (25.000.000 byte).'));
      return;
    }
    if (next.length > 5 || next.some(file => file.size === 0)) {
      backend?.report(new Error('Chọn tối đa 5 tệp, mỗi tệp từ 1 byte đến 25 MB.'));
      return;
    }
    onChange(next);
  }
  return <div className="flex flex-wrap items-center gap-2">
    <FileMenu title="Đính kèm tệp" disabled={disabled} trigger={<Paperclip size={16}/>}>
      {close => <>
        <p className="rounded-md border border-dashed border-white/25 px-3 py-2 text-xs text-[#d2c5e0]" onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); add(Array.from(event.dataTransfer.files)); close(); }}>Kéo/thả tệp vào đây</p>
        <button type="button" className={itemClass} onClick={() => { close(); input.current?.click(); }}>Chọn tệp…</button>
      </>}
    </FileMenu>
    <input ref={input} type="file" multiple hidden disabled={disabled} aria-label="Chọn tệp đính kèm" onChange={event => { const incoming = Array.from(event.target.files ?? []); event.target.value = ''; add(incoming); }}/>
    {files.map((file,index)=><span key={index} className="flex max-w-56 items-center gap-2 rounded-lg border border-white/15 px-2 py-1 text-xs text-[#c8b2f1]"><span className="truncate">{file.name}</span><WorkspaceTooltip label={`Bỏ tệp ${file.name}`}><button type="button" disabled={disabled} aria-label={`Bỏ tệp ${file.name}`} onClick={()=>onChange(files.filter((_,i)=>i!==index))}><X size={13}/></button></WorkspaceTooltip></span>)}
  </div>;
}
export function BackendAttachments({attachments}: {attachments:ApiMessage['attachments']}) {
  const backend = useBackend();
  const pending = useRef(false);
  const [saving, setSaving] = useState<string>();
  const [saved, setSaved] = useState<string>();
  async function save(file: ApiMessage['attachments'][number], mode: 'downloads' | 'choose') {
    if (!backend || pending.current) return;
    pending.current = true;
    setSaving(file.attachment_id);
    setSaved(undefined);
    try {
      if (await backend.api.saveAttachment(file.attachment_id, file.file_name, mode) === 'saved') setSaved(mode === 'downloads' ? `${file.file_name} vào Downloads` : file.file_name);
    } catch (error) { backend.report(error); }
    finally { pending.current = false; setSaving(undefined); }
  }
  return <div className="space-y-2">{attachments.map(file => <FileMenu key={file.attachment_id} title={file.file_name} disabled={Boolean(saving)} wide trigger={<><Download size={16}/><span className="break-all">{file.file_name}<small className="block text-[#a2d9d3]">{saving === file.attachment_id ? 'Đang lưu…' : `${(file.file_size_bytes/1024).toLocaleString('vi-VN',{maximumFractionDigits:1})} KB`}</small></span></>}>
    {close => <>
      <button type="button" className={itemClass} onClick={() => { close(); void save(file, 'downloads'); }}>Lưu vào Downloads</button>
      <button type="button" className={itemClass} onClick={() => { close(); void save(file, 'choose'); }}>Lưu ở vị trí khác…</button>
    </>}
  </FileMenu>)}{saved && <p role="status" className="break-all text-xs text-[#a2d9d3]">Đã lưu: {saved}</p>}</div>;
}

const itemClass = 'w-full rounded-md px-3 py-2 text-left text-sm hover:bg-[#55416d] focus-visible:bg-[#55416d]';

function FileMenu({title, trigger, disabled, wide, children}: {
  title: string; trigger: React.ReactNode; disabled: boolean; wide?: boolean;
  children: (close: () => void) => React.ReactNode;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => { setOpen(false); button.current?.focus(); };
  useLayoutEffect(() => {
    if (!open || disabled || !button.current || !panel.current) return;
    const anchor = button.current.getBoundingClientRect();
    const menu = panel.current;
    const box = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(anchor.left, innerWidth - box.width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(anchor.top >= box.height + 12 ? anchor.top - box.height - 4 : anchor.bottom + 4, innerHeight - box.height - 8))}px`;
    menu.querySelector('button')?.focus({ preventScroll: true });
    const dismiss = () => setOpen(false);
    const outside = (event: PointerEvent) => { if (event.target instanceof Node && !menu.contains(event.target) && !button.current?.contains(event.target)) dismiss(); };
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', dismiss, true);
    document.addEventListener('pointerdown', outside, true);
    return () => { window.removeEventListener('resize', dismiss); window.removeEventListener('scroll', dismiss, true); document.removeEventListener('pointerdown', outside, true); };
  }, [open, disabled]);
  return <div onBlur={event => { if (event.relatedTarget && event.relatedTarget !== button.current && !panel.current?.contains(event.relatedTarget)) setOpen(false); }} onKeyDown={event => { if (open && event.key === 'Escape') { event.stopPropagation(); close(); } }}>
    <button ref={button} type="button" aria-label={title} aria-expanded={open && !disabled} disabled={disabled} onClick={() => setOpen(value => !value)} className={wide ? 'mt-3 flex w-full items-center gap-3 rounded-xl border border-white/15 bg-[#15121d] p-3 text-left text-sm text-[#f4effa] disabled:opacity-60' : 'workspace-icon-button rounded-md text-[#c8b2f1]'}>{trigger}</button>
    {open && !disabled && createPortal(<div ref={panel} role="group" aria-label={title} className="fixed left-0 top-0 z-[110] w-48 max-w-[calc(100vw-16px)] rounded-xl border border-white/15 bg-[#251e30] p-1.5 text-[#eee7f5] shadow-xl">{children(close)}</div>, document.body)}
  </div>;
}
