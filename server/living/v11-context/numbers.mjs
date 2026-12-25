const digit=new Map('không một hai ba bốn năm sáu bảy tám chín'.split(' ').map((v,i)=>[v,i]))
function small(s){
  if(/^\d{1,3}$/.test(s))return Number(s)
  const tens=s.match(/^(\S+) chục( rưỡi)?$/u)
  if(tens&&digit.get(tens[1]))return digit.get(tens[1])*10+(tens[2]?5:0)
  if(s.endsWith(' trăm rưỡi')&&digit.get(s.split(' ')[0])&&s.split(' ').length===3)return digit.get(s.split(' ')[0])*100+50
  const words=s.split(' ')
  let n=0
  if(words[1]==='trăm'&&digit.get(words[0])){
    n=digit.get(words.shift())*100
    words.shift()
    if(!words.length)return n
    if(['linh','lẻ'].includes(words[0]))words.shift()
  }
  if(words[0]==='mười'){n+=10;words.shift()}
  else if(words[1]==='mươi'&&digit.get(words[0])>=2){
    n+=digit.get(words.shift())*10
    words.shift()
  }
  if(!words.length)return n||undefined
  if(words.length!==1)return
  const v=digit.get(words[0])??(n%100>=10?({mốt:1,tư:4,lăm:5})[words[0]]:undefined)
  if(Number.isInteger(v))return n+v
}
export function parseValue(field,raw){
  const s=raw.normalize('NFC').toLowerCase().trim().replace(/\s+/gu,' ')
  if(field==='people'){
    if(s==='chia đôi'||s==='đôi')return 2
    return small(s.replace(/ (?:người|bạn|đứa|suất|phần)$/u,''))
  }
  const bare=s.replace(/\s*(?:đồng|đ|vnd|₫)$/u,'')
  if(/^\d{1,3}([.,])\d{3}(?:\1\d{3})*$/u.test(bare))return Number(bare.replace(/[.,]/g,''))
  if(/^\d+$/.test(bare))return Number(bare)
  const compound=bare.match(/^(.+?)\s*(?:triệu|tr)\s+(\d{1,3})(?:\s*(nghìn|ngàn|k))?$/u)
  if(compound){
    const major=small(compound[1])
    if(!major)return
    const tail=compound[2]
    return major*1000000+Number(compound[3]?tail:tail.padEnd(3,'0'))*1000
  }
  const half=bare.match(/^(.+?)\s*(triệu|tr|nghìn|ngàn|k) rưỡi$/u)
  if(half){
    const n=small(half[1])
    if(Number.isInteger(n))return (n+.5)*(['triệu','tr'].includes(half[2])?1e6:1000)
    return
  }
  const m=bare.match(/^(.+?)\s*(k|nghìn|ngàn|tr|triệu)(\d*)$/u)
  if(!m)return
  const places=['tr','triệu'].includes(m[2])?6:3
  const f=m[1].match(/^(\d+)(?:[.,](\d+))?$/)
  const whole=f?Number(f[1]):small(m[1])
  const tail=m[3]||f?.[2]||''
  if(!Number.isInteger(whole)||tail.length>places||m[3]&&(places!==6||!f||f[2]))return
  return whole*10**places+Number(tail.padEnd(places,'0'))
}

const numeric=new Set('không một hai ba bốn năm sáu bảy tám chín mười mươi mốt tư lăm chục trăm nghìn ngàn triệu tỷ rưỡi đôi nửa lần củ'.split(' '))
export function inspect(text){
  const words=[...text.normalize('NFC').toLowerCase().matchAll(/[\p{L}\d₫]+(?:[.,]\d+[\p{L}₫]*)*/gu)]
  const found=[]
  let unresolved=false
  for(let i=0;i<words.length;){
    let hit
    const start=words[i].index
    for(let end=Math.min(i+9,words.length);end>i;end--){
      const last=words[end-1]
      const span=last.input.slice(start,last.index+last[0].length)
      const amount=parseValue('amount',span)
      if(amount>0&&(amount>=1000||/[^\d.,]/u.test(span))){
        hit={field:'amount',operand:amount,span,end}
        break
      }
      const people=parseValue('people',span)
      if(people>0&&(span==='chia đôi'||/ (?:người|bạn|đứa|suất|phần)$/u.test(span)||/^\d+$/u.test(span))){
        if(/^\d+$/u.test(span)&&(/^(?:k|ngàn|nghìn|triệu|tr|đồng|đ|vnd|₫)$/u.test(words[end]?.[0])||/[:/]/.test(last.input[last.index-1]||'')||/[:/]/.test(last.input[last.index+last[0].length]||'')))continue
        hit={field:'people',operand:people,span,end}
        break
      }
    }
    if(hit){
      if(hit.field==='people'&&/^\d+$/u.test(hit.span)&&/^(?:củ|lần|triệu|trăm|chục|ngàn|nghìn|k|tr|tỷ|rưỡi)$/u.test(words[hit.end]?.[0]))unresolved=true
      if(/[-−+×*/:]/.test(words[i].input[start-1]||''))unresolved=true
      found.push(hit)
    }else if(/\p{N}/u.test(words[i][0])||numeric.has(words[i][0]))unresolved=true
    i=hit?.end??i+1
  }
  return {found,unresolved}
}
