export async function capture(cloudflare,accountId,{schema,data,model}){
  return Promise.all(data.map(async({s,state,hashes})=>{
    const pair=await Promise.all(schema[s].map(async(questions,i)=>{
      const response=await cloudflare.request({method:'POST',path:'/accounts/'+accountId+'/ai/run/'+model,body:{state,questions}})
      if(!response.result?.answers)return {hash:hashes[i],error:response.errors}
      const values={}
      for(const key of Object.keys(questions)){
        const a=response.result.answers[key]
        values[key]=a.type==='choice'?[a.choice,a.probabilities[a.choice]]:[null,a.noul]
      }
      return {hash:hashes[i],values}
    }))
    return {v1081:pair[0],v109:pair[1]}
  }))
}
