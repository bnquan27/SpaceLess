import assert from 'node:assert/strict'
import {readFileSync as read,writeFileSync as write} from 'node:fs'
import {createHash} from 'node:crypto'
import {SourceTextModule,SyntheticModule} from 'node:vm'
import {fileURLToPath} from 'node:url'
import {gunzipSync} from 'node:zlib'
import {context,handle} from '../service.mjs'
import * as helpers from '../meals/context.mjs'
import {classifier} from '../model.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const hash=p=>createHash('sha256').update(read(p)).digest('hex')
const json=p=>JSON.parse(read(p))
const lines=p=>read(p,'utf8').trim().split('\n').map(JSON.parse)
const files=json('frozen.json')
function integrity(){
  for(const [path,expected] of Object.entries(files.hashes))assert.equal(hash('../'+path),expected,path)
  for(const [path,expected] of Object.entries(json('lock.json')))assert.equal(hash(path),expected,path)
}
integrity()
const cases=lines('cases.jsonl')
const labels=p=>read(p,'utf8').trim().split(/\s+/)
const gold=labels('a.txt')
assert.deepEqual(gold,labels('b.txt'))
assert.equal(cases.length,400)
assert.equal(gold.length,400)
const spans=json('spans.json')
const now=Date.parse('2026-12-24T10:00:00+07:00')
Date.now=()=>now
const texts=[...new Set(cases.flatMap(c=>c.turns))]
const bytes=gunzipSync(read('vectors.gz'))
assert.equal(bytes.length,texts.length*4096)
const vectors=new Map(texts.map((t,i)=>[t,new Float32Array(bytes.buffer,bytes.byteOffset+4096*i,1024)]))
for(const v of vectors.values())assert.ok(v.every(Number.isFinite)&&v.some(x=>x!==0))
const wasm=new WebAssembly.Module(read('../target/encoder.wasm'))
const patterns=json('../target/patterns.json')
const production=classifier(wasm,patterns)
let observed
class Observer extends WebAssembly.Instance {
  constructor(...args){super(...args);observed=this.exports}
}
const probe=new SourceTextModule(read('../model.mjs','utf8'),{context:(await import('node:vm')).createContext({WebAssembly:{Instance:Observer}})})
await probe.link(()=>{throw Error('unexpected dependency')})
await probe.evaluate()
const inspect=probe.namespace.classifier(wasm,patterns)
const codes={none:'N',meal:'M',order:'O',expense:'E'}
const actions={ignore:'I',create:'C',update:'U',clarify:'Q',conflict:'X'}
const best=a=>a.indexOf(Math.max(...a))
function infer(row){
  const routed=inspect(row,vectors)
  const x=new Float32Array(observed.memory.buffer,observed.input(),10)
  const a=best(x.slice(4,9))
  const pure=a?'MOE'[best(x.slice(1,4))]+'ICUQX'[a]:'NI'
  return {pure,v10:codes[routed.scenario]+actions[routed.action]}
}

const disabled={...helpers,features:()=>[],logit:()=>-Infinity}
const modules=new Map()
function load(url){
  if(modules.has(url.href))return modules.get(url.href)
  let mod
  if(url.pathname.endsWith('/meals/context.mjs')||url.pathname.endsWith('.json')){
    const exports=url.pathname.endsWith('.json')?{default:json(url)}:disabled
    mod=new SyntheticModule(Object.keys(exports),function(){
      for(const [k,v] of Object.entries(exports))this.setExport(k,v)
    },{identifier:url.href})
  }else mod=new SourceTextModule(read(url,'utf8'),{identifier:url.href})
  modules.set(url.href,mod)
  return mod
}
const rules=load(new URL('../service.mjs',import.meta.url))
await rules.link((specifier,ref)=>load(new URL(specifier,ref.identifier)))
await rules.evaluate()

function fixture(c){
  const members=['1','2','3']
  const room={policy:2,members,votes:members,since:now-600000,after:'0',epoch:'session'}
  if(c.state){
    const d=room.draft={id:'d',revision:'v',owner:'1',locked:false,items:[],startedAt:now-120000}
    if(c.state.startsWith('Hẹn')){
      Object.assign(d,{scenario:'meal',title:'Hẹn ăn',day:Math.floor(now/86400000)+1,time:'18:00, 25/12/2026',participants:c.state.includes('chưa')?['2']:['1','2']})
    }else if(c.state.startsWith('Gom')){
      Object.assign(d,{scenario:'order',title:'Đơn chung'})
      const value=c.state.split(': ')[1]
      if(value!=='trống')d.items=value.split(',').map((line,i)=>{
        const qty=Number(line.match(/ (\d+)$/)?.[1]||1)
        const size=line.match(/ ([SML])(?: |$)/)?.[1]||''
        const name=line.replace(/ \d+$/,'').replace(/ [SML](?: |$).*/,'')
        return {id:String(i+1),name,size,qty,owner:'1',notes:line.includes('trân châu')?'trân châu':''}
      })
    }else{
      const [,amount,people]=c.state.match(/(\d+k) cho (\d+ người)/)
      Object.assign(d,{scenario:'expense',title:'Chia tiền',amount,people})
    }
  }
  const items=c.turns.map((content,i)=>({content,sender_id:['2','3','1'][i],message_id:String(i+1),room_sequence:String(i+1),time_created:new Date(now-3000+i*1000).toISOString()}))
  return {room,items}
}

