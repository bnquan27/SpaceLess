import { useCallback, useRef, useState } from 'react';

/**
 * One async action at a time: idle ⇄ running.
 * `busy` drives the UI; `isRunning()` is the synchronous guard that blocks a second start
 * before React re-renders (double click, Enter + click, a native event arriving mid-request).
 */
export function useExclusiveTask() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(task: () => Promise<T>): Promise<T | undefined> => {
    if (running.current) return undefined;
    running.current = true;
    setBusy(true);
    try { return await task(); }
    finally { running.current = false; setBusy(false); }
  }, []);
  const isRunning = useCallback(() => running.current, []);
  return { busy, run, isRunning };
}
