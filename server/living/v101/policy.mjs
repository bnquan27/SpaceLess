const normalize=s=>s.toLowerCase().replaceAll('đ','d').normalize('NFD').replace(/\p{M}/gu,'').replace(/[^a-z0-9]+/g,' ').trim()
const sizes=/\b(xs|xl|s|m|l)\b/gi

export function revise(d,user,picks,change){
  if(!picks.length||new Set(picks).size!==picks.length||d.locked||d.scenario!=='order')return false
  const rows=d.items.filter(t=>picks.includes(t.id))
  if(rows.length!==picks.length||rows.some(t=>t.owner!==user))return false
  if(change.delta&&(!Number.isInteger(change.delta)||rows.some(t=>!Number.isInteger(t.qty)||t.qty+change.delta<1||t.qty+change.delta>50)))return false
  if(change.remove)d.items=d.items.filter(t=>!picks.includes(t.id))
  else if(change.size)for(const t of rows)t.size=change.size
  else if(change.delta)for(const t of rows)t.qty+=change.delta
  else return false
  d.pending=null
  d.revision=crypto.randomUUID()
  return true
}

export function modify(d,user,result,raw){
  const mine=d.items.filter(t=>t.owner===user)
  if(!Number.isFinite(result.confidence)||!mine.length||d.locked||result.confidence<.7)return
  const text=' '+normalize(raw)+' '
  const named=d.items.filter(t=>text.includes(' '+normalize(t.name)+' '))
  if(named.some(t=>t.owner!==user)&&!named.some(t=>t.owner===user))return
  const hits=named.filter(t=>t.owner===user)
  let change
  const variants=text.match(sizes)
  if(result.field==='size'&&variants?.length===1)change={size:variants[0].toUpperCase()}
  if(result.field==='remove'&&/\b(bo|huy|go|xoa)\b/.test(text))change={remove:true}
  if(result.field==='quantity'){
    const unit=text.match(/\b(them|tang|giam|bot) (?:them )?(\d+|mot|hai|ba|bon|nam)?\b/)
    if(unit){
      const n=Number(({mot:1,hai:2,ba:3,bon:4,nam:5})[unit[2]]||unit[2]||1)
      if(n>=1&&n<=50)change={delta:['giam','bot'].includes(unit[1])?-n:n}
    }
  }
  if(!change)return
  for(const t of mine)t.id??=crypto.randomUUID()
  const all=change.remove&&/\b(het|toan bo|tat ca)\b/.test(text)
  if(all)return {choices:['all'],batch:mine.map(t=>t.id),change}
  if(change.remove&&/\b(hai|2|ca)\b/.test(text)&&!text.includes(' thu hai ')&&!text.includes(' thu 2 '))return
  let selected=hits
  const ordinal=/\b(thu hai|thu 2|so 2|so hai|dau|thu nhat|cuoi|sau cung)\b/.test(text)
  if(!hits.length&&ordinal){
    if(result.selection==='pair'&&/\b(hai|2) \w+ dau\b/.test(text)&&mine.length>=2)selected=mine.slice(0,2)
    else if(result.selection==='first'&&/\b(dau|thu nhat)\b/.test(text))selected=mine.slice(0,1)
    else if(result.selection==='second'&&/\b(thu hai|thu 2|so 2|so hai)\b/.test(text))selected=mine.slice(1,2)
    else if(result.selection==='last'&&/\b(cuoi|sau cung)\b/.test(text))selected=mine.slice(-1)
  }
  if(!selected.length&&!ordinal&&result.selection==='single'&&mine.length===1&&!change.remove)selected=mine
  if(result.action==='update'&&result.confidence>=.95&&result.certainty>=.85&&
    (selected.length===1||selected.length===2&&!hits.length&&result.selection==='pair')){
    revise(d,user,selected.map(t=>t.id),change)
    return
  }
  return {choices:(hits.length?hits:mine).map(t=>t.id),change}
}
