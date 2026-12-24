import {expireDue,nextDeadline} from './deadlines.mjs'
import {DurableObject} from 'cloudflare:workers'
import module from './target/encoder.wasm'
import patterns from './target/patterns.json' with {type:'json'}
import {classifier} from './model.mjs'
import {handle} from './service.mjs'

const predict=classifier(module,patterns)

export class Living extends DurableObject {
  notify(id,version){
    for(const socket of this.ctx.getWebSockets('room:'+id)){
      try{
        socket.send(JSON.stringify({changed:version}))
      }catch{
        socket.close(1011,'Reconnect')
      }
    }
  }

  async alarm(){
    const next=expireDue(this.ctx.storage.kv,{changed:(id,v)=>this.notify(id,v)})
    if(next)await this.ctx.storage.setAlarm(next)
  }

  open(id,user,state){
    const pair=new WebSocketPair()
    this.ctx.acceptWebSocket(pair[1],['room:'+id])
    pair[1].serializeAttachment({id,user})
    pair[1].send(JSON.stringify({state}))
    return new Response(null,{status:101,webSocket:pair[0]})
  }

  async fetch(req){
    try{
      return await this.run(req)
    }catch{
      return new Response(null,{status:503})
    }
  }

  async run(req,user){
    const storage=this.ctx.storage
    const pending=[]
    const response=await handle(req,this.env,storage.kv,this.predictor??predict,{
      user,
      open:(...args)=>this.open(...args),
      changed:(id,v,reschedule)=>{
        if(reschedule){
          const at=nextDeadline(storage.kv)
          pending.push(at?storage.setAlarm(at):storage.deleteAlarm())
        }
        this.notify(id,v)
      }
    })
    await Promise.all(pending)
    return response
  }

  async webSocketMessage(socket,frame){
    if(typeof frame!=='string'||frame.length>16400||!frame.startsWith('Bearer ')){
      socket.close(1008,'Invalid request')
      return
    }
    const {id,user}=socket.deserializeAttachment()
    try{
      const request=new Request('https://living.internal/rooms/'+id+'/status',{
        method:'POST',headers:{authorization:frame}
      })
      const result=await this.run(request,user)
      if(!result.ok)return socket.close(1008,'Access denied')
      socket.send(JSON.stringify({state:await result.json()}))
    }catch{
      socket.close(1011,'Reconnect')
    }
  }

  webSocketClose(socket,code){
    socket.close(code===1000?1000:1001)
  }

  webSocketError(socket){
    socket.close(1011,'Reconnect')
  }
}

export default {
  fetch(req,env){
    if(!req.headers.get('authorization')?.startsWith('Bearer ')) return new Response(null,{status:401})
    return env.LIVING.getByName('v10').fetch(req)
  }
}
