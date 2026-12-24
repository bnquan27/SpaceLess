import encoder from '../target/encoder.wasm'
import heads from '../target/heads101.wasm'
import {Living as Original} from '../worker.mjs'
import {predictor} from './decision.mjs'

const predict=predictor(encoder,heads)
export {default} from '../worker.mjs'
export class Living extends Original {
  get predictor(){return predict}
}
