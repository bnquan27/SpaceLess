import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes, createHash } from 'node:crypto';
import worker from './whisper.mjs';
import { score } from './score.mjs';

test('scoring preserves Vietnamese accents and counts missing and inserted words', () => {
  assert.equal(score(1,'GỬI ĐI!'.normalize('NFD')).errors,0);
  assert.equal(score(1,'Gui di').errors,2);
  assert.equal(score(1,'').errors,2);
  assert.equal(score(1,'gửi tin nhắn đi ngay').errors,3);
  assert.equal(score(31,'Đừng gửi').sendPhrase,false);
  assert.equal(score(31,'Gửi đi').sendPhrase,true);
});

const token = randomBytes(32).toString('hex');
const mock = {
  TOKEN_HASH:createHash('sha256').update(token).digest('hex'),
  EXPIRES_MS:String(Date.now()+60000),
  AI:{run:async () => {throw Error('unavailable')}}
};
function request(body, key = token) {
  return new Request('https://test.invalid/mochi/transcribe',{method:'POST',body,
    headers:{authorization:'Bearer '+key,'content-type':'audio/pcm;rate=16000'}});
}

test('trial rejects wrong credentials, expiry and malformed or oversized PCM before inference', async () => {
  for (const [body,key,overrides,status] of [
    [2,'invalid',{},401],[2,token,{EXPIRES_MS:'0'},403],[2,token,{EXPIRES_MS:''},403],
    [0,token,{},400],[301,token,{},400],[320002,token,{},413]
  ]) assert.equal((await worker.fetch(request(new Uint8Array(body),key),{...mock,...overrides})).status,status);
});
test('Mochi sends exactly the original mono samples in a 16 kHz WAV to the Vietnamese transcriber', async () => {
  const raw = randomBytes(16000);
  const AI = {async run(model, args) {
    assert.equal(model,'@cf/openai/whisper-large-v3-turbo');
    assert.equal(args.language,'vi');
    assert.equal(args.task,'transcribe');
    const wav = Buffer.from(args.audio,'base64');
    assert.equal(wav.readUInt32LE(24),16000);
    assert.equal(wav.readUInt32LE(40),raw.length);
    assert.deepEqual(wav.subarray(44),raw);
    return {text:'  Gửi đi  ',segments:[{}]};
  }};
  const res = await worker.fetch(request(raw),{...mock,AI});
  assert.equal(res.headers.get('cache-control'),'no-store');
  assert.equal((await res.json()).text,'Gửi đi');
  assert.equal((await worker.fetch(request(raw),mock)).status,502);
});
