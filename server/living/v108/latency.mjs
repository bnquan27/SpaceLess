import {context} from '../service.mjs'
import {cases,fixture} from './cases.mjs'
import {models,decide} from './decide.mjs'
import {attach} from '../v101/features.mjs'
export default {
  async fetch(req,env){
    const [,model,index]=new URL(req.url).pathname.split('/')
    const c=cases[80+Number(index)]
    if(req.method!=='POST'||!c||!['flash','clef2','v107'].includes(model))return new Response(null,{status:400})
    const {room,items}=fixture(c)
    const row=context(items,room,'11','1')
    if(model==='v107'){
      const {messages,state}=attach(row,room.draft)
      const text=[...new Set([...messages.map(t=>t.text),...state.objects.map(t=>t.name)])]
      const data=await env.AI.run('@cf/baai/bge-m3',{text})
      if(data.data?.length!==text.length)throw Error('invalid vector count')
    }else await decide(env.AI,models[model],row,room.draft)
    return new Response('ok')
  }
}