async function replay(c,onlyRules,reference){
  const {room,items}=fixture(c)
  const kv=new Map([['room:3',structuredClone(room)]])
  kv.put=(key,v)=>kv.set(key,structuredClone(v))
  const snapshot={profile:{user_id:'1'},rooms:[{room_id:'3',channel_id:'2',type:'TEXT',is_private:false,is_read_only:false}],channels:[{channel_id:'2',role:'CREATOR',members:room.members.map(user_id=>({user_id}))}]}
  let inference=false,extraction=false
  const env={API:{fetch:async url=>Response.json(url.endsWith('bootstrap')?snapshot:{items})},AI:{run:async(name,body)=>{
    if(body.text)return {data:onlyRules?[]:body.text.map(t=>vectors.get(t))}
    if(onlyRules)return {response:'null'}
    extraction=true
    assert.equal(typeof spans[c.id],'string','missing Llama result '+c.id)
    return {response:spans[c.id]}
  }}}
  const request=new Request('https://local/rooms/3/predict/3',{method:'POST',headers:{authorization:'Bearer test'}})
  const handler=onlyRules?rules.namespace.handle:handle
  const result=await handler(request,env,kv,(row,map)=>{
    if(onlyRules)return {action:'ignore',scenario:'none'}
    inference=true
    const raw=production(row,map)
    assert.equal(codes[raw.scenario]+actions[raw.action],reference)
    return raw
  })
  assert.equal(result.status,200,'worker '+c.id)
  const {draft,question,suggestion,limited}=await result.json()
  assert.ok(!limited)
  const changed=room.draft?.revision!==draft?.revision
  const pending=kv.get('room:3').questions?.['1']
  let code='NI'
  if(question)code=codes[pending.replace?.scenario??draft.scenario]+'Q'
  else if(changed)code=codes[(draft||room.draft).scenario]+(room.draft?'U':'C')
  else if(suggestion?.action==='clarify')code=codes[suggestion.scenario]+'Q'
  return {code,changed,inference,extraction}
}
const results=[]
for(const [i,c] of cases.entries()){
  assert.equal(c.id,i+1)
  const {room,items}=fixture(c)
  const row=context(items,room,'3','1')
  const {pure,v10}=infer(row)
  const rule=await replay(c,true,v10)
  const both=await replay(c,false,v10)
  results.push({id:c.id,expected:gold[i],open:!!c.state,group:c.turns[0],pure,rules:rule.code,both:both.code,v10,ruleWrite:rule.changed,bothWrite:both.changed,inference:both.inference,extract:both.extraction})
}
const count=(rows,p)=>rows.filter(p).length
const metrics={}
const categories=[...'MOEN']
for(const k of ['pure','rules','both','v10']){
  const table={}
  for(const [name,rows] of Object.entries({all:results,empty:results.filter(r=>!r.open),active:results.filter(r=>r.open),...Object.fromEntries(categories.map(x=>[x,results.filter(r=>r.expected[0]===x)]))})){
    table[name]=[rows.length,count(rows,r=>r[k][0]===r.expected[0]),count(rows,r=>r[k]===r.expected)]
  }
  const matrix=categories.map(x=>categories.map(y=>count(results,r=>r.expected[0]===x&&r[k][0]===y)))
  metrics[k]={table,matrix,correctClarify:count(results,r=>r.expected[1]==='Q'&&r[k]===r.expected),asked:count(results,r=>r[k][1]==='Q'),falseAsk:count(results,r=>r.expected==='NI'&&r[k][1]==='Q'),falseWrite:count(results,r=>r.expected==='NI'&&'CU'.includes(r[k][1]))}
}
const compare={}
for(const k of ['pure','rules','v10']){
  const right=r=>r[k]===r.expected
  const hybrid=r=>r.both===r.expected
  compare[k]={gains:count(results,r=>!right(r)&&hybrid(r)),losses:count(results,r=>right(r)&&!hybrid(r))}
}
const summary={metrics,compare,usedAI:count(results,r=>r.inference),extractions:count(results,r=>r.extract),answers:count(results,r=>r.expected[1]==='Q')}
assert.equal(count(results,r=>r.expected==='NI'&&r.bothWrite),metrics.both.falseWrite)
assert.equal(count(results,r=>r.expected==='NI'&&r.ruleWrite),metrics.rules.falseWrite)
integrity()
write('summary.json',JSON.stringify(summary,null,2)+'\n')
write('results.jsonl',results.map(r=>JSON.stringify(r)).join('\n')+'\n')
write('results.csv','\uFEFF'+[['id','state','turn1','turn2','turn3','gold','AI','rules','hybrid','V10','AI called','Llama'].join(','),...results.map((r,i)=>[r.id,cases[i].state,...cases[i].turns,r.expected,r.pure,r.rules,r.both,r.v10,r.inference,r.extract].map(x=>'"'+String(x).replaceAll('"','""')+'"').join(','))].join('\r\n')+'\r\n')
console.log(JSON.stringify(summary))
