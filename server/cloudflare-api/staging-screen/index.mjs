import { DurableObject } from 'cloudflare:workers';
import { SignJWT } from 'jose';
import pg from 'pg';

const checkInterval = 15_000;

function roomAdminToken(env, room) {
  if (!env.LIVEKIT_API_KEY || !env.LIVEKIT_API_SECRET) throw new Error('Missing LiveKit credentials');
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ video: { roomAdmin: true, room } })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(env.LIVEKIT_API_KEY)
    .setSubject('')
    .setIssuedAt(now)
    .setNotBefore(now)
    .setExpirationTime(now + 30)
    .sign(new TextEncoder().encode(env.LIVEKIT_API_SECRET));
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
  const token = await roomAdminToken(env, room);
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
