import {slots} from '../v102/slots.mjs'

const units='(?:ly|phần|cốc|chai|suất|hộp|cái|tô|bát|gói|lon|chiếc|ổ|chén|dĩa|đĩa)'
const counted=new RegExp('(?:^|\\s)(\\d+|một|hai|ba|bốn|năm)\\s*'+units+'(?=\\s|$|[.,!?])','giu')
const prefix=/^(?:(?:xin |đăng k[íý] |order |chọn |thêm |đặt |lấy |mua |gọi |ghi |giúp |hộ |dùm |giùm |cho |tên |với |luôn |anh |chị |mình |em |tui |tôi |tớ |t |mk |bạn |con |một |1 |ly |cốc |hộp |phần |suất |tô |chai ))+/iu
const suffix=/(?:\s+(?:cho mình|giúp mình|dùm mình|giùm mình|cho tớ|giúp tớ|giùm em|giúp em|giúp anh|giúp tui|cho em|nhé|nhá|nha|nhe|nhen|với|nè|ạ|đi|size\s*(?:xs|xl|s|m|l)|cỡ\s*(?:xs|xl|s|m|l)|xs|xl|s|m|l|ít đường|ít đá|không đường|không đá|nhiều đá|thêm trân châu|\d+% (?:đường|đá)))+$/iu
const numbers={một:1,hai:2,ba:3,bốn:4,năm:5}
export function extract(raw,scenario){
  const text=raw.normalize('NFC').trim()
  const result=slots(text,scenario)
  if(scenario!=='order')return result
  const hits=[...text.matchAll(counted)]
  if(hits.length>1||/[\n;,+]|\s(?:và|hoặc)\s/iu.test(text))return {...result,name:undefined,ambiguous:true}
  if(hits.length){
    const n=hits[0][1].toLowerCase()
    result.counted=true
    result.qty=numbers[n]??Number(n)
  }
  const cleaned=text.replace(/[.!?]+$/u,'').replace(counted,' ').replace(/\s+/g,' ').trim()
  const body=cleaned.replace(prefix,'').replace(suffix,'').trim()
  const matched=result.name&&body.toLowerCase().includes(result.name.toLowerCase())
  if(body&&body.length<=60&&text.includes(body)&&/\p{L}/u.test(body)&&(matched||hits.length||body!==cleaned)){
    result.name=body
  }else if(!body||!text.includes(body))result.name=undefined
  return result
}