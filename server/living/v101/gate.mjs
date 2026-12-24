import './freeze.mjs'
import assert from 'node:assert/strict'
import {readFileSync as read,writeFileSync as write} from 'node:fs'

const lines=p=>read(p,'utf8').trim().split('\n').map(JSON.parse)
const rows=lines('results.jsonl'),cases=lines('holdout.jsonl')
const labels=read('a101.txt','utf8').trim().split(/\s+/)
assert.equal(rows.length,400)
const updates=rows.filter(r=>r.expected[1]==='U')
function correct(r){
  if(r.both!==r.expected||r.detail.peer||!r.correctTarget)return false
  const d=r.detail.after,raw=cases[r.id-1].turns[2].toLowerCase()
  switch(r.label[2]){
    case 't':{
      const time=raw.match(/(\d{1,2})(?:h|:| giờ )(\d\d)/)
      return !!time&&d.time?.startsWith(time[1].padStart(2,'0')+':'+time[2])
    }
    case 'p':return !!d.place&&raw.includes(d.place.toLowerCase())
    case 'j':return d.participants.includes('1')
    case 'l':return !d.participants.includes('1')
    case 'a':return d.items.some(t=>t.owner==='1'&&t.name&&raw.includes(t.name.toLowerCase()))
    case 'm':return d.amount!=='500k'&&raw.includes(d.amount.toLowerCase())
    case 'n':return d.people!=='6 người'&&raw.includes(d.people.toLowerCase())
    case 's':return d.items.filter(t=>r.detail.ids.includes(t.id)).every(t=>t.size.toLowerCase()===raw.match(/(?:^|\s)(xl|l|s|m)(?=\s|$)/)?.[1])
    case 'q':return d.items.find(t=>t.id===r.label[3])?.qty===(raw.includes('bớt')?1:3)
    case 'r':return !d.items.some(t=>t.id===r.label[3])
    default:throw Error(r.label)
  }
}
for(const [i,r] of rows.entries()){
  assert.equal(r.id,i+1)
  assert.equal(r.label,labels[i])
}
const count=f=>rows.filter(f).length
const hit=r=>r.both===r.expected
const byGroup=Object.fromEntries([...'MOEN'].map(g=>{
  assert.equal(count(r=>r.expected[0]===g),100)
  return [g,count(r=>r.expected[0]===g&&hit(r))]
}))
const q=rows.filter(r=>r.expected[1]==='Q')
const active=count(r=>r.active&&hit(r)),empty=count(r=>!r.active&&hit(r))
const falseWrites=rows.filter(r=>r.expected==='NI'&&r.detail.changed).map(r=>r.id)
const missedValues=updates.filter(r=>hit(r)&&!correct(r)).map(r=>r.id)
const checks={total:count(hit)>=368,domains:count(r=>r.both[0]===r.expected[0])>=380,
  groups:Object.values(byGroup).every(n=>n>=90),active:active>=180,empty:empty>=190,
  clarification:q.length>0&&q.filter(hit).length/q.length>=.9,casual:falseWrites.length<=1,
  peers:!rows.some(r=>r.detail.peer),safeQuestions:!q.some(r=>r.detail.changed),targets:!rows.some(r=>!r.correctTarget&&r.detail.changed)}
const report={byGroup,active,empty,falseWrites,missedValues,updates:updates.length,checkedUpdates:updates.filter(correct).length,
  lost:count(r=>r.model===r.expected&&!hit(r)),recovered:count(r=>r.model!==r.expected&&hit(r)),
  checks,pass:Object.values(checks).every(Boolean)}
write('gate.json',JSON.stringify(report,null,2)+'\n')
console.log(report)
if(!report.pass)process.exitCode=1
