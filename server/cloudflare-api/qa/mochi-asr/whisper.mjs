const maxBytes = 10 * 32000;

function encode(pcm) {
  const wav = new Uint8Array(44 + pcm.length);
  const header = new DataView(wav.buffer);
  const label = (offset, s) => wav.set(new TextEncoder().encode(s),offset);
  label(0,'RIFF');
  header.setUint32(4, wav.length-8, true);
  label(8,'WAVEfmt ');
  for (const [offset,value] of [[16,16],[24,16000],[28,32000],[40,pcm.length]]) header.setUint32(offset,value,true);
  for (const [offset,value] of [[20,1],[22,1],[32,2],[34,16]]) header.setUint16(offset,value,true);
  label(36,'data');
  wav.set(pcm,44);
  let binary = '';
  for (let i=0;i<wav.length;i+=8192) binary += String.fromCharCode(...wav.subarray(i,i+8192));
  return btoa(binary);
}

export default {
  async fetch(request, env) {
    const reject = status => new Response(null,{status});
    if (new URL(request.url).pathname !== '/mochi/transcribe' || request.method !== 'POST') return reject(404);
    if (!(Number(env.EXPIRES_MS) > Date.now())) return reject(403);
    const key = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('authorization'))?.[1];
    if (!key) return reject(401);
    const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));
    const hash = Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
    if (hash !== env.TOKEN_HASH) return reject(401);
    if (request.headers.get('content-type') !== 'audio/pcm;rate=16000') return reject(415);
    if (Number(request.headers.get('content-length')) > maxBytes) return reject(413);
    const pcm = new Uint8Array(await request.arrayBuffer());
    if (pcm.length > maxBytes) return reject(413);
    if (!pcm.length || pcm.length%2) return reject(400);
    try {
      const input = {audio:encode(pcm), language:'vi', task:'transcribe', vad_filter:false};
      const started = Date.now();
      const {text} = await env.AI.run('@cf/openai/whisper-large-v3-turbo', input);
      return Response.json({text:text.trim(), inferenceMs:Date.now()-started}, {headers:{'Cache-Control':'no-store'}});
    } catch {
      return reject(502);
    }
  }
};
