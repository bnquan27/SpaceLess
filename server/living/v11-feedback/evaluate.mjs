import {cloudflareAI,hydrogen,runHydrogen} from './hydrogen.mjs'
import {live} from './live.mjs'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
import {readFileSync as read,writeFileSync as write} from 'node:fs'
import {createHash} from 'node:crypto'
import {appendFileSync,existsSync} from 'node:fs'
import {setTimeout as sleep} from 'node:timers/promises'
import {gemini} from './model.mjs'
import {input} from './expense.mjs'
import {session} from './session.mjs'
const hashes=["cdaa6193c7fba28bfa6a0a510ffaafce1d0b939dd7df45c0fdeebad2b88f9d77","9be8dd6cf0c5320d9f2e0af9cb2f7c0ea5aeb1f6487a809c0c1530a3df91cb47","e90648fb52f65a42fd252588589eb72e7c3fbb276ca39c98ba944ce060550842"]
const cases=hashes.flatMap((h,i)=>{
  const b=read('../v11-context/blindCtx'+'ABC'[i]+'.json')
  assert.equal(createHash('sha256').update(b).digest('hex'),h)
  return JSON.parse(b)
})
assert.equal(cases.length,225)
assert.equal(cases.filter(c=>c.op==='none').length,150)
for(const c of cases){
  assert.ok(c.turns.length>=5&&c.turns.length<=15)
  assert.equal(c.turns.length,c.speakers.length)
  assert.equal(c.speakers.at(-1),'1')
  assert.equal(new Set(c.speakers).size,3)
  if(c.op!=='none')assert.ok(c.source>=1&&c.turns.length-c.source>=3)
}
const chats=cases.map(c=>({s:'E',turns:c.turns,speakers:c.speakers}))
const states=chats.map(c=>input({amount:'500k',people:'6 người'},c.turns.map((text,i)=>({speaker:c.speakers[i],text}))))

