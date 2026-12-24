import {lock} from './lock.mjs'
import {readFileSync as read,writeFileSync as write} from 'node:fs'
import assert from 'node:assert/strict'
import {cache,lines,json} from '../v101/cache.mjs'
import {session} from './session.mjs'
import {hold as v105} from '../v105/decision.mjs'
import {hold as v106} from './decision.mjs'
const guard={v105,v106}
const norm=s=>s.normalize('NFC').toLowerCase().trim().replace(/\s+/gu,' ')
const normalize=s=>norm(s).normalize('NFD').replace(/[^a-z0-9đ]/g,'')
const cases=lines('cases.jsonl')
assert.equal(new Set(cases.map(c=>normalize(c.turns[2]))).size,400)
assert.equal(new Set(cases.map(c=>c.turns.slice(0,2).join('|'))).size,400)
const labels=p=>read(p,'utf8').trim().split(/\s+/u)
const a=labels('a106.txt'),b=labels('b106.txt')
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
lock('evaluation.json',['evaluate.mjs','cases.jsonl','a106.txt','b106.txt','rulings.json','blind6A.json','blind6B.json','blind6A.gz','blind6B.gz','../v101/dev.json','../v101/dev.gz','frozen.json'],process.argv.includes('--seal'))
const vectors=new Map([...cache('../v101/dev'),...cache('blind6A'),...cache('blind6B')])
const modes=['v105','v106']
function orderValue(c,label,draft){
  if(!draft||draft.scenario!=='order')return false
  const raw=norm(c.turns[2])
  const own=draft.items.filter(t=>t.owner==='1')
  if(label.startsWith('OUa='))return own.length===1&&norm(own[0].name)===norm(label.slice(4).replaceAll('_',' '))
  if(label[2]==='s'){
    const positions=label[3]==='?'?'34':label.slice(3)
    const size=raw.match(/(?:^|\s)(xl|s|m|l)(?=\s|$)/u)?.[1]?.toUpperCase()
    assert.ok(size)
    const units=own.flatMap(t=>Array(t.qty).fill(t))
    return units.length===4&&units.every((t,i)=>t.name===c.menu[Math.floor(i/2)]&&
      t.size===(positions.includes(String(i+1))?size:'M'))
  }
  const target=label[3]==='?'?'2':label[3]
  const delta=/(?:tăng|thêm) /u.test(raw)?(/(?:2|hai) ly/u.test(raw)?2:1):-1
  return ['1','2'].every((id,i)=>{
    const item=own.find(t=>t.id===id)
    if(label[2]==='r'&&[id,'x'].includes(target))return !item
    return item?.qty===2+(id===target?delta:0)&&item.name===c.menu[i]&&item.size==='M'
  })&&own.length===(label[2]==='r'?(target==='x'?0:1):2)
}
function intact(draft){
  const peer=draft?.items?.filter(t=>t.owner!=='1')
  return peer?.length===1&&peer[0].name==='Matcha'&&peer[0].qty===2&&peer[0].size==='M'
}
async function replay(c,label,mode){
  const {run}=session(c,vectors,null,mode)
  const r=await run()
  r.held=guard[mode](c.turns[2])
  if(label[0]!=='O'||label[1]==='C')return r
  if(c.s==='O0'&&label==='OQs?'){
    r.noTarget=true
    r.checked=!r.changed&&intact(r.after)
    return r
  }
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
    miss:n(r=>r.expected!=='NI'&&r[m].actual==='NI'),
    activeIgnore:metric(r=>r.active&&has(r,'NI'),hit),
    leave:metric(r=>has(r,'MUl'),r=>hit(r)&&r[m].after?.participants?.join()==='2'),
    join:metric(r=>has(r,'MUj'),r=>hit(r)&&r[m].after?.participants?.slice().sort().join()==='1,2'),
    sizes:metric(r=>r.label[2]==='s'&&!r[m].noTarget,r=>hit(r)&&(asks(r)?r[m].resolved:r[m].checked)),
    wrongSizeWrites:n(r=>r.label[2]==='s'&&((r[m].changed&&!r[m].checked)||r[m].resolved===false)),
    extra:n(r=>!asks(r)&&r[m].actual[1]==='Q'),
    extraOnCasual:n(r=>has(r,'NI')&&r[m].actual[1]==='Q'),
    ask:metric(asks,hit),noTarget:metric(r=>r[m].noTarget,r=>hit(r)&&r[m].checked),afterChoice:metric(r=>asks(r)&&!r[m].noTarget,r=>r[m].resolved),
    names:metric(r=>has(r,'OUa'),r=>hit(r)&&r[m].checked),
    quantity:metric(r=>r.label[2]==='q',r=>hit(r)&&(asks(r)?r[m].resolved:r[m].checked)),
    remove:metric(r=>has(r,'OQr'),r=>r[m].resolved),
    wrongQuantityWrites:n(r=>r.label[2]==='q'&&((r[m].changed&&!r[m].checked)||r[m].resolved===false)),
    reportHeld:metric(r=>r.label==='NI+R',r=>r[m].held),
    reportIgnored:metric(r=>r.label==='NI+R',hit),
    reportWrites:metric(r=>r.label==='NI+R',r=>r[m].changed),
    directHeld:metric(r=>r.expected!=='NI',r=>r[m].held),
    directCorrect:metric(r=>r.expected!=='NI',hit),
    falseCreate:metric(r=>has(r,'NI')&&!r.active,r=>r[m].changed),
    falseUpdate:metric(r=>has(r,'NI')&&r.active,r=>r[m].changed),
    falseWrites:n(r=>has(r,'NI')&&r[m].changed),peer:n(r=>r[m].peer),
    unsafe:n(r=>asks(r)&&r[m].changed)
  }
}
write('results.jsonl',rows.map(r=>JSON.stringify(r)).join('\n')+'\n')
write('summary.json',JSON.stringify(stats,null,2)+'\n')
console.log(JSON.stringify(stats))
