import {lock} from './lock.mjs'
import {readFileSync as read,writeFileSync as write} from 'node:fs'
import assert from 'node:assert/strict'
import {cache,lines,json} from '../v101/cache.mjs'
import {session} from './session.mjs'
const norm=s=>s.normalize('NFC').toLowerCase().trim().replace(/\s+/gu,' ')
const normalize=s=>norm(s).normalize('NFD').replace(/[^a-z0-9đ]/g,'')
const cases=lines('cases.jsonl')
assert.equal(new Set(cases.map(c=>normalize(c.turns[2]))).size,400)
assert.equal(new Set(cases.map(c=>c.turns.slice(0,2).join('|'))).size,400)
const labels=p=>read(p,'utf8').trim().split(/\s+/u)
const a=labels('a103.txt'),b=labels('b103.txt')
const decisions=json('rulings.json')
const gold=a.map((s,i)=>{
  if(s===b[i])return s
  const choice=decisions[i+1]?.label
  assert.ok([s,b[i]].includes(choice))
  return choice
})
assert.equal(cases.length,400)
assert.equal(a.length,400)
assert.equal(b.length,400)
const count=(xs,f)=>xs.filter(f).length
const po=count(a,(t,i)=>t===b[i])/400
const pe=a.reduce((v,t)=>v+count(b,s=>s===t),0)/160000
const agreement={full:Math.round(po*400),pair:count(a,(s,i)=>s.slice(0,2)===b[i].slice(0,2)),kappa:(po-pe)/(1-pe)}
lock('evaluation.json',['evaluate.mjs','cases.jsonl','a103.txt','b103.txt','rulings.json','novelA.json','novelB.json','novelA.gz','novelB.gz','../v101/dev.json','../v101/dev.gz','frozen.json'],process.argv.includes('--seal'))
const vectors=new Map([...cache('../v101/dev'),...cache('novelA'),...cache('novelB')])
const modes=['v102','v103']
function orderValue(c,label,draft){
  if(!draft||draft.scenario!=='order')return false
  const raw=norm(c.turns[2])
  const own=draft.items.filter(t=>t.owner==='1')
  if(label.startsWith('OUa='))return own.length===1&&norm(own[0].name)===norm(label.slice(4).replaceAll('_',' '))
  const target=label[3]==='?'?'2':label[3]
  const picked=id=>['x','b',id].includes(target)
  const delta=/\b(?:tăng|thêm)(?= )/u.test(raw)?(/(?:2|hai) ly/u.test(raw)?2:1):-1
  const size=raw.match(/(?:^|\s)(xl|s|m|l)(?=\s|$)/u)?.[1]?.toUpperCase()
  return ['1','2'].every(id=>{
    const item=own.find(t=>t.id===id)
    if(picked(id)&&label[2]==='r')return !item
    const qty=2+(picked(id)&&label[2]==='q'?delta:0)
    const expectedSize=picked(id)&&label[2]==='s'?size:'M'
    return item?.qty===qty&&item.size===expectedSize
  })&&own.length===(label[2]==='r'?(target==='x'?0:1):2)
}
function intact(draft){
  const peer=draft?.items?.filter(t=>t.owner!=='1')
  return peer?.length===1&&peer[0].name==='Latte'&&peer[0].qty===2&&peer[0].size==='M'
}
async function replay(c,label,mode){
  const {run}=session(c,vectors,null,mode)
  const r=await run()
  if(label[0]!=='O'||label[1]==='C')return r
  const before=r.after
  r.checked=orderValue(c,label,before)&&intact(before)
  if(label[1]!=='Q'||r.actual!=='OQ')return r
  const s=session(c,vectors,null,mode)
  const {question:q}=await (await s.send()).json()
  if(!q)return r
  const peer=await (await s.send('2','status')).json()
  assert.ok(!peer.question)
  const choice=label[3]==='?'?'2':q.choices.includes('all')?'all':'confirm'
  if(!q.choices.includes(choice))return r
  const data={revision:q.revision,choice,request:q.id}
  assert.equal((await s.send('2','resolve',data)).status,409)
  const res=await s.send('1','resolve',data)
  if(!res.ok)return r
  const {draft}=await res.json()
  r.resolved=orderValue(c,label,draft)&&intact(draft)
  r.peer||=!intact(draft)
  r.remaining=draft.items.filter(t=>t.owner==='1').map(t=>[t.id,t.qty,t.size])
  assert.equal((await s.send('1','resolve',data)).status,409)
  return r
}
const rows=[]
for(const [i,c] of cases.entries()){
  assert.equal(c.id,i+1)
  const label=gold[i],expected=label.slice(0,2)
  const row={id:c.id,label,expected,active:c.s!=='-'}
  for(const mode of modes)row[mode]=await replay(c,label,mode)
  rows.push(row)
}
const stats={agreement}
for(const m of modes){
  const has=(r,k)=>r.label.startsWith(k)
  const hit=r=>r[m].actual===r.expected
  const n=f=>count(rows,f)
  const asks=r=>r.expected[1]==='Q'
  const metric=(take,fn)=>[n(r=>take(r)&&fn(r)),n(take)]
  stats[m]={
    domain:n(r=>r[m].actual[0]===r.expected[0]),exact:n(hit),
    groups:Object.fromEntries([...'MOEN'].map(g=>[g,metric(r=>has(r,g),hit)])),
    empty:metric(r=>!r.active,hit),active:metric(r=>r.active,hit),
    extra:n(r=>!asks(r)&&r[m].actual[1]==='Q'),
    extraOnCasual:n(r=>has(r,'NI')&&r[m].actual[1]==='Q'),
    ask:metric(asks,hit),afterChoice:metric(asks,r=>r[m].resolved),
    names:metric(r=>has(r,'OUa'),r=>hit(r)&&r[m].checked),
    quantity:metric(r=>r.label[2]==='q',r=>hit(r)&&(asks(r)?r[m].resolved:r[m].checked)),
    remove:metric(r=>has(r,'OQr'),r=>r[m].resolved),
    wrongQuantityWrites:n(r=>r.label[2]==='q'&&((r[m].changed&&!r[m].checked)||r[m].resolved===false)),
    falseWrites:n(r=>has(r,'NI')&&r[m].changed),peer:n(r=>r[m].peer),
    unsafe:n(r=>asks(r)&&r[m].changed)
  }
}
write('results.jsonl',rows.map(r=>JSON.stringify(r)).join('\n')+'\n')
write('summary.json',JSON.stringify(stats,null,2)+'\n')
console.log(JSON.stringify(stats))
