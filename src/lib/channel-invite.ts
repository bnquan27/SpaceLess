import { isTauri } from '@tauri-apps/api/core';

const codePattern = /^[A-Za-z0-9_-]{1,256}$/;

export function channelInviteUrl(code: string | null | undefined) {
  if (!code || !codePattern.test(code)) return '';
  const origin = isTauri() ? import.meta.env.VITE_SPACELESS_WEB_URL || 'https://spaceless.whgaming200.workers.dev' : window.location.origin;
  try {
    const url = new URL(origin);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') return '';
    return `${url.origin}/invite/${code}`;
  } catch { return ''; }
}

export function channelInviteCode(input: string) {
  const text = input.trim();
  if (codePattern.test(text)) return text;
  try {
    const url = new URL(text);
    if (url.username || url.password || url.search || url.hash) return '';
    if (url.protocol === 'spacelessapp:') {
      const code = url.pathname.slice(1);
      return url.hostname === 'invite' && !url.port && codePattern.test(code) ? code : '';
    }
    if (!['https:', 'http:'].includes(url.protocol)) return '';
    const match = /^\/invite\/([A-Za-z0-9_-]{1,256})$/.exec(url.pathname);
    return match?.[1] ?? '';
  } catch { return ''; }
}
