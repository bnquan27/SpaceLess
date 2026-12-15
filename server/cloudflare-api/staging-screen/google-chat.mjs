import { createRemoteJWKSet, jwtVerify } from 'jose';

export const endpoint = 'https://spaceless-staging-api.whgaming200.workers.dev/api/v1/google-chat';
const account = 'service-915584158406@gcp-sa-gsuiteaddons.iam.gserviceaccount.com';
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const domains = new Map([['youtube.com', 'YouTube'], ['github.com', 'GitHub'], ['facebook.com', 'Facebook']]);

async function readJson(stream, limit) {
  if (!stream) throw new Error('Empty body');
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '';
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      limit -= value.byteLength;
      if (limit < 0) throw new Error('Body too large');
      text += decoder.decode(value, {stream:true});
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function metadata(url, request) {
  try {
    const response = await request(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'SpaceLess-Chat-Preview' },
      redirect: 'error', signal: AbortSignal.timeout(3000),
    });
    if (response.ok) return await readJson(response.body, 128 * 1024);
    await response.body?.cancel();
  } catch {}
  return null;
}

function plain(value, limit) {
  return typeof value === 'string' ? Array.from(value.replace(/\s+/g, ' ').trim()).slice(0, limit).join('') : '';
}

async function preview(raw, request) {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const host = url.hostname;
  const domain = [...domains.keys()].find(d => host === d || host.endsWith('.' + d));
  if (!domain) return null;
  const site = domains.get(domain);
  let title = site;
  let subtitle = host;
  const parts = url.pathname.split('/').slice(1);
  if (site === 'YouTube') {
    const id = url.pathname === '/watch' ? url.searchParams.get('v')
      : ['shorts','live','embed'].includes(parts[0]) ? parts[1] : null;
    if (/^[\w-]{11}$/.test(id ?? '')) {
      const canonical = 'https://www.youtube.com/watch?v=' + id;
      const data = await metadata('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(canonical), request);
      title = plain(data?.title, 120) || 'Video YouTube';
      subtitle = plain(data?.author_name, 80) || 'YouTube';
    }
  } else if (site === 'GitHub' && ['github.com','www.github.com'].includes(host)) {
    const [owner, repo] = parts;
    if (/^[a-z0-9][a-z0-9-]{0,38}$/i.test(owner) && /^[a-z0-9_.-]{1,100}$/i.test(repo ?? '') && !/^\.{1,2}$/.test(repo)) {
      title = owner + '/' + repo;
      const data = await metadata('https://api.github.com/repos/' + title, request);
      subtitle = plain(data?.description, 160) || 'GitHub';
    }
  } else if (site === 'Facebook') {
    title = parts.includes('reel') ? 'Facebook Reels' : parts.includes('posts') ? 'Bài viết Facebook' : 'Facebook';
    if (/^[a-z0-9][a-z0-9.]{0,79}$/i.test(parts[0]) && !['l.php','profile.php','reel','share','watch'].includes(parts[0])) {
      subtitle = 'Facebook · ' + parts[0];
    }
  }
  return {
    cardId: 'spaceless-link',
    card: {
      header: { title, subtitle },
      sections: [{ widgets: [{ buttonList: { buttons: [
        { text: 'Mở trên ' + site, onClick: { openLink: { url: url.href } } },
      ] } }] }],
    },
  };
}

export async function googleChat(request, keys = googleKeys, fetchPublic = fetch) {
  const empty = status => new Response(null, {status, headers});
  if (request.method !== 'POST') return empty(405);
  const token = request.headers.get('authorization')?.match(/^Bearer ([\w.-]{1,8192})$/i)?.[1];
  if (!token) return empty(401);
  try {
    const {payload} = await jwtVerify(token, keys, {
      algorithms: ['RS256'], issuer: ['accounts.google.com', 'https://accounts.google.com'],
      audience: endpoint, requiredClaims: ['exp','iat','sub'], clockTolerance: 5,
    });
    if (payload.email !== account || payload.email_verified !== true) return empty(401);
  } catch { return empty(401); }
  let event;
  try { event = await readJson(request.body, 1024 * 1024); } catch { return empty(400); }
  const card = await preview(event?.chat?.messagePayload?.message?.matchedUrl?.url, fetchPublic);
  return Response.json(card ? {
    hostAppDataAction: { chatDataAction: { updateInlinePreviewAction: { cardsV2: [card] } } },
  } : {}, {headers});
}
