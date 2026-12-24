import {extract} from '../v103/extract.mjs'
import {range} from '../v104/units.mjs'
import {schedule} from '../meal.mjs'
const clock=/(?<![\d:])([01]?\d|2[0-3])\s*(?:h(?!\p{L})|giờ|:)\s*(?:([0-5]\d)|(?:rưỡi))?(?!\d)/giu
export function timeValue(text,at,day){
  if([...text.matchAll(clock)].length!==1)return
  const value={day}
  schedule(value,text,at)
  if(value.time)return value
}
export function numericValue(field,text){
  const value=extract(text,'expense')[field]
  if(!value)return
  const rest=text.toLowerCase().replace(value,'')
  if(/\d/u.test(rest)&&!extract(rest,'expense')[field==='amount'?'people':'amount'])return
  return value
}
export function cupOptions(text,mine){
  const choices=new Map()
  const ordinal=/(?:^|\s)(?:(?:ly|cốc)\s+)?(?:thứ|số)\s+(\d+|nhất|một|hai|ba|bốn|tư|năm|sáu|bảy|tám|chín|mười)(?=\s|$)/gu
  for(const [,n] of text.matchAll(ordinal)){
    const part=range(' ly thứ '+n+' ',mine)?.[0]
    if(!part)return []
    const row=mine.find(t=>t.id===part.id)
    const key=part.id+':'+part.from
    choices.set(key,{key,label:row.name+' · ly '+(part.from+1)+'/'+row.qty,part})
  }
  if(!choices.size){
    for(const row of mine){
      const name=' '+row.name.normalize('NFC').toLowerCase()+' '
      if(text.includes(name))choices.set(row.id,{key:row.id,label:row.name+' × '+row.qty,part:{id:row.id,from:0,to:row.qty}})
    }
  }
  return [...choices.values()]
}
