import { DurableObject } from 'cloudflare:workers';
import { createHmac } from 'node:crypto';
import pg from 'pg';

const stage = 'https://spaceless-staging-api.whgaming200.workers.dev';
const grantLifetime = 90;
const checkInterval = 15_000;
const positiveId = /^[1-9]\d{0,18}$/;
const sessionId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const responseHeaders = { 'Cache-Control': 'no-store' };

function failure(status, code, message) {
  return Response.json({ error: { code, message } }, { status, headers: responseHeaders });
}

function hidden() {
  return failure(404, 'NOT_FOUND', 'Không tìm thấy phiên thoại.');
}

function issue(env, subject, video, lifetime) {
  if (!env.LIVEKIT_API_KEY || !env.LIVEKIT_API_SECRET) throw new Error('Missing LiveKit credentials');
  const now = Math.floor(Date.now() / 1000);
  const header = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9';
  const claims = { iss: env.LIVEKIT_API_KEY, sub: subject, iat: now, nbf: now, exp: now + lifetime, video };
  const signed = `${header}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}`;
  return `${signed}.${createHmac('sha256', env.LIVEKIT_API_SECRET).update(signed).digest('base64url')}`;
}

async function authorized(env, { roomId, voiceId, userId, sid }) {
  const db = new pg.Client({ connectionString: env.DB.connectionString, connectionTimeoutMillis: 4_000, query_timeout: 4_000 });
  try {
    await db.connect();
    const { rowCount } = await db.query(`
      SELECT 1 FROM voice_sessions v
      JOIN authorized_voice_sessions a ON a.id = v.id
      WHERE v.id = $1 AND v.room_id = $2 AND v.user_id = $3 AND v.session_id = $4
        AND v.state IN ('ISSUED', 'CONNECTED')`, [voiceId, roomId, userId, sid]);
    return rowCount === 1;
  } finally {
    await db.end();
  }
}

async function livekit(env, method, { roomId, voiceId }) {
  const room = `room-${roomId}`;
  const url = new URL(`/twirp/livekit.RoomService/${method}`, env.LIVEKIT_URL.replace(/^wss:/, 'https:'));
  const token = issue(env, '', { roomAdmin: true, room }, 30);
  const response = await fetch(url, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(4_000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ room, identity: `voice-${voiceId}-screen` }),
  });
  await response.body?.cancel();
  if (response.status === 404) return false;
  if (!response.ok) throw new Error('LiveKit room service unavailable');
  return true;
}

export class ScreenSession extends DurableObject {
  async grant(session) {
    return this.ctx.blockConcurrencyWhile(async () => {
      if (!await authorized(this.env, session)) return null;
      const token = issue(this.env, `voice-${session.voiceId}-screen`, {
        room: `room-${session.roomId}`, roomJoin: true, canPublish: true,
        canPublishSources: ['screen_share', 'screen_share_audio'], canSubscribe: false, canPublishData: false,
        canUpdateOwnMetadata: false,
      }, grantLifetime);
      const firstCheck = Date.now() + checkInterval;
      await this.ctx.storage.put('session', { ...session, expires: Date.now() + grantLifetime * 1000 + 2_000 });
      await this.ctx.storage.setAlarm(Math.min((await this.ctx.storage.getAlarm()) ?? firstCheck, firstCheck));
      return { livekit_url: this.env.LIVEKIT_URL, livekit_token: token };
    });
  }

  async alarm() {
    await this.ctx.blockConcurrencyWhile(async () => {
      const session = await this.ctx.storage.get('session');
      if (!session) return;
      try {
        const permitted = await authorized(this.env, session);
        if (!permitted) await livekit(this.env, 'RemoveParticipant', session);
        if (Date.now() > session.expires && (!permitted || !await livekit(this.env, 'GetParticipant', session))) {
          await this.ctx.storage.delete('session');
          return;
        }
      } catch {
        // Keep the next check durable across a temporary database or LiveKit error.
      }
      await this.ctx.storage.setAlarm(Date.now() + checkInterval);
    });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const roomId = /^\/api\/v1\/rooms\/([1-9]\d{0,18})\/voice\/screen$/.exec(url.pathname)?.[1];
    const voiceId = url.searchParams.get('voice_session_id');
    if (request.method !== 'POST' || !roomId || !positiveId.test(voiceId ?? '')) return hidden();
    if ([roomId, voiceId].some(id => BigInt(id) > 9223372036854775807n)) return hidden();
    const authorization = request.headers.get('Authorization');
    const token = authorization?.match(/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i)?.[1];
    if (!token || token.length > 2048) return failure(401, 'UNAUTHORIZED', 'Hãy đăng nhập lại.');
    let upstream;
    try {
      upstream = await env.STAGING_API.fetch(`${stage}/api/v1/users/me`, {
        headers: { Authorization: authorization }, redirect: 'manual', signal: AbortSignal.timeout(6_000),
      });
      void upstream.body?.cancel().catch(() => {});
      if ([401, 403, 404].includes(upstream.status)) return failure(401, 'UNAUTHORIZED', 'Hãy đăng nhập lại.');
      if (!upstream.ok) throw new Error('Staging auth unavailable');
    } catch (error) {
      console.warn('GPU screen sign-in check failed', upstream?.status, error.name);
      return failure(503, 'STAGING_AUTH_UNAVAILABLE', 'Chưa xác nhận được tài khoản staging. Vui lòng thử lại.');
    }
    try {
      const { sub: userId, sid: currentSid, jti } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
      const sid = currentSid ?? jti;
      if (typeof userId !== 'string' || !positiveId.test(userId) || typeof sid !== 'string' || !sessionId.test(sid)) {
        return failure(401, 'UNAUTHORIZED', 'Hãy đăng nhập lại.');
      }
      const grant = await env.SCREEN_SESSIONS.getByName(voiceId).grant({ roomId, voiceId, userId, sid });
      return grant ? Response.json(grant, { headers: responseHeaders }) : hidden();
    } catch (error) {
      console.warn('GPU screen grant failed', error.name, /^[A-Z0-9_]{1,24}$/.test(error.code ?? '') ? error.code : undefined);
      return failure(503, 'UNAVAILABLE', 'Chưa cấp được quyền chia sẻ GPU. Vui lòng thử lại.');
    }
  },
};
