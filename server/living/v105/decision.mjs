import {predictor as previous,apply as commit} from '../v104/decision.mjs'

const pause=/ (?:khoan|hoãn|tạm dừng|tạm ngưng|từ từ|chờ (?:đã|chút|xíu)|đợi (?:đã|chút|xíu)|chưa vội|chưa được|chưa nên|để sau|tạm thời chưa) /u
const reported=/ (?:nghe (?:nói|đồn|bảo|kể)|hình như|thấy bảo|người ta (?:nói|bảo)|(?:bên|nhóm|team|phòng|tổ|hội) (?:kia|khác|bên cạnh)|(?:bên|nhóm|team|phòng|tổ|hội) (?!mình |mềnh |ta |chúng ta )(?:\p{L}+ ){1,4}(?:đang|vừa|đã|định|sắp)) /u

export function hold(raw){
  const text=' '+raw.normalize('NFC').toLowerCase().replace(/[^\p{L}\d]+/gu,' ').trim()+' '
  return pause.test(text)||reported.test(text)
}

function apply(room,user,manager,raw,r,at){
  if(hold(raw))return
  return commit(room,user,manager,raw,r,at)
}

export function predictor(encoder,module){
  return Object.assign(previous(encoder,module),{applyDecision:apply})
}
