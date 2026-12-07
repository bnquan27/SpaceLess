import { useSyncExternalStore } from 'react';

const storageKey = 'spaceless.personal-preferences.v1';
const changed = 'spaceless-personal-preferences-changed';
export const workspaceThemes = {
  moss: 'Rêu đêm',
  ocean: 'Lam sâu',
  copper: 'Đồng hun',
  graphite: 'Than chì',
  'rose-pine': 'Rosé Pine',
  'tokyo-night': 'Tokyo Night',
  'catppuccin-latte': 'Latte',
  'catppuccin-frappe': 'Frappé',
  'catppuccin-macchiato': 'Macchiato',
  catppuccin: 'Mocha',
};
export type WorkspaceTheme = keyof typeof workspaceThemes;
export type PersonalPreferences = {
  theme: WorkspaceTheme;
  condensed: boolean;
  largeChat: boolean;
  reduceMotion: boolean;
  highContrast: boolean;
};
const defaults: PersonalPreferences = { theme: 'catppuccin', condensed: false, largeChat: false, reduceMotion: false, highContrast: false };
let current: PersonalPreferences | undefined;

export function isWorkspaceTheme(value: unknown): value is WorkspaceTheme {
  return typeof value === 'string' && Object.hasOwn(workspaceThemes, value);
}

function read(): PersonalPreferences {
  if (current) return current;
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    current = stored && typeof stored === 'object' ? {
      theme: 'theme' in stored && isWorkspaceTheme(stored.theme) ? stored.theme : defaults.theme,
      condensed: 'condensed' in stored && stored.condensed === true,
      largeChat: 'largeChat' in stored && stored.largeChat === true,
      reduceMotion: 'reduceMotion' in stored && stored.reduceMotion === true,
      highContrast: 'highContrast' in stored && stored.highContrast === true,
    } : defaults;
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

function setPreference<Key extends keyof PersonalPreferences>(key: Key, value: PersonalPreferences[Key]) {
  current = { ...read(), [key]: value };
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
