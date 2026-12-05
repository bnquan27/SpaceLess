import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';

interface HistoryOptions {
  ready: boolean;
  filtered?: boolean;
  detached?: boolean;
  incomingSequence?: string;
  viewportAtEnd?: MutableRefObject<boolean>;
  markLatestRead?: () => void;
  autoOlder?: () => Promise<void>;
}

export function useScrollAfterSend(conversation: string, messages: readonly { id: string | number }[], options: HistoryOptions) {
  const history = useRef<HTMLDivElement>(null);
  const [pending, setPending] = useState<{ conversation: string; id: string } | null>(null);
  const [jump, setJump] = useState<string>();
  const [position, setPosition] = useState({ away: false, seen: '0' });
  const view = useRef({ conversation, initialized: false, pinned: true, top: 0, anchor: undefined as { id: string; offset: number } | undefined });
  const anchor = (element: HTMLDivElement) => {
    const top = element.getBoundingClientRect().top;
    const row = Array.from(element.querySelectorAll<HTMLElement>('[data-history-message]')).find(node => node.getBoundingClientRect().bottom > top);
    return row ? { id: row.dataset.historyMessage!, offset: row.getBoundingClientRect().top - top } : undefined;
  };
  const observe = (element: HTMLDivElement) => {
    const state = view.current;
    const atEnd = element.scrollHeight - element.clientHeight - element.scrollTop <= 2;
    state.top = element.scrollTop;
    if (options.filtered || !options.ready) { if (options.filtered && options.viewportAtEnd) options.viewportAtEnd.current = false; return; }
    state.pinned = atEnd && !options.detached;
    if (options.viewportAtEnd) options.viewportAtEnd.current = state.pinned;
    state.anchor = state.pinned ? undefined : anchor(element);
    const seen = state.pinned && !document.hidden ? options.incomingSequence : undefined;
    setPosition(previous => {
      const nextSeen = seen ?? previous.seen;
      return previous.away === !state.pinned && previous.seen === nextSeen ? previous : { away: !state.pinned, seen: nextSeen };
    });
    if (state.pinned) options.markLatestRead?.();
  };
  useLayoutEffect(() => {
    if (view.current.conversation !== conversation) {
      view.current = { conversation, initialized: false, pinned: true, top: 0, anchor: undefined };
      setPosition({ away: false, seen: '0' });
    }
    if (pending && pending.conversation !== conversation) setPending(null);
    if (jump && jump !== conversation) setJump(undefined);
    const element = history.current;
    if (!element || !options.ready) return;
    const state = view.current;
    const sent = pending?.conversation === conversation && messages.some(message => String(message.id) === pending.id);
    if (sent || (!options.filtered && !options.detached && (!state.initialized || jump === conversation || state.pinned))) {
      element.scrollTop = element.scrollHeight;
      if (sent) setPending(null);
      if (!options.filtered && !options.detached) { state.initialized = true; if (jump) setJump(undefined); }
    } else if (!options.filtered && state.anchor) {
      const old = state.anchor;
      const row = Array.from(element.querySelectorAll<HTMLElement>('[data-history-message]')).find(node => node.dataset.historyMessage === old.id);
      if (row) element.scrollTop += row.getBoundingClientRect().top - element.getBoundingClientRect().top - old.offset;
    }
    observe(element);
  });
  const visibility = useRef(() => {});
  visibility.current = () => { if (history.current && view.current.initialized) observe(history.current); };
  useEffect(() => {
    const check = () => visibility.current();
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, []);
  return {
    history,
    onScroll: () => {
      const element = history.current;
      if (!element) return;
      const movedUp = element.scrollTop < view.current.top;
      observe(element);
      if (movedUp && element.scrollTop <= 120 && !options.filtered && options.ready) void options.autoOlder?.();
    },
    jumpToLatest: () => { history.current?.focus({ preventScroll: true }); setJump(conversation); },
    showJump: view.current.conversation === conversation && (position.away || !!options.detached),
    hasNew: view.current.conversation === conversation && (BigInt(options.incomingSequence ?? '0') > BigInt(position.seen) || !!options.detached),
    scrollAfterSend: (id: string | number) => setPending({ conversation, id: String(id) }),
  };
}