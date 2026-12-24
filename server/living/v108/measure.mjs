import fs from 'node:fs'
import {performance} from 'node:perf_hooks'
import {cases,fixture} from './cases.mjs'
import {context} from '../service.mjs'
import {request,models,decode} from './decide.mjs'
import {attach} from '../v101/features.mjs'
import {payload,small} from './small.mjs'

const {CLOUDFLARE_API_TOKEN:token,CLOUDFLARE_ACCOUNT_ID:account}=process.env
if(!token||!account)throw Error('Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN for Workers AI')
const ids={v107:'@cf/baai/bge-m3',...models,small}
const selection=process.argv.slice(2)
const chosen=selection.length?selection:['v107','flash','clef2']
if(!chosen.every(m=>Object.hasOwn(ids,m)))throw Error('Unsupported model')
const results=[]
const file='local-'+Date.now()+'.jsonl'
for(const c of cases.filter(c=>c.split==='test')){
  const {room,items}=fixture(c)
  const row=context(items,room,'11','1')
  const {messages,state}=attach(row,room.draft)
  const text=[...new Set([...messages.map(t=>t.text),...state.objects.map(t=>t.name)])]
  const input=request(row,room.draft)
  for(let i=0;i<chosen.length;i++){
    const k=chosen[(c.id+i)%chosen.length]
    const body=k==='v107'?{text}:k==='small'?payload(input.state):input
    const start=performance.now()
    const res=await fetch('https://api.cloudflare.com/client/v4/accounts/'+encodeURIComponent(account)+'/ai/run/'+ids[k],{
      method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(30000)
    })
    if(!res.ok)throw Error('Workers AI HTTP '+res.status)
    const {result}=await res.json()
    const ms=performance.now()-start
    const answer=k==='v107'?result.data.length:k==='small'?JSON.parse(result.choices[0].message.content):decode(input.questions,result.answers)
    const entry={id:c.id,k,ms,answer}
    fs.appendFileSync(file,JSON.stringify(entry)+'\n')
    results.push(entry)
  }
}
for(const k of chosen){
  const times=results.filter(t=>t.k===k).map(t=>t.ms).sort((a,b)=>a-b)
  console.log(k,times[199],times[379])
}
