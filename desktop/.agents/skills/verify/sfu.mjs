import {spawn} from 'node:child_process'
import {setTimeout as wait} from 'node:timers/promises'
import {resolve} from 'node:path'

export async function startSFU(origin,key,secret) {
  const port=Number(new URL(origin).port)
  const config={port,bind_addresses:['127.0.0.1'],keys:{[key]:secret},rtc:{
    tcp_port:0,udp_port:port,use_external_ip:false,enable_loopback_candidate:true,
    ips:{includes:['127.0.0.1/32','192.168.0.0/16','10.0.0.0/8','172.16.0.0/12']}
  }}
  const server=spawn(process.env.SPACELESS_SFU || resolve('.tools/qa/livekit-sfu-1.13.11/livekit-server.exe'),
    ['--config-body',JSON.stringify(config)],{windowsHide:true,stdio:['ignore','ignore','inherit']})
  for(let i=0;i<50 && server.exitCode===null;i++){
    if(await fetch(origin).then(r=>r.ok,()=>false)) return server
    await wait(120)
  }
  server.kill()
  throw Error('Local SFU failed to start')
}
