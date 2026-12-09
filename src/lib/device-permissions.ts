import { useEffect, useSyncExternalStore } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';

export type MediaDevice = 'microphone' | 'camera';
type Policy = Record<MediaDevice, boolean>;
type State = { status: 'loading' | 'unsupported' | 'error' } | { status: 'ready'; policy: Policy };
let state: State = { status: 'loading' };
let loading: Promise<void> | undefined;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const snapshot = () => state;
const publish = (next: State) => { state = next; listeners.forEach(listener => listener()); };

export function loadDevicePermissions() {
  return loading ??= (async () => {
    try {
      const policy = isTauri() ? await invoke<Policy | null>('get_device_permissions') : null;
      publish(policy ? { status: 'ready', policy } : { status: 'unsupported' });
    } catch { publish({ status: 'error' }); }
  })();
}

export function mayRequestDevice(device: MediaDevice) {
  return state.status === 'unsupported' || (state.status === 'ready' && state.policy[device]);
}

export async function setDevicePermission(device: MediaDevice, allowed: boolean) {
  const policy = await invoke<Policy>('set_device_permission', { device, allowed });
  publish({ status: 'ready', policy });
}

export function useDevicePermissions() {
  useEffect(() => { void loadDevicePermissions(); }, []);
  return useSyncExternalStore(subscribe, snapshot);
}