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
type BooleanPreference = Exclude<keyof PersonalPreferences, 'theme'>;
// Keep the legacy JSON as a fallback and write each preference independently.
const storageKeyFor = (key: keyof PersonalPreferences) => `${storageKey}.${key}`;
const sessionPreferences: Partial<PersonalPreferences> = {};
let current: PersonalPreferences | undefined;

export function isWorkspaceTheme(value: unknown): value is WorkspaceTheme {
  return typeof value === 'string' && Object.hasOwn(workspaceThemes, value);
}

function readLegacyPreferences(): object {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    return stored && typeof stored === 'object' ? stored : {};
  } catch { return {}; }
}

function readBoolean(key: BooleanPreference, legacy: unknown) {
  const value = localStorage.getItem(storageKeyFor(key));
  if (value === 'true' || value === 'false') return value === 'true';
  return legacy === true;
}

function read(): PersonalPreferences {
  if (current) return current;
  try {
    const legacy = readLegacyPreferences();
    const theme = localStorage.getItem(storageKeyFor('theme'));
    const legacyTheme = 'theme' in legacy && isWorkspaceTheme(legacy.theme) ? legacy.theme : defaults.theme;
    current = {
      theme: isWorkspaceTheme(theme) ? theme : legacyTheme,
      condensed: readBoolean('condensed', 'condensed' in legacy && legacy.condensed),
      largeChat: readBoolean('largeChat', 'largeChat' in legacy && legacy.largeChat),
      reduceMotion: readBoolean('reduceMotion', 'reduceMotion' in legacy && legacy.reduceMotion),
      highContrast: readBoolean('highContrast', 'highContrast' in legacy && legacy.highContrast),
      ...sessionPreferences,
    };
  } catch { current = { ...defaults, ...sessionPreferences }; }
  return current;
}

function subscribe(update: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key === null || event.key === storageKey || event.key.startsWith(`${storageKey}.`)) {
      current = undefined;
      update();
    }
  };
  window.addEventListener(changed, update);
  window.addEventListener('storage', storage);
  return () => { window.removeEventListener(changed, update); window.removeEventListener('storage', storage); };
}

function setPreference<Key extends keyof PersonalPreferences>(key: Key, value: PersonalPreferences[Key]) {
  let persisted = true;
  try {
    localStorage.setItem(storageKeyFor(key), String(value));
    delete sessionPreferences[key];
  } catch {
    sessionPreferences[key] = value;
    persisted = false;
  }
  current = undefined;
  window.dispatchEvent(new Event(changed));
  return persisted;
}

export function usePersonalPreferences() {
  const preferences = useSyncExternalStore(subscribe, read, () => defaults);
  return [preferences, setPreference] as const;
}
