import {dishName,features,logit,namedVenue,tentative,venueQuestion} from './meals/context.mjs'
import model from './target/meal.json' with {type:'json'}

const base=new Float32Array(Uint8Array.from(atob(model.base),c=>c.charCodeAt(0)).buffer)
const dayMs = 86400000
const vietnam = 7 * 3600000
const pad = n => String(n).padStart(2,'0')
const clock = /(?<![\d:])([01]?\d|2[0-3])\s*(?:h(?!\p{L})|giờ|:)\s*(?:([0-5]\d)|(?:rưỡi))?(?!\d)/giu
const period = /(buổi )?(sáng|trưa|chiều|tối|đêm|khuya)(?=\s|[,.!?]|$)/iu
const date = /(?:^|\s)(?:ngày )?(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?(?=$|[\s,.!?])/u
const ask = /ở đâu|chỗ nào|địa điểm nào|quán nào|nhà hàng nào|ăn đâu|mấy giờ|mấy h\b|lúc nào|bao giờ|ngày nào|được kh(?:ông|um|ong)|được (?:ko|k)\b|hay là|hay không|chưa chốt|đừng chốt|chốt chưa|không chốt/iu
const dayWords = /(?:^|\s)(?:hôm |ngày |tối |sáng |chiều |trưa |đêm )?(nay|mai kia|mai|kia|mốt|thứ [2-7]|chủ nhật)(?=[,.!?\s]|$)/iu

function calendar(text,today){
  const explicit=text.match(date)
  if(explicit){
    const [,dd,mm,yyyy]=explicit
    const y=Number(yyyy||new Date(today*dayMs).getUTCFullYear())
    const at=Date.UTC(y,Number(mm)-1,Number(dd))
    if(new Date(at).getUTCMonth()!==Number(mm)-1)return NaN
    return at/dayMs
  }
  const word=text.match(dayWords)?.[1]?.toLowerCase()
  if(!word)return
  if(word==='nay')return today
  if(word==='mai')return today+1
  if(word.startsWith('thứ')||word==='chủ nhật'){
    const weekday=word==='chủ nhật'?0:Number(word.at(-1))-1
    return today+(weekday-new Date(today*dayMs).getUTCDay()+7)%7
  }
  return today+2
}

export function schedule(d,text,at){
  const today=Math.floor((at+vietnam)/dayMs)
  const dateHint=calendar(text,today)
  if(Number.isNaN(dateHint))return
  const part=text.match(period)?.[2]?.toLowerCase()
  const matches=[...text.matchAll(clock)]
  const found=matches.at(-1)
  if(found&&(/^\s*(?:bận|không được|thì không|hủy|không rảnh)/iu.test(text.slice(found.index+found[0].length)) ||
      /(?:không phải|không đi|đừng đổi sang|bận)\s*$/iu.test(text.slice(0,found.index)) ||
      /\d\s*(?:h|giờ|:)\s*\d*\s*(?:hay|hoặc)\s*\d/iu.test(text)))return
  if(!found&&dateHint===undefined&&!part)return
  if(!found&&d.expiresAt&&!/dời|đổi|chuyển|lùi|chốt|hẹn|sang/iu.test(text))return
  const old=d.expiresAt?new Date(d.expiresAt+vietnam):null
  let day=dateHint??d.day??today
  const slot=part||d.period
  if(!old&&!found){
    if(dateHint!==undefined)d.day=dateHint
    if(slot)d.period=slot
    return
  }
  let h=found?Number(found[1]):old.getUTCHours()
  const m=found?Number(found[2]||(/rưỡi/iu.test(found[0])?30:0)):old.getUTCMinutes()
  if(slot==='sáng'&&h===12)h=0
  if(h>0&&h<12){
    if(['chiều','tối','đêm','khuya'].includes(slot)||(slot==='trưa'&&h<=5))h+=12
    else if(!slot&&((old&&old.getUTCHours()>=12)||(!old&&day===today&&day*dayMs+(h*60+m)*60000-vietnam<=at)))h+=12
  }
  if(day===today&&dateHint===undefined&&d.day===undefined&&!slot&&day*dayMs+(h*60+m)*60000-vietnam<=at)day++
  d.day=day
  d.period=part|| (h>=13?'chiều':h===12?'trưa':'sáng')
  d.expiresAt=day*dayMs+(h*60+m)*60000-vietnam
  const local=new Date(day*dayMs)
  d.time=pad(h)+':'+pad(m)+', '+pad(local.getUTCDate())+'/'+pad(local.getUTCMonth()+1)+'/'+local.getUTCFullYear()
}

export function mealInvite(text){
  if(/(?:tối|trưa|chiều|sáng) (?:nay|mai).*(?:đi )?ăn gì/iu.test(text))return true
  return !namedVenue(text)&&!ask.test(text)&&!!dishName(text)&&/(?:đi ăn|hẹn ăn|ăn .+ (?:nhé|nha|đi)|\d+\s*(?:h|giờ|:)|tối nay|sáng mai|trưa nay|chiều nay)/iu.test(text)
}

const confirmPlace=/(?:^|\s)(?:chốt|thống nhất|quyết định|đồng ý|ok(?:ay|e)?|nhất trí)(?:\s|,|$)/iu
function placeName(text){
  if(ask.test(text)||tentative.test(text))return
  const match=text.match(/(?:^|\s)(?:ở|tại|chỗ|địa điểm(?: là)?)\s+(.+)/iu)
    ||text.match(/(?:^|\s)(?:chốt|thống nhất)(?: ăn)?\s+(.+)/iu)
  const value=(namedVenue(text)||match?.[1])?.replace(/^(?:(?:ở|tại|chỗ|địa điểm|ăn|là|chọn|hẹn|gặp|đi)\s+)+/iu,'')
    .split(/\s+(?:nhé|nha|đi|vậy|thôi|luôn|lúc|vào|được|được không|chốt|ok|tối nay|\d{1,2}\s*(?:h|giờ|:))(?=\s|$|[,.!])|[!,;\n]/iu)[0].trim().replace(/[.]+$/,'')
  if(!value||value.length>80||/^(?:đâu|đó|đấy|kia|này|cũ|nào|gì|thế|vậy|luôn|đi|nhé|nha|lại|kèo|lịch|giờ|thời gian|tối|sáng|mai|\d+\s*(?:h|giờ|:)|(?:quán|nhà hàng|chỗ) (?:đó|kia|đấy|này|nào|cũ|khác))(?=\s|$|[,.!?]|\d)/iu.test(value))return
  if(!/(?:^|\s)(?:ở|tại|chỗ|địa điểm|quán|nhà hàng|nhà|phố|đường|tiệm|cổng|trường|bếp)(?:\s|$)/iu.test(text)&&!/^[cC]hốt\s+\p{Lu}/u.test(text))return
  return value
}

const keepPlace=/^(?:(?:vẫn |cứ )?(?:giữ nguyên|giữ)(?: (?:quán|chỗ|địa điểm)(?: cũ| này| đó)?)?|vẫn (?:ở |ăn ở )?(?:quán|chỗ|địa điểm) (?:cũ|đó|này))(?: nhé| nha| đi| thôi)*$/iu
const changePlace=/^(?:chọn|đổi|tìm)(?: sang)? (?:quán|chỗ|địa điểm) khác(?: nhé| nha| đi| thôi)*$/iu

export function resolvePlace(d,keep,at){
  delete d.placeReview
  if(keep){
    if(d.previousPlace)d.place=d.previousPlace
    delete d.selectingPlaceAt
    delete d.previousPlace
  }else{
    d.previousPlace=d.place
    delete d.place
    d.selectingPlaceAt=at
  }
}

function setDish(d,name,unnamed){
  const title='Ăn '+name
  if(d.place&&!unnamed){
    const original=d.placeReview||d.title
    if(original.normalize().toLowerCase()===title.normalize().toLowerCase())delete d.placeReview
    else d.placeReview=original
  }
  d.title=title
}

function venueAnswer(text,d){
  if(text.match(clock)||date.test(text)||dishName(text)||confirmPlace.test(text))return
  const value=text.replace(/\s+(?:nhé+|nha+|đi|ạ|thôi)$/iu,'').replace(/^(?:ở|tại)\s+/iu,'')
  if(!/^[\p{L}\d][\p{L}\d '&-]{1,79}$/u.test(value))return
  if(/^(?:quán |nhà hàng |tiệm |bếp )?(?:gần|bên|cạnh|quanh|đằng|đâu|đó|kia|đấy|này|khác|cũ|mình|tớ|tôi|tui|tao|anh|em|để|tùy|tuỳ|sao|vậy|ừ|chỗ|đi|ăn|hmm|thôi|đang|đợi|chờ|chắc|có|đổi|giữ|chọn|tìm|thử|mai|nay|tối|trưa|sáng|chiều|lúc|mấy|bận|rảnh|ai|gì|vẫn|chốt)(?: |$)/iu.test(value))return
  if(/(?:^| )(?:nhé|nha|nào|được|ổn|nhỉ|sao|rồi|đóng cửa|hết chỗ|đông|ngon|bận|thế|à|chứ|không|đi đâu|ok)(?: |$)/iu.test(value))return
  if(namedVenue(text))return placeName(text)
  if(!/^\p{L}/u.test(value)||(!/^\p{Lu}/u.test(value)&&!/\s(?:nhé+|nha+)$/iu.test(text)))return
  if(d.title.toLowerCase()==='ăn '+value.toLowerCase())return
  return value
}

export function updateMeal(d,raw,at,history){
  const last=history.at(-1)
  const since=d.selectingPlaceAt??d.startedAt
  const previous=last?.at>=since?last.text:''
  const split=raw.match(/^([^.!?\n]+)[.?!\n]+\s*(.+)$/u)
  const inline=split&&venueQuestion.test(split[1])
  const text=(inline?split[2]:raw).trim().replace(/\s+/g,' ')
  if(ask.test(text)||at<d.selectingPlaceAt)return
  const question=text.includes('?')
  if((question&&!mealInvite(text))||tentative.test(text.replace(/\?$/,'')))return
  if((d.placeReview||d.previousPlace)&&keepPlace.test(text))return resolvePlace(d,true,at)
  if(d.placeReview&&changePlace.test(text))return resolvePlace(d,false,at)
  const direct=!question&&(inline||venueQuestion.test(previous))
  const response=direct&&venueAnswer(text,d)
  const venue=response||namedVenue(text)
  const name=venue?undefined:dishName(text)
  const unnamed=d.title==='Hẹn ăn'||/^Ăn (chỗ|ở|gì|tại|quán)( |$)/iu.test(d.title)
  if(!venue||text.match(clock))schedule(d,text,at)
  if(question){
    if(unnamed&&name)d.title='Ăn '+name
    return
  }
  const confirmed=(name||venue)&&logit(model.weights,features(base,text,previous))>=Math.log(2)
  if(name&&(unnamed||confirmed||/(?:đổi|chuyển|chốt)(?: món)?(?: sang)? ăn /iu.test(text)))setDish(d,name,unnamed)
  if(name&&!/(?:^|\s)(?:ở|tại|chỗ|địa điểm)\s/iu.test(text))return
  const choosing=d.placeReview||d.selectingPlaceAt
  const answer=choosing&&/\s(?:nhé+|nha+|đi|thôi|luôn)$/iu.test(text)
  if(!response&&!confirmPlace.test(text)&&(!venue||!(confirmed||answer)||/^(?:quán|nhà hàng|tiệm|bếp) (?:gần|bên|cạnh|quanh|đằng|ở đó)(?: |$)/iu.test(venue)))return
  let place=response||placeName(text)
  if(!place&&!d.placeReview&&/(?:địa điểm|chỗ (?:đó|đấy|này)|quán (?:đó|đấy|này)|ở đó|(?:^| )chốt (?:nhé|luôn|thôi|vậy)$|^chốt$)/iu.test(text)&&!text.match(clock)){
    for(const msg of history.slice().reverse()){
      if(msg.at<since)break
      place=placeName(msg.text)
      if(place)break
    }
  }
  if(place){
    d.place=place
    delete d.placeReview
    delete d.selectingPlaceAt
    delete d.previousPlace
  }
}
