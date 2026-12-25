const digit=new Map('không một hai ba bốn năm sáu bảy tám chín'.split(' ').map((v,i)=>[v,i]))
function small(s){
  if(/^\d{1,3}$/.test(s))return Number(s)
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
  const m=bare.match(/^(.+?)\s*(k|nghìn|ngàn|tr|triệu)(\d*)$/u)
  if(!m)return
  const places=['tr','triệu'].includes(m[2])?6:3
  const f=m[1].match(/^(\d+)(?:[.,](\d+))?$/)
  const whole=f?Number(f[1]):small(m[1])
  const tail=m[3]||f?.[2]||''
  if(!Number.isInteger(whole)||tail.length>places||m[3]&&(places!==6||!f||f[2]))return
  return whole*10**places+Number(tail.padEnd(places,'0'))
}
