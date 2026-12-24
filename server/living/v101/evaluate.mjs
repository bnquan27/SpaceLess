import './freeze.mjs'
import {readFileSync as read,writeFileSync as write,existsSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {SourceTextModule,SyntheticModule} from 'node:vm'
import assert from 'node:assert/strict'
import {handle} from '../service.mjs'
import {classifier} from '../model.mjs'
import * as helpers from '../meals/context.mjs'
import {base,cache,wasm,patterns,json,lines} from './cache.mjs'
import {contextual} from './predict.mjs'
import {attach} from './features.mjs'

const disabled={...helpers,features:()=>[],logit:()=>-Infinity}
const modules=new Map()
function load(url){
  if(modules.has(url.href))return modules.get(url.href)
  let mod
  if(url.pathname.endsWith('/meals/context.mjs')||url.pathname.endsWith('.json')){
    const entries=url.pathname.endsWith('.json')?{default:json(url)}:disabled
    mod=new SyntheticModule(Object.keys(entries),function(){
      for(const [k,v] of Object.entries(entries))this.setExport(k,v)
    },{identifier:url.href})
  }else mod=new SourceTextModule(read(url,'utf8'),{identifier:url.href})
  modules.set(url.href,mod)
  return mod
}
const rules=load(new URL('../service.mjs',import.meta.url))
await rules.link((specifier,ref)=>load(new URL(specifier,ref.identifier)))
await rules.evaluate()
const legacy=classifier(wasm,patterns)
const ai=contextual(wasm,new WebAssembly.Module(read('../target/heads101.wasm')))
const vectors=new Map([...cache('hold1'),...cache('hold2'),...cache('dev')])
const now=Date.parse('2026-12-24T10:00:00+07:00')
Date.now=()=>now
const members=['1','2','3']
const snapshot={profile:{user_id:'1'},rooms:[{room_id:'3',channel_id:'2',type:'TEXT',is_private:false,is_read_only:false}],channels:[{channel_id:'2',role:'CREATOR',members:members.map(user_id=>({user_id}))}]}
const domains={meal:'M',order:'O',expense:'E',none:'N'}
const code=r=>domains[r.scenario]+({ignore:'I',update:'U',create:'C',clarify:'Q',conflict:'X'})[r.action]
const best=a=>a.indexOf(Math.max(...a))
const jobs={}
const spans=existsSync('answers.json')?json('answers.json'):{}
const pending=process.argv.includes('--prepare')
function fixture(c){
  const room={policy:2,members,votes:members,since:now-600000,after:'0',epoch:'session'}
  if(c.s!=='-'){
    const d=room.draft={id:'d',revision:'v',owner:'1',locked:false,items:[],startedAt:now-120000}
    if(c.s.startsWith('M'))Object.assign(d,{scenario:'meal',title:'Hẹn ăn',day:Math.floor(now/86400000)+1,time:'18:00, 25/12/2026',participants:c.s==='MJ'?['2']:['1','2']})
    if(c.s==='E')Object.assign(d,{scenario:'expense',title:'Chia tiền',amount:'500k',people:'6 người'})
    if(c.s.startsWith('O')){
      const items=['Trà vải','Cacao','Matcha'].map((name,i)=>({name,id:String(i+1),qty:2,size:'M',owner:i===2?'2':'1'}))
      Object.assign(d,{scenario:'order',title:'Đơn chung',items:c.s==='O'?items:items.slice(2)})
    }
  }
  const items=c.turns.map((content,i)=>({content,sender_id:['2','3','1'][i],message_id:String(i+1),room_sequence:String(i+1),time_created:new Date(now-3000+i*1000).toISOString()}))
  const row={messages:items.map(m=>({text:m.content,speaker:m.sender_id,at:Date.parse(m.time_created)})),state:{objects:[]}}
  return {room,items,row}
}
async function replay(c,mode){
  const {room,items}=fixture(c)
  const kv=new Map([['room:3',structuredClone(room)]])
  kv.put=(key,v)=>kv.set(key,structuredClone(v))
  const env={API:{fetch:async url=>Response.json(url.endsWith('bootstrap')?snapshot:{items})},AI:{run:async(name,body)=>{
    if(body.text)return {data:body.text.map(t=>vectors.get(t))}
    if(mode==='rules')return {response:'null'}
    jobs[c.id]={name,body}
    if(!pending)assert.equal(typeof spans[c.id],'string','missing extraction '+c.id)
    return {response:spans[c.id]||'null'}
  }}}
  const request=new Request('https://local/rooms/3/predict/3',{method:'POST',headers:{authorization:'Bearer test'}})
  const handler=mode==='rules'?rules.namespace.handle:handle
  const result=await handler(request,env,kv,mode==='rules'?()=>({action:'ignore',scenario:'none'}):mode==='v10'?legacy:ai)
  assert.equal(result.status,200)
  const {draft,question,suggestion,limited}=await result.json()
  assert(!limited)
  const old=room.draft
  const changed=old?.revision!==draft?.revision
  const edit=kv.get('room:3').questions?.['1']
  let actual='NI'
  if(question)actual=domains[edit.replace?.scenario??draft.scenario]+'Q'
  else if(changed)actual=domains[(draft||old).scenario]+(old?'U':'C')
  else if(suggestion?.action==='clarify')actual=domains[suggestion.scenario]+'Q'
  const delta=old?.items.filter(t=>JSON.stringify(t)!==JSON.stringify(draft?.items.find(y=>y.id===t.id)))||[]
  const peer=delta.some(t=>t.owner!=='1')
  const ids=delta.map(t=>t.id).join('')
  return {actual,peer,ids,changed,after:draft,choices:question?.choices}
}
const cases=lines('holdout.jsonl')
const labels=p=>read(p,'utf8').trim().split(/\s+/)
const gold=labels('a101.txt')
assert.deepEqual(gold,labels('b101.txt'))
assert.equal(cases.length,400)
assert.equal(gold.length,400)
const files=['holdout.jsonl','a101.txt','b101.txt','hold1.json','hold1.gz','hold2.json','hold2.gz','evaluate.mjs','cache.mjs']
const lock=Object.fromEntries(files.map(p=>[p,createHash('sha256').update(p.endsWith('.mjs')?read(p,'utf8').replaceAll('\r\n','\n'):read(p)).digest('hex')]))
if(pending&&!existsSync('evaluation-lock.json'))write('evaluation-lock.json',JSON.stringify(lock,null,2))
assert.deepEqual(lock,json('evaluation-lock.json'))
const results=[]
for(const c of cases){
  const v10=await replay(c,'v10')
  if(pending)continue
  const {room,row}=fixture(c)
  const {logits}=base(row,vectors)
  const a=best(logits.slice(4,9))
  const pure=a?'MOE'[best(logits.slice(1,4))]+'ICUQX'[a]:'NI'
  const state=attach(row,room.draft)
  const A=code(legacy(state,vectors))
  const pred=ai(state,vectors)
  const rules=await replay(c,'rules')
  const both=await replay(c,'both')
  const label=gold[c.id-1]
  const expected=label.slice(0,2)
  const correctTarget=label.length!==4||expected!=='OU'||both.ids===(label[3]==='b'?'12':label[3])
  results.push({id:c.id,active:c.s!=='-',expected,label,pure,legacy:v10.actual,rules:rules.actual,A,
    model:code(pred),both:both.actual,correctTarget,detail:both,pred})
}
if(pending){
  write('../target/extract101.json',JSON.stringify(jobs))
  console.log('Requests',Object.keys(jobs).length)
}else{
  const summary={}
  const count=f=>results.filter(f).length
  for(const k of ['pure','rules','legacy','A','model','both']){
    const hit=r=>r[k]===r.expected
    summary[k]={domain:count(r=>r[k][0]===r.expected[0]),exact:count(hit),
      groups:Object.fromEntries([...'MOEN'].map(g=>[g,count(r=>r.expected[0]===g&&hit(r))])),
      empty:count(r=>!r.active&&hit(r)),active:count(r=>r.active&&hit(r)),
      falseWrites:count(r=>r.expected==='NI'&&'CU'.includes(r[k][1])),
      asks:count(r=>r.expected[1]==='Q'&&hit(r))}
  }
  summary.details={questions:count(r=>r.expected[1]==='Q'),wrongTargetWrites:count(r=>!r.correctTarget&&r.detail.changed),
    peer:count(r=>r.detail.peer),unsafe:count(r=>r.expected[1]==='Q'&&r.detail.changed),
    targetHit:count(r=>r.label.length===4&&r.expected==='OU'&&r.correctTarget&&r.both==='OU'),
    targetTotal:count(r=>r.label.length===4&&r.expected==='OU')}
  write('results.jsonl',results.map(r=>JSON.stringify(r)).join('\n')+'\n')
  write('summary.json',JSON.stringify(summary,null,2)+'\n')
  console.log(summary)
}
