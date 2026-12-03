import { invoke } from '@tauri-apps/api/core'

export type ConnectionIssue = 'offline' | 'unreachable' | 'unavailable' | 'maintenance' | 'configuration_error'
export type ConnectionStatus = 'ready' | ConnectionIssue

let pending: Promise<ConnectionStatus> | undefined
export function checkConnection(): Promise<ConnectionStatus> {
  return pending ??= invoke<Exclude<ConnectionStatus, 'offline'>>('app_connection_status')
    .then((status): ConnectionStatus => status === 'unreachable' && navigator.onLine === false ? 'offline' : status)
    .catch((): ConnectionStatus => 'configuration_error')
    .finally(() => { pending = undefined })
}