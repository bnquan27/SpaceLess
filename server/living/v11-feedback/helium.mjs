import assert from 'node:assert/strict'
import test from 'node:test'
import {gemini,payload} from './model.mjs'
import {session} from './session.mjs'

test('Gemini uses the same input and schema as Llama and never puts the key in the URL',async()=>{
  const state={latest:{key:'m1',text:'Cộng 15k',who:'me'},history:[]}
  const answer='{"kind":"request","op":"amount_add","operand":15000,"targetSource":"m1"}'
  const result=await gemini(state,'test-only',async(url,opts)=>{
    assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/models/gemini-helium:generateContent')
    const body=JSON.parse(opts.body)
    assert.equal(opts.headers['x-goog-api-key'],'test-only')
    assert.deepEqual(body.generationConfig.responseJsonSchema,payload(state).response_format.json_schema)
    assert.deepEqual(JSON.parse(body.contents[0].parts[0].text),state)
    return Response.json({modelVersion:'gemini-helium',candidates:[{content:{parts:[{text:answer}]}}]})
  })
  assert.equal(result.answer,answer)
  await assert.rejects(gemini(state,'test-only',async()=>Response.json({error:{}},{status:429})),{status:429})
})
test('infrastructure errors are separated from edits without a suggestion',async()=>{
  const {send}=session({s:'E',mode:'shadow',turns:['Cộng 15k'],speakers:['1']},'v11',()=>{throw Error('provider')})
  const before=await (await send('1','feedback-on')).json()
  assert.equal((await send()).status,503)
  assert.ok((await send('1','expense',{revision:before.draft.revision,amount:515000,people:6})).ok)
  const r=await (await send('1','shadow-report')).json()
  assert.equal(r.inferenceByCode.invalidResponse,1)
  assert.deepEqual([r.inferenceErrors,r.editsAfterError,r.withoutSuggestion],[1,1,0])
})
