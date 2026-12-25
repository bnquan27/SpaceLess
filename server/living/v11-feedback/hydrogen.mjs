import {payload} from './model.mjs'

export const hydrogen='google/gemini-4-hydrogen'

export async function runHydrogen(state,ai){
  const {messages,response_format}=payload(state)
  const start=Date.now()
  const data=await ai.run(hydrogen,{
    systemInstruction:{parts:[{text:messages[0].content}]},
    contents:[{role:'user',parts:[{text:messages[1].content}]}],
    generationConfig:{responseMimeType:'application/json',responseJsonSchema:response_format.json_schema,
      maxOutputTokens:1024}
  })
  const candidate=data?.candidates?.[0]
  const answer=candidate?.content?.parts?.filter(p=>!p.thought&&p.text).map(p=>p.text).join('')
  if(!answer)throw Error('Missing Hydrogen answer')
  const usage=data.usageMetadata
  return {model:hydrogen,version:data.modelVersion,answer,finish:candidate.finishReason,ms:Date.now()-start,
    usage:{prompt_tokens:usage?.promptTokenCount,completion_tokens:(usage?.candidatesTokenCount??0)+(usage?.thoughtsTokenCount??0),total_tokens:usage?.totalTokenCount}}
}

export function cloudflareAI({CLOUDFLARE_ACCOUNT_ID:id,CLOUDFLARE_API_TOKEN:token},request=fetch){
  if(!/^[a-f0-9]{32}$/i.test(id)||!token)throw Error('Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN for Workers AI')
  return {async run(model,input){
    const res=await request('https://api.cloudflare.com/client/v4/accounts/'+id+'/ai/run',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(110000),
      headers:{authorization:'Bearer '+token,'content-type':'application/json'},
      body:JSON.stringify({model,input})
    })
    const data=await res.json()
    if(!res.ok||data.success===false)throw Object.assign(Error('Cloudflare AI request failed'),{status:res.status,code:data.errors?.[0]?.code})
    return data.result??data
  }}
}
