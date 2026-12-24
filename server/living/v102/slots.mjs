import spans from './spans.json' with {type:'json'}
const [embedding,w,b,out,bias]=spans.weights
const fold=s=>s.toLowerCase().normalize('NFC')
export function span(raw,kind){
  const words=[...raw.matchAll(/[\p{L}\p{M}\d_]+/gu)]
  const ids=[0,0,...words.map(m=>Object.hasOwn(spans.vocab,fold(m[0]))?spans.vocab[fold(m[0])]:2),1,1]
  const chosen=[]
  for(let i=0;i<words.length;i++){
    const x=[...ids.slice(i,i+5).flatMap(id=>embedding[id]),kind==='item'?10000:0]
    const hidden=w.map((row,j)=>Math.max(0,row.reduce((a,v,k)=>a+v*x[k],b[j]*10000)/1e8))
    const logit=out[0].reduce((a,v,j)=>a+v*hidden[j],bias[0])/10000
    if(logit>0)chosen.push(i)
  }
  if(!chosen.length||chosen.at(-1)-chosen[0]+1!==chosen.length)return
  if(kind==='place')while(/^\p{Lu}/u.test(words[chosen.at(-1)+1]?.[0]||''))chosen.push(chosen.at(-1)+1)
  const end=words[chosen.at(-1)]
  const value=raw.slice(words[chosen[0]].index,end.index+end[0].length)
  if(value.length<=60&&/\p{L}/u.test(value)&&!/[\r\n]/.test(value))return value
}

const one=(text,pattern)=>{
  const hits=[...text.matchAll(pattern)]
  return hits.length===1?hits[0]:undefined
}
const number=s=>Number(({một:1,hai:2,ba:3,bốn:4,năm:5})[s]??s)
export function slots(text,scenario){
  const raw=fold(text)
  if(scenario==='expense'){
    const amount=one(raw,/(?<![\d.,-])\d+(?:[.,]\d+)*(?:\s*(?:nghìn|ngàn|triệu|tr\d*|k|đồng|đ|vnd|₫))(?=\s|$|[.,!?])/gu)?.[0]
    const people=one(raw,/(?<![\d-])(\d{1,3}|hai|ba|bốn|năm)\s+(người|đứa|bạn|phần)(?=\s|$|[.,!?])/gu)
    return {amount:amount&&parseInt(amount)>0?amount:undefined,people:people&&number(people[1])>0?number(people[1])+' '+people[2]:undefined}
  }
  if(scenario==='meal')return {place:span(text,'place')}
  const size=one(raw,/(?:^|\s)(?:size\s*)?(xs|xl|s|m|l)(?=\s|$|[.,!?])/gu)?.[1].toUpperCase()
  const qty=one(raw,/(?:^|\s)(\d+|một|hai|ba|bốn|năm)\s*(?:ly|phần|cốc|chai|suất|hộp|cái|tô)(?=\s|$|[.,!?])/gu)
  const notes=raw.match(/ít đá|không đá|nhiều đá|ít đường|không đường|\d+% (?:đường|đá)|thêm trân châu/gu)
  return {name:span(text,'item'),size,qty:qty?number(qty[1]):1,notes:notes?.join(', ')||''}
}
