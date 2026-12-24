import {Session} from 'node:inspector'
import assert from 'node:assert/strict'
import {readFileSync as read,writeFileSync as write} from 'node:fs'

const session=new Session()
const calls=[]
const url=new URL('../model.mjs',import.meta.url)
const source=read(url,'utf8').split('\n')
const lineNumber=source.findIndex(line=>line.includes('let target=null,target_item=null'))
assert.ok(lineNumber>0)
session.connect()
session.post('Debugger.enable')
session.post('Debugger.setBreakpointByUrl',{url:url.href,lineNumber})
session.on('Debugger.paused',({params})=>{
  session.post('Debugger.evaluateOnCallFrame',{callFrameId:params.callFrames[0].callFrameId,expression:'[scenario,action]',returnByValue:true,throwOnSideEffect:true},(error,data)=>{
    calls.push(data?.result?.value)
    session.post('Debugger.resume')
  })
})
try{await import('./run.mjs')}finally{session.disconnect()}
const rows=read('results.jsonl','utf8').trim().split('\n').map(JSON.parse)
assert.equal(calls.length,rows.length)
const predictions=calls.map(([domain,action],i)=>{
  const code=({none:'N',meal:'M',order:'O',expense:'E'})[domain]+({ignore:'I',create:'C',update:'U',clarify:'Q',conflict:'X'})[action]
  assert.match(code,/^[MOEN][ICUQX]$/)
  return {id:i+1,expected:rows[i].expected,code}
})
write('heads.jsonl',predictions.map(x=>JSON.stringify(x)).join('\n')+'\n')
for(const d of ['','M','O','E','N']){
  const subset=predictions.filter(r=>r.expected.startsWith(d))
  console.log(d,subset.length,subset.filter(r=>r.expected[0]===r.code[0]).length,subset.filter(r=>r.expected===r.code).length)
}
