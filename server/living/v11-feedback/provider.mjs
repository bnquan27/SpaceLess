import {hydrogen,runHydrogen} from './hydrogen.mjs'
import {liveModel} from './live.mjs'
import {helium,gemini,model,payload} from './model.mjs'

async function regionalLive(binding,state){
  const response=await binding.fetch('https://living.internal/decision',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(state)
  })
  const data=await response.json()
  if(!response.ok)throw Object.assign(Error('Gemini Live failed'),{status:data.status??response.status,category:data.category})
  if(data.model!==liveModel||data.calls!==1)throw Error('Invalid Live result')
  return data
}

const qa=' Chỉ QA 18+ với dữ liệu giả. Không gửi thông tin cá nhân.'
const free=qa+' Google có thể dùng dữ liệu để cải thiện sản phẩm và người duyệt có thể đọc nội dung.'

export function selectProvider(env,mode,roomId,members){
  const id=env.LIVING_PROVIDER
  const shadow=mode==='shadow'
  if(id==='llama'&&(shadow||mode==='v11')){
    return {
      id,recipient:'Cloudflare Workers AI (Llama 3.3)',
      async answer(state){
        const response=await env.AI.run(model,payload(state))
        return response.choices?.[0]?.message?.content??response.response
      }
    }
  }
  if(!shadow||env.GEMINI_QA_ROOM!==roomId||env.GEMINI_QA_MEMBERS!==members.join(','))return
  if(id===hydrogen&&env.AI?.run){
    return {id,recipient:'Google Gemini 4 Hydrogen qua Cloudflare Workers AI',warning:qa,
      answer:async state=>(await runHydrogen(state,env.AI)).answer}
  }
  const recipient='Google Gemini Free ('+id+')'
  if(id===liveModel&&env.GEMINI_LIVE?.fetch){
    return {id,recipient,warning:free,answer:async state=>(await regionalLive(env.GEMINI_LIVE,state)).answer}
  }
  if(id===helium&&env.GEMINI_API_KEY){
    return {id,recipient,warning:free,answer:async state=>(await gemini(state,env.GEMINI_API_KEY)).answer}
  }
}

export function disclosure(provider,shadow){
  if(!provider)return null
  const prefix='Khi cả phòng đồng ý, '+provider.recipient
  if(!shadow)return prefix+' nhận tối đa 16 tin mới và dữ liệu thẻ. Kết quả được lưu trên Cloudflare và hiện cho cả phòng. Rút đồng ý sẽ xóa thẻ.'
  return prefix+' nhận nội dung tối đa 16 tin mới, tổng tiền và số người để gợi ý riêng. Chỉ sửa tay mới đổi thẻ. Rút đồng ý sẽ xóa thẻ.'+(provider.warning??'')
}
