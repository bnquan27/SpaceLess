export const scenarios=['none','meal','order','expense']
export const actions=['ignore','create','update','clarify','conflict']
export const fields=['none','time','place','item','amount','people','size','quantity','remove','join','leave']
export const targets=['none','single','first','second','last','pair','named','all']
const norm=s=>s.toLowerCase().replaceAll('đ','d').normalize('NFD').replace(/\p{M}/gu,'').replace(/[^a-z0-9]+/g,' ').trim()
const hot=(x,n)=>Array.from({length:n},(_,i)=>Number(i===x))
export function attach(row,d){
  const speaker=row.messages.at(-1).speaker
  const objects=d?[{id:'current',scenario:d.scenario,status:d.locked?'locked':'open',
    name:['','Hẹn ăn','Đơn chung','Chia tiền'][scenarios.indexOf(d.scenario)],
    owner:d.owner===speaker,joined:!!d.participants?.includes(speaker),time:!!d.time,place:!!d.place,
    amount:!!d.amount,people:!!d.people,items:(d.items||[]).map((t,i)=>({
      id:String(i),name:t.name,owner:t.owner===speaker?speaker:null,size:t.size,qty:t.qty
    }))}]:[]
  return {...row,state:{objects,replyTo:undefined}}
}
export function features(row,vectors,base,lexical){
  const last=row.messages.at(-1),card=row.state.objects[0]
  const text=' '+norm(last.text)+' '
  const mine=card?.items.filter(t=>t.owner===last.speaker)||[]
  const hits=mine.filter(t=>text.includes(' '+norm(t.name)+' '))
  const foreign=card?.items.some(t=>!t.owner&&text.includes(' '+norm(t.name)+' '))
  const state=[...hot(scenarios.indexOf(card?.scenario??'none'),4),...hot(Math.min(3,mine.length),4),
    ...hot(Math.min(2,hits.length),3),foreign,card?.status==='locked',card?.owner,card?.joined,
    card?.time,card?.place,card?.amount,card?.people,mine.some(t=>t.qty>1),mine.some(t=>t.size),
    row.messages.at(-2)?.speaker===last.speaker].map(v=>Number(v||0))
  const {logits}=base(row,vectors)
  const vector=vectors.get(last.text)
  const norm2=Math.sqrt(vector.reduce((a,x)=>a+x*x,0))
  return [...Array.from(vector,x=>x/norm2*12),...logits.map(x=>Math.tanh(x/4)),...state,
    ...(lexical?lexical(last.text).map(Number):[])]
}
