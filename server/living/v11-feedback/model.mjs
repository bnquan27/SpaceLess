import {model,payload} from '../v11-context/model.mjs'
export {model,payload}
export const helium='gemini-helium'

export function geminiInput(state,options){
  const {messages,response_format}=payload(state)
  return {
    systemInstruction:{parts:[{text:messages[0].content}]},
    contents:[{role:'user',parts:[{text:messages[1].content}]}],
    generationConfig:{responseMimeType:'application/json',responseJsonSchema:response_format.json_schema,...options}
  }
}

export async function gemini(state,key,request=fetch){
  if(!key)throw Error('Missing Gemini secret')
  const start=Date.now()
  const res=await request('https://generativelanguage.googleapis.com/v1beta/models/'+helium+':generateContent',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(110000),
    headers:{'Content-Type':'application/json','x-goog-api-key':key},
    body:JSON.stringify(geminiInput(state,{thinkingConfig:{thinkingLevel:'minimal'},maxOutputTokens:256}))
  })
  const data=await res.json()
  if(!res.ok){
    const issues=data.error?.details??[]
    throw Object.assign(Error('Gemini HTTP '+res.status),{status:res.status,
      retry:issues.find(x=>x.retryDelay)?.retryDelay,limits:issues.flatMap(x=>x.violations??[]).map(x=>[x.quotaId,x.quotaValue])})
  }
  const answer=data.candidates?.[0]?.content?.parts?.find(x=>!x.thought&&x.text)?.text
  const usage=data.usageMetadata
  return {model:data.modelVersion,answer,finish:data.candidates?.[0]?.finishReason,ms:Date.now()-start,
    usage:{prompt_tokens:usage?.promptTokenCount,completion_tokens:usage?.candidatesTokenCount,total_tokens:usage?.totalTokenCount}}
}
