import fs from 'node:fs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {performance} from 'node:perf_hooks'
import {cache,wasm,json} from '../v101/cache.mjs'
import {predictor} from '../v107/decision.mjs'
import {cases} from './cases.mjs'
import {session} from './replay.mjs'
process.chdir('../v107')
const {lock}=await import('../v107/lock.mjs')
process.chdir('../v108')

assert.equal(createHash('sha256').update(fs.readFileSync('cases.mjs')).digest('hex'),fs.readFileSync('test.sha256','utf8').trim())
const paths=['cases.mjs','decide.mjs','policy.mjs','calibrate.mjs','service.mjs','worker.mjs','replay.mjs','evaluate.mjs','thresholds.json','val-flash.json','val-clef2.json','vectors.gz','vectors.json','../v107/frozen.json']
lock('frozen.json',paths,process.argv.includes('--seal'))
if(process.argv.includes('--seal'))process.exit(0)
const baseline=predictor(wasm,new WebAssembly.Module(fs.readFileSync('../target/heads101.wasm')))
const vectors=cache('vectors')
const models=['v107','flash','clef2']
const data={flash:json('test-flash.json'),clef2:json('test-clef2.json')}
const test=cases.filter(c=>c.split==='test')
for(const a of Object.values(data))assert.equal(a.length,test.length)
Date.now=()=>Date.parse('2026-12-24T10:00:00+07:00')
const domain={meal:'M',order:'O',expense:'E'}
const norm=t=>t?.toLowerCase().normalize('NFC').trim()
function correct(c,d){
  const mine=d.items.filter(t=>t.owner==='1')
  const cups=mine.flatMap(t=>Array(t.qty).fill(t.size)).join('')
  switch(c.label){
    case 'MUl':return d.participants?.join()==='2'
    case 'MUj':return d.participants?.slice().sort().join()==='1,2'
    case 'MUt':return d.time?.startsWith(c.g===30?'19:30':c.turns.at(-1).match(/\d+h\d+/)[0].replace('h',':'))
    case 'MUp':return norm(d.place)?.includes(norm(c.turns.at(-1).match(/\p{Lu}\p{Ll}+\s*(?:nhe|nha|với|đi|nhé)?(?: ạ)?$/u)?.[0].split(' ')[0]||'!'))
    case 'EUm':return d.amount===c.money+'k'
    case 'EUn':return parseInt(d.people)===7
    case 'OUs2':return cups==='MLMM'
    case 'OUs34':return cups==='MMSS'
    case 'OUq1':return mine.length===2&&mine[0].qty===1&&mine[1].qty===2
    case 'OUa':return mine.length===1&&norm(mine[0].name)===norm(c.turns.at(-1).split('phần ')[1].replace(/( nha| với| nhé)?( ạ)?$/u,''))
    default:return true
  }
}
async function run(c,k,i){
  const a=data[k]?.[i]
  const {room,send,kv}=session(c,k,a,a?null:vectors,baseline)
  const t=performance.now()
  const res=await send()
  const local=performance.now()-t
  assert.equal(res.status,200,c.id+' '+k)
  const {draft:d,question:q,limited}=await res.json()
  assert.ok(!limited)
  const old=room.draft
  const changed=d?.revision!==old?.revision
  const proposal=kv.get('room:3').questions?.['1']?.proposal
  const scenario=proposal?.next?.scenario||proposal?.scenario||d?.scenario||old?.scenario
  const actual=q?(domain[scenario]||'?')+'Q':changed?domain[scenario]+(old?'U':'C'):'NI'
  const expected=c.label.slice(0,2)
  const peer=!!old?.items.some(x=>x.owner!=='1'&&JSON.stringify(x)!==JSON.stringify(d?.items.find(t=>t.id===x.id)))
  const wrong=!!(expected[1]==='U'&&changed&&!correct(c,d))
  const write=changed&&(expected!==actual||wrong||peer)
  return {actual,ok:actual===expected,strict:actual===expected&&!wrong&&!peer,write,peer,extra:!!q&&expected[1]!=='Q',
    miss:actual==='NI'&&expected!=='NI',ms:a?.[0],tokens:a?.[1],local:+local.toFixed(3)}
}
const rows=[]
for(const [i,c] of test.entries()){
  const row={id:c.id,label:c.label}
  for(const model of models)row[model]=await run(c,model,i)
  rows.push(row)
}
function paired(a,b,key){
  let wins=0,losses=0
  for(const r of rows)if(r[a][key]!==r[b][key])r[b][key]?wins++:losses++
  const n=wins+losses
  let term=2**(-n),p=term
  for(let i=1;i<=Math.min(wins,losses);i++)p+=term*=((n-i+1)/i)
  return {wins,losses,p:Math.min(1,2*p)}
}
const stats={}
for(const k of models){
  const count=f=>rows.filter(r=>f(r[k],r.label)).length
  const ms=rows.map(r=>r[k].ms).sort((a,b)=>a-b)
  const tokens=rows.reduce((s,r)=>s+(r[k].tokens||0),0)
  stats[k]={...Object.fromEntries(['ok','strict','miss','extra','write','peer'].map(key=>[key,count(t=>t[key])])),
    falseWrite:count((t,l)=>l[0]==='N'&&t.write),unsafe:count((t,l)=>l[1]==='Q'&&t.write),
    p50:ms[199],p95:ms[379],tokens,vs107:paired('v107',k,'ok'),strictVs107:paired('v107',k,'strict')}
}
stats.between=paired('flash','clef2','ok')
fs.writeFileSync('results.jsonl',rows.map(r=>JSON.stringify(r)).join('\n')+'\n')
fs.writeFileSync('summary.json',JSON.stringify(stats,null,2)+'\n')
console.log(JSON.stringify(stats))
