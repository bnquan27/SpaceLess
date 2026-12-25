import test from 'node:test'
import assert from 'node:assert/strict'
import {cloudflareAI,hydrogen,runHydrogen} from './hydrogen.mjs'
import {session} from './session.mjs'
import {payload} from './model.mjs'

const answer=JSON.stringify({kind:'request',op:'amount_add',operand:30000,targetSource:'m2'})
const response={candidates:[{content:{parts:[{thought:true,text:'omit'},{text:answer}]}}],usageMetadata:{promptTokenCount:50,candidatesTokenCount:20,thoughtsTokenCount:5}}
const setup=run=>{
  const settings={LIVING_PROVIDER:hydrogen,GEMINI_QA_ROOM:'3',GEMINI_QA_MEMBERS:'1,2,3',AI:{run}}
  const s=session({s:'E',mode:'shadow',turns:['Ship 30k','Thêm phí ship'],speakers:['2','1'],settings},'v11',()=>assert.fail())
  return {...s,settings}
}

test('Hydrogen Shadow uses the AI binding only after opt-in and keeps the card unchanged',async()=>{
  const calls=[]
  const {send}=setup(async(...args)=>{calls.push(args);return response})
  const initial=await (await send()).json()
  assert.match(initial.disclosure,/Google Gemini 4 Hydrogen qua Cloudflare/)
  assert.doesNotMatch(initial.disclosure,/Gemini Free/)
  assert.equal(calls.length,0)
  await send('1','feedback-on')
  const result=await (await send()).json()
  assert.equal(calls.length,1)
  assert.equal(calls[0][0],'google/gemini-4-hydrogen')
  assert.equal(JSON.parse(calls[0][1].contents[0].parts[0].text).latest.text,'Thêm phí ship')
  assert.deepEqual(result.draft,initial.draft)
  assert.deepEqual(result.question.choices,['correct','incorrect'])
})

test('Hydrogen rejects unlisted QA and never falls back on failure',async()=>{
  let calls=0
  const {send,settings}=setup(async()=>{calls++;throw Object.assign(Error(),{status:429})})
  await send('1','feedback-on')
  assert.equal((await send()).status,429)
  assert.equal(calls,1)
  settings.GEMINI_QA_MEMBERS='1,2'
  assert.equal((await send()).status,503)
  assert.equal(calls,1)
})

test('REST evaluator and binding use identical native input without sending labels',async()=>{
  const state={latest:{text:'Thêm phí ship',key:'m2'}}
  const config={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_API_TOKEN:'mock'}
  const ai=cloudflareAI(config,async(url,init)=>{
    assert.ok(url.endsWith('/ai/run'))
    const {model,input}=JSON.parse(init.body)
    assert.equal(model,hydrogen)
    assert.equal(input.systemInstruction.parts[0].text,payload(state).messages[0].content)
    assert.deepEqual(input.generationConfig.responseJsonSchema,payload(state).response_format.json_schema)
    assert.deepEqual(JSON.parse(input.contents[0].parts[0].text),state)
    return Response.json({success:true,result:response})
  })
  const r=await runHydrogen(state,ai)
  assert.equal(r.answer,answer)
  assert.equal(r.usage.completion_tokens,25)
  await assert.rejects(runHydrogen(state,cloudflareAI(config,async()=>Response.json({errors:[{code:42}]},{status:402}))),{status:402,code:42})
  await assert.rejects(runHydrogen(state,{run:async()=>({})}),/Missing Hydrogen/)
})
