import {predictor as previous,apply as commit} from '../v104/decision.mjs'

import weights from './subject.json' with {type:'json'}
import {features,normalize} from './features.mjs'

const pause=/ (?:khoan|hoãn|tạm dừng|tạm ngưng|từ từ|chờ (?:đã|chút|xíu)|đợi (?:đã|chút|xíu)|chưa vội|chưa được|chưa nên|để sau|tạm thời chưa) /u

export function hold(raw){
  const text=normalize(raw)
  if(pause.test(' '+text+' '))return true
  return features(text).reduce((score,key)=>score+(weights[key]??0),0)>0
}

function apply(room,user,manager,raw,r,at){
  if(hold(raw))return
  return commit(room,user,manager,raw,r,at)
}

export function predictor(encoder,module){
  return Object.assign(previous(encoder,module),{applyDecision:apply})
}