const useLive=process.argv.includes('--live')
const useHydrogen=process.argv.includes('--hydrogen')
assert.ok(!useHydrogen||!['--live','--helium','--veto'].some(flag=>process.argv.includes(flag)))
const collectable=useHydrogen||useLive||process.argv.includes('--helium')
const prefix=useHydrogen?'hydrogen-':useLive?'live-':collectable?'helium-':''
const fileName=prefix+'answers.jsonl'
const raw=collectable?(existsSync(fileName)?read(fileName,'utf8').trim().split('\n').map(line=>JSON.parse(line)):[]):JSON.parse(read('../v11-context/answers.json'))
if(collectable&&process.argv.includes('--collect')){
  const ai=useHydrogen?cloudflareAI(process.env):null
  if(!ai)assert.ok(process.env.GEMINI_API_KEY)
  const connect=(host,headers)=>new Promise((resolve,reject)=>{
    const WS=createRequire(import.meta.url)(process.env.SPACELESS_TEST_TOOLS?process.env.SPACELESS_TEST_TOOLS+'/ws':'ws')
    const socket=new WS('wss://'+host,{headers,handshakeTimeout:10000})
    socket.once('open',()=>resolve(socket))
    socket.once('error',reject)
  })
  let stopped=false,nextCall=0
  const queue=states.map((_,i)=>i).filter(i=>!raw.some(r=>r.id===i+1))
  async function run(){
    while(queue.length&&!stopped){
      const i=queue.shift()
      let result
      for(let retry=0;!result;retry++){
        if(stopped)return
        const at=Math.max(Date.now(),nextCall)
        nextCall=at+(useHydrogen?1000:useLive?600:13000)
        await sleep(at-Date.now())
        if(stopped)return
        try{result=useHydrogen?await runHydrogen(states[i],ai):useLive?await live(states[i],process.env.GEMINI_API_KEY,connect):await gemini(states[i],process.env.GEMINI_API_KEY)}
        catch(e){
          console.error(i+1,e.status??e.name,e.code,e.limits,e.retry)
          if(useHydrogen)throw e
          if(stopped||retry>=3||e.limits?.some(([id])=>/day/i.test(id))||e.status&&![429,500,502,503,504].includes(e.status)){
            stopped=true
            return
          }
          await sleep(e.status===429?65000:5000*(retry+1))
        }
      }
      appendFileSync(fileName,JSON.stringify({id:i+1,...result})+'\n')
      raw.push({id:i+1,...result})
      if(i%10===0)console.log(i+1,result.ms,result.model)
      await sleep(1000)
    }
  }
  await Promise.all(Array.from({length:useHydrogen?1:4},run))
}
if(collectable){
  if(useHydrogen)assert.ok(raw.every(r=>r.model===hydrogen&&typeof r.answer==='string'))
  raw.sort((a,b)=>a.id-b.id)
  assert.ok(raw.every(r=>Number.isInteger(r.id)&&r.id>=1&&r.id<=cases.length))
  console.log(prefix,raw.length,'of',states.length)
  assert.equal(new Set(raw.map(r=>r.id)).size,raw.length)
}
const partial=collectable&&process.argv.includes('--partial')
if(!partial)assert.equal(raw.length,cases.length)
const answers=new Map(raw.map((r,i)=>[collectable?r.id:i+1,r]))
const rows=[]
for(const [i,c] of cases.entries()){
  if(!answers.has(i+1))continue
  const a=answers.get(i+1).answer
  let r
  try{r=typeof a==='string'?JSON.parse(a):a}catch{}
  const kind=(r?.kind==='request')===(c.op!=='none')
  const direct=r?.kind==='request'
  const operation=r?.op===c.op
  const exact=operation&&(['cancel','none'].includes(c.op)||r.operand===c.operand)
  let equal=false
  const s=session(chats[i],'v11',body=>{
    equal=body.messages[1].content===JSON.stringify(states[i])
    return a
  })
  const res=await s.send()
  assert.ok(equal)
  const {question}=await res.json()
  const veto=/(?:^|[^\p{L}])(?:đừng(?!\s+quên(?=$|[^\p{L}]))|khoan)(?=$|[^\p{L}])/iu.test(c.turns.at(-1))
  const q=process.argv.includes('--veto')&&veto?undefined:question
  assert.equal(s.kv.get('room:3').draft.revision,'v')
  let ok=false,observed=null
  const proof=!!q&&q.sources?.length===2&&q.sources[0].text===c.turns.at(-1)&&q.sources[1].text===c.turns[c.source-1]&&q.sources[1].id===String(c.source)
  if(q){
    const reply=await s.send('1','resolve',{choice:'confirm',request:q.id,revision:q.revision})
    const {draft:d}=await reply.json()
    const [field,mode]=c.op.split('_')
    const before=field==='amount'?500000:6
    const after=mode==='set'?c.operand:before+(mode==='add'?1:-1)*c.operand
    observed=d?[d.amount,d.people]:'cancel'
    ok=proof&&reply.ok&&(c.op==='cancel'?!d:c.op!=='none'&&!!d&&(field==='amount'?d.amount===after+'đ'&&d.people==='6 người':d.people===after+' người'&&d.amount==='500k'))
  }else ok=res.ok&&!!r&&c.op==='none'
  rows.push({id:i+1,proof,source:c.source,found:q?.sources?.[1]?.id,classified:r?.kind,kind,direct,expected:c.op,prediction:r?.op,operation,exact,asked:!!q,observed,ok,error:!res.ok})
}
const count=rs=>({n:rs.length,...Object.fromEntries(['kind','proof','direct','operation','exact','ok','error'].map(k=>[k,rs.filter(x=>x[k]).length])),badConfirm:rs.filter(x=>x.asked&&!x.ok).length,miss:rs.filter(x=>!x.asked&&x.expected!=='none').length})
const summary={overall:count(rows),requests:count(rows.filter(x=>x.expected!=='none')),ordinary:count(rows.filter(x=>x.expected==='none')),groups:Object.fromEntries([...new Set(cases.map(c=>c.op))].map(k=>[k,count(rows.filter(x=>x.expected===k))])),usage:raw.reduce((s,r)=>{for(const k of ['prompt_tokens','completion_tokens','neurons'])s[k]=(s[k]||0)+(r.usage?.[k]??0);return s},{})}
if(useHydrogen&&rows.length){
  for(const file of ['results.json','live-results.json']){
    const baseline=JSON.parse(read(file))
    const paired=rows.map(r=>baseline[r.id-1])
    assert.ok(rows.every((r,i)=>paired[i].id===r.id&&paired[i].expected===r.expected))
    const onlyHydrogen=rows.filter((r,i)=>r.ok&&!paired[i].ok).length
    const onlyBaseline=rows.filter((r,i)=>!r.ok&&paired[i].ok).length
    console.log(file,{...count(paired),onlyHydrogen,onlyBaseline})
  }
}else if(partial){
  const baseline=JSON.parse(read('results.json'))
  console.log('Paired Llama',count(rows.map(r=>baseline[r.id-1])))
}
console.log(JSON.stringify({...summary,groups:undefined,speech:undefined}))
for(const [file,data] of Object.entries({'results.json':rows,'summary.json':summary})){
  const out=JSON.stringify(data,null,2)+'\n'
  if(partial)continue
  const name=prefix+(process.argv.includes('--veto')?'veto-':'')+file
  if(process.argv.includes('--verify'))assert.equal(read(name,'utf8'),out)
  else write(name,out,{flag:'wx'})
}
