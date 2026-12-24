import encoder from '../target/encoder.wasm'
import heads from '../target/heads101.wasm'
import {Living as Original} from '../worker.mjs'
import {contextual} from './predict.mjs'

const predict=contextual(encoder,heads)
export {default} from '../worker.mjs'
export class Living extends Original {
  get predictor(){return predict}
}
