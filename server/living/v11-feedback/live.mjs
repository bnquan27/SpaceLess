import {payload} from './model.mjs'

export const liveModel='gemini-4-live'
const host='generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent'

async function upgrade(host,headers){
  const res=await fetch('https://'+host,{headers:{...headers,Upgrade:'websocket'},redirect:'error',signal:AbortSignal.timeout(10000)})
  if(!res.webSocket)throw Object.assign(Error('Live upgrade failed'),{status:res.status})
  return res.webSocket
}

export async function live(state,key,connect=upgrade){
  if(!key)throw Error('Missing Gemini secret')
  const {messages,response_format}=payload(state)
  const start=Date.now()
  const socket=await connect(host,{'x-goog-api-key':key})
  socket.binaryType='arraybuffer'
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>finish(Error('Live timeout')),22000)
    let done=false,sent=false
    const calls=[]
    function finish(error,usage){
      if(done)return
      done=true
      clearTimeout(timer)
      try{socket.close(1000)}catch{}
      if(error)return reject(error)
      const call=calls.length===1&&calls[0].name==='propose_expense'?calls[0]:null
      resolve({model:liveModel,ms:Date.now()-start,answer:call?.args??null,calls:calls.length,
        usage:{prompt_tokens:usage?.promptTokenCount,completion_tokens:usage?.responseTokenCount,total_tokens:usage?.totalTokenCount}})
    }
    socket.addEventListener('error',()=>finish(Error('Live socket error')))
    socket.addEventListener('close',e=>{
      const reason=String(e.reason||'')
      const category=['location','region','country','api key','permission','quota','limit','authentication','model','json','schema','argument','invalid','unsupported','payload','policy','unavailable'].find(term=>reason.toLowerCase().includes(term))
      finish(Object.assign(Error('Live closed'),{status:e.code===1008?429:e.code,category}))
    })
    socket.addEventListener('message',e=>{
      try{
        const data=JSON.parse(typeof e.data==='string'?e.data:new TextDecoder().decode(e.data))
        if(data.setupComplete&&!sent){
          sent=true
          socket.send(JSON.stringify({realtimeInput:{text:messages[1].content}}))
        }
        if(data.toolCall)calls.push(...data.toolCall.functionCalls)
        if(data.serverContent?.turnComplete)finish(null,data.usageMetadata)
      }catch(err){finish(err)}
    })
    socket.accept?.()
    socket.send(JSON.stringify({setup:{model:'models/'+liveModel,
      tools:[{functionDeclarations:[{name:'propose_expense',description:'Return the decision including none.',parametersJsonSchema:response_format.json_schema}]}],
      systemInstruction:{parts:[{text:messages[0].content+' Always call propose_expense once, including for none. Never speak or produce audio.'}]}}}))
  })
}
