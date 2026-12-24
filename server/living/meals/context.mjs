import {lexicalFeatures,project} from '../model.mjs'
import patterns from '../target/patterns.json' with {type:'json'}

const lexical=lexicalFeatures(patterns)
export const venueQuestion=/ở đâu|chỗ nào|địa điểm nào|quán nào|nhà hàng nào|ăn đâu/iu
const dishQuestion=/ăn (?:món )?(?:gì|nào)|món (?:gì|nào)/iu
const reply=/^(?:(?:ok(?:ay|e)?|ừ|được|đồng ý|nhất trí|chốt|quyết định|thống nhất|vậy)[, ]+)*(?:(?:gặp|hẹn) )?(?:ở |tại )?((?:quán|nhà hàng|tiệm|bếp) .+)$/iu
export const namedVenue=text=>text.match(reply)?.[1]
const agreement=/^(?:chốt|thống nhất|quyết định|đồng ý|nhất trí|ok(?:ay|e)?|ừ|được|đổi(?: món)? sang|chuyển sang)(?:[,\s]|$)/iu
const ending=/\s(?:nhé+|nha+|đi|thôi|luôn)[!.,]*$/iu
export const tentative=/[?]|(?:^|\s)(?:hay|hoặc|chưa|đừng|không|ko|k|nếu|chắc là|có lẽ|hình như|thử xem|ai lại|đang nghĩ|tớ nghĩ|hôm qua|hôm kia|đóng cửa|hết bàn|thì sao|được khum|được hong|nhỉ|à)(?=\s|$|[,.!])/iu

export function dishName(text){
  const value=text.match(/(?:^|\s)ăn\s+(.+?)(?=\s+(?:ở|tại|lúc|nhé+|nha+|vào|đi+|đ[eê]+|thôi|luôn|được|tối|trưa|chiều|sáng|ngày|mai|chỗ|hay|\d{1,2}\s*(?:h|giờ|:))(?=\s|$|[?.,!]|\d)|[?.,!]|$)/iu)?.[1]?.trim()
  if(!value||value.length>60||/^(?:chỗ|ở|tại|đâu|quán|gì|chi|nhà hàng|ngoài|chung|với|cùng|nào|lúc|tối|trưa|chiều|sáng|đi|sao|chưa|không|mấy giờ)(?:\s|$)/iu.test(value))return
  return value
}

export function features(base,raw,previous=''){
  const text=raw.trim().replace(/[.,!]+$/,'').trim().replace(/\s+/g,' ')
  const venue=namedVenue(text)
  const name=venue?undefined:dishName(text)
  const repeated=!!name&&/(?:hay|đổi|thử|được không|[?])/iu.test(previous)&&
    dishName(previous.split(/(?:^|\s)(?:hay|hoặc)\s/iu).at(-1))?.toLowerCase()===name.toLowerCase()
  const answered=!!venue&&venueQuestion.test(previous)||
    !!name&&(dishQuestion.test(previous)||repeated)
  const masked=venue?text.replace(venue,'quán'):name?text.replace(name,'món'):text
  return [...project(base,lexical(masked)),+agreement.test(text),+ending.test(text),+answered,+(tentative.test(text)||venueQuestion.test(text)||dishQuestion.test(text)),1]
}

export const logit=(w,x)=>x.reduce((s,v,i)=>s+v*w[i],0)
