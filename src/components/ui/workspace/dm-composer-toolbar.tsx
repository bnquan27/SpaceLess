import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Code, Italic, Smile, X } from 'lucide-react';
import type { DmEditor } from './dm-rich-editor';
import { WorkspaceTooltip } from './workspace-tooltip';

const emojis = ['😀', '😂', '🥹', '😊', '😍', '🤔', '😮', '😢', '❤️', '👍', '🙌', '🙏', '🎉', '🔥', '✨', '🚀'];
const icon = 'workspace-icon-button rounded-md hover:bg-white/10 hover:text-[#c8b2f1] disabled:opacity-50';

export function DmComposerToolbar({ input, disabled, active }: {
  input: RefObject<DmEditor | null>;
  disabled: boolean;
  active: 'bold' | 'italic' | 'code' | null;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [panel, setPanel] = useState(false);
  const selection = useRef({ start: 0, end: 0 });
  const [restore, setRestore] = useState(0);
  useLayoutEffect(() => {
    if (disabled) dialog.current?.close();
    else if (panel && !dialog.current?.open) dialog.current?.showModal();
  }, [disabled, panel]);
  useLayoutEffect(() => {
    if (!restore || disabled || !input.current) return;
    input.current.restore(selection.current);
  }, [restore, disabled, input]);

  function open() {
    if (!input.current) return;
    selection.current = input.current.selection();
    setPanel(true);
  }

  function insert(token: Parameters<DmEditor['insert']>[0]) {
    if (disabled || !input.current) return;
    const range = selection.current;
    dialog.current?.close();
    input.current.insert(token, range);
    const end = range.start + token.text.length;
    selection.current = { start: end, end };
  }

  return <div role="group" aria-label="Định dạng tin nhắn" className="flex items-center gap-1">
    {([{ kind: 'bold', label: 'In đậm', child: <b>B</b> }, { kind: 'italic', label: 'In nghiêng', child: <Italic size={13} aria-hidden="true" /> }, { kind: 'code', label: 'Mã nội dòng', child: <Code size={13}/> }] as const).map(({ kind, label, child }) => (
      <WorkspaceTooltip key={kind} label={label}><button type="button" disabled={disabled} aria-label={label} aria-pressed={active === kind} className={`${icon} aria-pressed:bg-[#c8b2f1]/25 aria-pressed:text-[#f4effa]`} onMouseDown={event => event.preventDefault()} onClick={() => input.current?.toggle(kind)}>{child}</button></WorkspaceTooltip>
    ))}
    <WorkspaceTooltip label="Chèn emoji vào tin nhắn"><button type="button" disabled={disabled} aria-label="Chèn emoji vào tin nhắn" aria-haspopup="dialog" className={icon} onMouseDown={event => event.preventDefault()} onClick={open}><Smile size={13}/></button></WorkspaceTooltip>
    {panel && createPortal(<dialog ref={dialog} aria-label="Chọn emoji" onClose={() => { setPanel(false); setRestore(value => value + 1); }} className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-sm workspace-corner-dialog border border-white/15 bg-[#251e30] p-4 text-sm text-[#f4effa] backdrop:bg-black/65">
      <div className="mb-3 flex items-center justify-between gap-2"><strong>Chọn emoji</strong><WorkspaceTooltip label="Đóng"><button type="button" aria-label="Đóng" className={icon} onClick={() => dialog.current?.close()}><X size={16}/></button></WorkspaceTooltip></div>
      <div className="grid grid-cols-4 gap-2">{emojis.map((emoji, index) => <button autoFocus={index === 0} type="button" key={emoji} className="workspace-action rounded-md bg-white/5 text-lg hover:bg-white/15" onClick={() => insert({ kind: 'text', text: emoji })}>{emoji}</button>)}</div>
    </dialog>, document.getElementById('workspace-popups') ?? document.body)}
  </div>;
}