import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export function WorkspaceTooltip({ label, children }: { label: string; children: ReactNode }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [visible, setVisible] = useState(false);

  function hide() { window.clearTimeout(timer.current); setVisible(false); }
  function show() { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setVisible(true), 350); }
  useLayoutEffect(() => {
    if (!visible || !anchor.current || !bubble.current) return;
    const from = anchor.current.getBoundingClientRect();
    const to = bubble.current.getBoundingClientRect();
    const x = Math.max(8, Math.min(from.left + (from.width - to.width) / 2, window.innerWidth - to.width - 8));
    const y = from.top >= to.height + 14 ? from.top - to.height - 6 : from.bottom + 6;
    bubble.current.style.left = `${x}px`;
    bubble.current.style.top = `${Math.max(8, Math.min(y, window.innerHeight - to.height - 8))}px`;
  }, [label, visible]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') hide(); };
    document.addEventListener('keydown', escape);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.clearTimeout(timer.current);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, []);
  const portal = anchor.current?.closest('dialog') ?? document.getElementById('workspace-popups') ?? document.body;

  return <span ref={anchor} className="inline-flex shrink-0" onPointerEnter={event => { if (event.pointerType !== 'touch') show(); }} onPointerLeave={hide}
    onFocus={event => { if (event.target.matches(':focus-visible')) show(); }} onBlur={hide} onClick={hide}>
    {children}
    {visible && createPortal(<span ref={bubble} role="tooltip" className="pointer-events-none fixed z-[140] max-w-[calc(100vw-16px)] rounded-md border border-white/20 bg-[#251e30] px-2 py-1 text-xs leading-snug text-[#f4effa] shadow-lg">{label}</span>, portal)}
  </span>;
}