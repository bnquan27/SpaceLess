import test from 'node:test'
import assert from 'node:assert/strict'
import {live} from './live.mjs'
import {payload} from './model.mjs'

test('one isolated Live turn with the same schema, rejecting absent or multiple decisions',async()=>{
  for(const n of [1,0,2]){
    const state={latest:{key:'m1',who:'me',text:'Thêm 15k'},history:[]}
    const args={kind:'request',op:'amount_add',operand:15000,targetSource:'m1'}
    const ws=new EventTarget()
    let closed=false
    const send=v=>ws.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(v)}))
    ws.close=()=>{closed=true}
    ws.send=raw=>{
      const msg=JSON.parse(raw)
      if(msg.setup){
        assert.deepEqual(msg.setup.tools[0].functionDeclarations[0].parametersJsonSchema,payload(state).response_format.json_schema)
        send({setupComplete:{}})
      }else{
        assert.deepEqual(JSON.parse(msg.realtimeInput.text),state)
        send({toolCall:{functionCalls:Array(n).fill({name:'propose_expense',args})}})
        send({serverContent:{turnComplete:true}})
      }
    }
    const result=await live(state,'test',async(host,headers)=>{
      assert.equal(headers['x-goog-api-key'],'test')
      assert.ok(!host.includes('test'))
      return ws
    })
    assert.equal(closed,true)
    assert.deepEqual(result.answer,n===1?args:null)
  }
})
