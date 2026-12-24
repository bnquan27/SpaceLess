import {session} from './replay.mjs'
import {cases} from './cases.mjs'
import {readFileSync as read,writeFileSync as write} from 'node:fs'
import assert from 'node:assert/strict'

Date.now=()=>Date.parse('2026-12-24T10:00:00+07:00')
const data=JSON.parse(read('test-small.json'))
const rows=read('results.jsonl','utf8').trim().split('\n').map(JSON.parse)
assert.equal(data.length,400)
const domain={meal:'M',order:'O',expense:'E'}
const output=[]
for(const [i,a] of data.entries()){
  const [ms,tokens,out,operation,direct,field,card,target,model]=a
  const c=cases[80+i]
  assert.equal(c.id,rows[i].id)
  const oneHot=[ms,tokens,operation,1,Number(direct===true),field,1,card,1,target,1]
  const {send,room,kv}=session(c,'clef2',oneHot)
  const response=await send()
  const {draft,question}=await response.json()
  const proposal=kv.get('room:3').questions?.['1']?.proposal
  const group=domain[proposal?.next?.scenario||draft?.scenario||room.draft?.scenario]||'?'
  const changed=draft?.revision!==room.draft?.revision
  const actual=question?group+'Q':changed?group+(room.draft?'U':'C'):'NI'
  const expected=c.label.slice(0,2)
  const ok=actual===expected
  output.push({id:c.id,actual,expected,ok,invalid:!response.ok,model,ms,tokens,out,
    missed:expected!=='NI'&&actual==='NI',extra:expected[1]!=='Q'&&!!question,
    falseWrite:changed&&expected==='NI',unsafe:changed&&expected[1]==='Q'})
}
const stats={}
for(const k of ['ok','missed','extra','falseWrite','unsafe','invalid'])stats[k]=output.filter(t=>t[k]).length
for(const key of ['v107','flash','clef2']){
  const wins=output.filter((t,i)=>t.ok&&!rows[i][key].ok).length
  const losses=output.filter((t,i)=>!t.ok&&rows[i][key].ok).length
  let term=2**(-wins-losses),p=term
  for(let j=1;j<=Math.min(wins,losses);j++)p+=term*=((wins+losses-j+1)/j)
  stats[key]={wins,losses,p:Math.min(1,2*p)}
}
const times=output.map(t=>t.ms).sort((a,b)=>a-b)
stats.p50=times[199]
stats.p95=times[379]
write('small-results.jsonl',output.map(t=>JSON.stringify(t)).join('\n')+'\n')
write('small-summary.json',JSON.stringify(stats,null,2)+'\n')
console.log(JSON.stringify(stats))
