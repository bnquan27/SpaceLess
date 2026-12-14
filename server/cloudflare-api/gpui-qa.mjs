import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, unlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { parseEnv } from 'node:util';

const tools = process.env.SPACELESS_TEST_TOOLS;
const { chromium } = createRequire(import.meta.url)(join(tools, 'playwright'));
const config = parseEnv(await readFile(process.env.SPACELESS_STAGING_ENV, 'utf8'));
const url = new URL(config.LIVEKIT_URL);
assert.equal(url.protocol, 'wss:');
assert.match(url.hostname, /^[a-z0-9-]+\.livekit\.cloud$/);
assert(!url.username && !url.password && !url.port && url.pathname === '/' && !url.search && !url.hash);
assert(config.LIVEKIT_API_KEY && config.LIVEKIT_API_SECRET);
const room = 'gpui-qa-' + randomUUID();
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');

function token(sub, video) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss:config.LIVEKIT_API_KEY, sub, nbf:now-5, exp:now+180, video };
  const data = encode({ alg:'HS256', typ:'JWT' }) + '.' + encode(claims);
  return data + '.' + createHmac('sha256', config.LIVEKIT_API_SECRET).update(data).digest('base64url');
}

function participant(name) {
  return token(name, { roomJoin:true, room, canPublish:true, canSubscribe:true, canPublishData:true });
}

async function manage(method, body) {
  const response = await fetch('https://' + url.host + '/twirp/livekit.RoomService/' + method, {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(12000),
    headers:{ 'Content-Type':'application/json', Authorization:'Bearer ' + token('gpui-fixture',
      method === 'ListRooms' ? { roomList:true } : { roomCreate:true }) },
    body:JSON.stringify(body),
  });
  if (!response.ok) throw Error(method + ' HTTP ' + response.status);
  return response.json();
}

async function startPeer({ host, jwt }) {
  const sdk = window.LivekitClient;
  const peer = window.peer = new sdk.Room({ adaptiveStream:false, dynacast:false });
  const ctx = new AudioContext({ sampleRate:48000 });
  await ctx.resume();
  window.toneChecks = 0;
  peer.on(sdk.RoomEvent.TrackSubscribed, track => {
    if (track.kind !== 'audio') return;
    const element = track.attach();
    element.muted = true;
    document.body.append(element);
    element.play().catch(()=>{});
    const input = ctx.createMediaStreamSource(new MediaStream([track.mediaStreamTrack]));
    const analyser = ctx.createAnalyser();
    const silent = ctx.createGain();
    silent.gain.value = 0;
    input.connect(analyser).connect(silent).connect(ctx.destination);
    window.audioStats={peak:-120,frequency:0,checks:0};
    const samples = new Float32Array(analyser.frequencyBinCount);
    setInterval(() => {
      analyser.getFloatFrequencyData(samples);
      const peak = Math.max(...samples);
      const frequency = samples.indexOf(peak)*ctx.sampleRate/analyser.fftSize;
      window.audioStats.checks++;
      if (peak > window.audioStats.peak) Object.assign(window.audioStats,{peak,frequency});
      if (peak > -55 && Math.abs(frequency-600)<30) window.toneChecks++;
    },100);
  });
  await peer.connect(host,jwt);
  const oscillator = ctx.createOscillator();
  oscillator.frequency.value = 440;
  const output = ctx.createMediaStreamDestination();
  oscillator.connect(output);
  oscillator.start();
  await peer.localParticipant.publishTrack(output.stream.getAudioTracks()[0],{source:sdk.Track.Source.Microphone});
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 360;
  const g = canvas.getContext('2d');
  let index=0;
  setInterval(() => {
    g.fillStyle = 'white';
    g.fillRect(0,0,640,360);
    g.fillStyle = 'black';
    g.fillRect(index*6%640,0,36,360);
    g.font = '42px sans-serif';
    g.fillText('SpaceLess   ' + index++,115,187);
  },1000/30);
  await peer.localParticipant.publishTrack(canvas.captureStream(30).getVideoTracks()[0],{
    source:sdk.Track.Source.Camera, videoCodec:'vp8', simulcast:false, videoEncoding:{maxBitrate:1600000,maxFramerate:30},
  });
}

const resultPath=resolve('desktop/target',room+'.json');
let browser, child, created=false;
try {
  browser = await chromium.launch({headless:true, args:['--autoplay-policy=no-user-gesture-required']});
  const page = await browser.newPage();
  await page.route('http://127.0.0.1:55790/', route => route.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}));
  await page.goto('http://127.0.0.1:55790/');
  await page.addScriptTag({path:resolve('node_modules/livekit-client/dist/livekit-client.umd.js')});
  await manage('CreateRoom',{name:room,empty_timeout:30,max_participants:2});
  created=true;
  await page.evaluate(startPeer,{host:url.origin,jwt:participant('web')});
  console.log('Web peer published synthetic audio and video');
  child = spawn(resolve('desktop/target/debug/spaceless-probe.exe'),['--media'],{
    env:{SPACELESS_REPLAY:'1',SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,LOCALAPPDATA:process.env.LOCALAPPDATA,TEMP:process.env.TEMP,USERPROFILE:process.env.USERPROFILE,SPACELESS_RESULT:resultPath,SPACELESS_PROBE_URL:url.origin,SPACELESS_PROBE_TOKEN:participant('gpui')},
    stdio:['ignore','pipe','ignore'],timeout:70000,
  });
  const exited = once(child,'close');
  const [code] = await exited;
  assert.equal(code,0,'GPUI process');
  const report = JSON.parse(await readFile(resultPath,'utf8'));
  const [detected,stats] = await page.evaluate(()=>[window.toneChecks,window.audioStats]);
  console.log(JSON.stringify({...report, web_600hz_checks:detected,stats}));
  assert.equal(report.error,null);
  assert(report.audio_received>500 && report.audio_sent>500 && detected>50,'bidirectional audio');
  assert(report.elapsed_ms>9000 && report.fps>=24 && report.p95_ms<=85,'video pacing');
} finally {
  if(child && child.exitCode===null) child.kill();
  await unlink(resultPath).catch(()=>{});
  await browser?.close().catch(()=>{});
  if(created) {
    const list=async()=> (await manage('ListRooms',{names:[room]})).rooms??[];
    if((await list()).some(r=>r.name===room)) await manage('DeleteRoom',{room});
    assert(!(await list()).some(r=>r.name===room));
    console.log('Temporary LiveKit room removed');
  }
}
