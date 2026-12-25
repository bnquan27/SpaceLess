import {live} from './live.mjs'

export default {
  async fetch(req,env){
    if(req.method!=='POST'||req.url!=='https://living.internal/decision')return new Response(null,{status:404})
    const state=await req.json()
    try{
      const result=await live(state,env.GEMINI_API_KEY)
      return Response.json(result)
    }catch(e){
      return Response.json({status:e.status,category:e.category},{status:e.status===429?429:502})
    }
  }
}
