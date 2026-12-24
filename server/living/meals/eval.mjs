import {readFileSync} from 'node:fs'
import {advance} from '../draft.mjs'
import assert from 'node:assert/strict'

const read=file=>readFileSync(new URL(file+'.jsonl',import.meta.url),'utf8').trim().split('\n').map(JSON.parse)
const cases=['eval','fresh']
const key=r=>JSON.stringify([r.history,r.text])
const all=[...read('train'),...cases.flatMap(read)]
assert.equal(new Set(all.map(key)).size,all.length)
for(const file of cases)score(file,read(file))
function score(file,rows){
  const at=Date.parse('2026-12-18T17:00:00+07:00')
  const scores={place:[0,0],title:[0,0],hold:[0,0]}
  for(const {history,text,title,place} of rows){
    const room={}
    const ignored={action:'ignore',scenario:'none'}
    advance(room,'1',false,'Tối mai 7h ăn lẩu nhé',ignored,'',at)
    const before={...room.draft}
    const messages=history.map((text,i)=>({at:at+i+1,speaker:'2',text}))
    advance(room,'1',false,text,ignored,'',at+100,messages)
    const d=room.draft
    const key=title?'title':place?'place':'hold'
    const correct=d?.title===(title||before.title)&&d?.place===(place||before.place)&&
      d.time===before.time&&d.expiresAt===before.expiresAt&&(key!=='hold'||before.revision===d.revision)
    scores[key][1]++
    if(correct)scores[key][0]++
    else console.log(text,'=>',d?.title,d?.place,d?.time)
  }
  console.log(file,scores)
  if(!process.argv.includes('--report'))for(const [hits,n] of Object.values(scores))assert.equal(hits,n)
}
