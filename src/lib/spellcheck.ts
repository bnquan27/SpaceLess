import { useSyncExternalStore } from 'react';

const key = 'spaceless.spellcheck.v1';
const changed = 'spaceless-spellcheck-changed';
let preference: boolean | undefined;

function read() {
  if (preference !== undefined) return preference;
  try { return localStorage.getItem(key) !== 'false'; }
  catch { return true; }
}

function subscribe(update: () => void) {
  const storage = (event: StorageEvent) => { if (event.key === key || event.key === null) { preference = undefined; update(); } };
  window.addEventListener(changed, update);
  window.addEventListener('storage', storage);
  return () => { window.removeEventListener(changed, update); window.removeEventListener('storage', storage); };
}

export function useSpellcheck() {
  const enabled = useSyncExternalStore(subscribe, read, () => true);
  const setEnabled = (value: boolean) => {
    preference = value;
    try { localStorage.setItem(key, String(value)); } catch { /* Keep the preference for this session. */ }
    window.dispatchEvent(new Event(changed));
  };
  return [enabled, setEnabled] as const;
}
