import { useSyncExternalStore } from 'react';

const storageKey = 'spaceless.personal-preferences.v1';
const changed = 'spaceless-personal-preferences-changed';
const defaults = { condensed: false, largeChat: false, reduceMotion: false, highContrast: false };
export type PersonalPreferences = typeof defaults;
type PreferenceKey = keyof PersonalPreferences;
let current: PersonalPreferences | undefined;

function read(): PersonalPreferences {
  if (current) return current;
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    current = {
      condensed: typeof stored === 'object' && stored !== null && 'condensed' in stored && stored.condensed === true,
      largeChat: typeof stored === 'object' && stored !== null && 'largeChat' in stored && stored.largeChat === true,
      reduceMotion: typeof stored === 'object' && stored !== null && 'reduceMotion' in stored && stored.reduceMotion === true,
      highContrast: typeof stored === 'object' && stored !== null && 'highContrast' in stored && stored.highContrast === true,
    };
  } catch { current = defaults; }
  return current;
}

function subscribe(update: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key === storageKey || event.key === null) { current = undefined; update(); }
  };
  window.addEventListener(changed, update);
  window.addEventListener('storage', storage);
  return () => { window.removeEventListener(changed, update); window.removeEventListener('storage', storage); };
}

function setPreference(key: PreferenceKey, enabled: boolean) {
  current = { ...read(), [key]: enabled };
  let persisted = true;
  try { localStorage.setItem(storageKey, JSON.stringify(current)); }
  catch { persisted = false; }
  window.dispatchEvent(new Event(changed));
  return persisted;
}

export function usePersonalPreferences() {
  const preferences = useSyncExternalStore(subscribe, read, () => defaults);
  return [preferences, setPreference] as const;
}
