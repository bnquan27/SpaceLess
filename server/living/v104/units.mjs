const numbers={một:1,nhất:1,hai:2,ba:3,tư:4,bốn:4,năm:5,sáu:6,bảy:7,tám:8,chín:9,mười:10}
const count=s=>numbers[s]??Number(s)
const rowKinds=['dòng','món','loại']
const token='(ly|cốc|phần|suất|chai|hộp|tô|cái|dòng|món|loại)'
const index='(\\d+|một|nhất|hai|ba|tư|bốn|năm|sáu|bảy|tám|chín|mười)'
const ordinal=new RegExp(' '+token+' (?:thứ|số) '+index+' ')
const edge=new RegExp(' (?:'+index+' )?'+token+' (đầu|cuối|sau cùng) ')

export function range(text,mine){
  const position=text.match(ordinal)
  const ends=text.match(edge)
  if(!position&&!ends)return
  const rows=rowKinds.includes(position?.[1]??ends[2])
  const length=rows?mine.length:mine.reduce((n,t)=>n+t.qty,0)
  const n=position?1:count(ends[1]||1)
  const start=position?count(position[2])-1:ends[3]==='đầu'?0:length-n
  if(!Number.isSafeInteger(n)||!Number.isSafeInteger(start)||n<1||start<0||start+n>length)return null
  let offset=0
  const parts=[]
  for(const item of mine){
    const width=rows?1:item.qty
    const left=Math.max(start-offset,0)
    const right=Math.min(start+n-offset,width)
    if(right>left)parts.push({id:item.id,from:rows?0:left,to:rows?item.qty:right})
    offset+=width
  }
  return parts
}

export function changeParts(d,user,parts,size){
  if(!d||d.locked||d.scenario!=='order'||![null,'XS','S','M','L','XL'].includes(size)||!parts?.length)return false
  const targets=new Map(parts.map(p=>[p.id,p]))
  if(targets.size!==parts.length)return false
  const items=[]
  let changed=false
  for(const item of d.items){
    const part=targets.get(item.id)
    if(!part){items.push(item);continue}
    const {from,to}=part
    if(!item.id||item.owner!==user||!Number.isInteger(from)||!Number.isInteger(to)||
       !Number.isInteger(item.qty)||from<0||to>item.qty||from>=to)return false
    targets.delete(item.id)
    if(size===null){
      const qty=item.qty-(to-from)
      if(qty)items.push({...item,qty})
      changed=true
      continue
    }
    if(item.size===size){items.push(item);continue}
    changed=true
    if(from)items.push({...item,qty:from})
    items.push({...item,id:from?crypto.randomUUID():item.id,qty:to-from,size})
    if(to<item.qty)items.push({...item,id:crypto.randomUUID(),qty:item.qty-to})
  }
  if(targets.size||items.length>50||!changed)return false
  d.items=items
  d.revision=crypto.randomUUID()
  d.pending=null
  return true
}
