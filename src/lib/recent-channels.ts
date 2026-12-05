export const recentChannelsKey = (userId: string) => `spaceless.recent-channels.v1:${userId}`;

export function readRecentChannels(key: string) {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (Array.isArray(value)) return [...new Set(value.filter((id): id is string => typeof id === 'string' && /^\d+$/.test(id)))];
  } catch { /* Storage may be unavailable or contain invalid data. */ }
  return [];
}

export function writeRecentChannels(key: string, ids: string[]) {
  try { localStorage.setItem(key, JSON.stringify(ids)); } catch { /* Keep the in-memory history. */ }
}