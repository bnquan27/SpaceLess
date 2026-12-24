import encoder from '../target/encoder.wasm'
import heads from '../target/heads101.wasm'
import {Living as Original} from '../worker.mjs'
import {fallback} from './fallback.mjs'

const policy=fallback(encoder,heads)
export class Living extends Original {
  get predictor(){return policy}
}
export default {
  fetch(req,env){
    if(!req.headers.get('authorization')?.startsWith('Bearer '))return new Response(null,{status:401})
    return env.LIVING.getByName('v108-calibrated').fetch(req)
  }
}
