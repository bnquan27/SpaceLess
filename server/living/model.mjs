const domains = ['none','meal','order','expense']
const actions = ['ignore','create','update','clarify','conflict']
const fields = ['complete','item','quantity','time','amount','target','target_item']
const norm = s => (s.toLowerCase().replaceAll('đ','d').normalize('NFKD').replace(/\p{M}/gu,'').match(/[a-z0-9]+/g) || []).join(' ')
const has = (s,t) => !!norm(t) && (' '+s+' ').includes(' '+norm(t)+' ')
const best = a => a.indexOf(Math.max(...a))
const gelu = x => .5*x*(1+Math.tanh(.79788456*(x+.044715*x*x*x)))

function dense(w,offset,x,n,activation=v=>v,bias=true) {
  return Array.from({length:n},(_,i)=>{
    let y=bias?w[offset+x.length*n+i]:0
    for(let j=0;j<x.length;j++) y+=x[j]*w[offset+j*n+i]
    return activation(y)
  })
}

export function lexicalFeatures(patterns){
  const regex=patterns.map(group=>group.map(p=>new RegExp('\\b(?:'+p+')\\b')))
  return (raw,multi=false)=>{
    const text=norm(raw)
    const slots=regex[0].map(r=>r.test(text))
    const cues=regex[1].map(r=>r.test(text))
    return [slots[0],slots[8],...slots.slice(1,8),...slots.slice(9),multi,...cues,raw.includes('?')]
  }
}

export function project(w,features){
  return dense(w,0,features,64,gelu)
}

function resolve(w,group,reply,messages) {
  const {speaker,text}=messages.at(-1), last=norm(text)
  const matches=group.filter(c=>reply?c.id===reply:has(last,c.name))
  const past=messages.slice(0,-1).reverse().map(m=>({...m,text:norm(m.text)}))
  let score=-Infinity, winner
  for(const c of matches.length===1?matches:group){
    if(reply && c.id!==reply) continue
    let items=c.scenario==='order'?c.items||[]:[{name:'',owner:''}]
    const named=items.filter(t=>has(last,t.name))
    if(named.length){
      const max=Math.max(...named.map(t=>norm(t.name).length))
      items=named.filter(t=>norm(t.name).length===max)
    }
    const own=items.filter(t=>t.owner===speaker)
    const people=items.filter(t=>t.owner && text.split(/[^\p{L}\d_]+/u).includes(t.owner))
    if(own.length && /\b(phan|dong|ten|suat|cua|rieng|cho) (tui|minh|em|toi|to|anh|chi|tao)\b/.test(last)) items=own
    else if(people.length) items=people
    else if(!named.length && /\b(nay|nhac|luc dau|o tren|hoi sang|vua|luc truoc)\b/.test(last)){
      for(const m of past){
        const hits=items.filter(t=>has(m.text,t.name))
        const owned=hits.filter(t=>has(m.text,t.owner))
        const choices=owned.length?owned:hits
        if(choices.length===1){items=choices;break}
      }
    }
    for(const t of items){
      const keys=[c.name,t.name,t.owner]
      const x=[reply===c.id,t.owner===speaker,...keys.map(k=>has(last,k)),...keys.map(k=>{
        const i=past.findIndex((m,j)=>(j<2||m.speaker===speaker)&&has(m.text,k))
        return i<0?0:1/(1+.025*i)
      })]
      const value=Math.fround(dense(w,5672,dense(w,5456,x,24,Math.tanh),1,x=>x,false)[0])
      if(value>score){
        score=value
        winner=c.status==='open'?[c.id,t.id??null]:null
      }else if(value===score) winner=null
    }
  }
  return winner||[null,null]
}

export function classifier(module,patterns,raw=false) {
  const {memory,input,encode,weights}=new WebAssembly.Instance(module).exports
  const w=new Float32Array(memory.buffer,weights()+535946*4,5696)
  const lexical=raw?()=>[]:lexicalFeatures(patterns)
  return ({messages,state},vectors)=>{
    const turns=messages.slice(-16).reverse(), last=turns[0], text=norm(last.text)
    const {objects,replyTo}=state
    const n=1+turns.length+objects.length
    if(n>32) throw Error('context')
    const x=new Float32Array(memory.buffer,input(),n*1058)
    x.fill(0)
    const put=(i,key,...attrs)=>{
      const v=vectors.get(key)
      if(v?.length!==1024) throw Error('shape')
      const scale=32/Math.sqrt(v.reduce((a,b)=>a+b*b,0))
      if(!Number.isFinite(scale)||scale<=0) throw Error('vector')
      for(let j=0;j<1024;j++) x[i*1058+j]=v[j]*scale
      x.set(attrs,i*1058+1054)
    }
    put(0,last.text,1)
    turns.forEach((m,j)=>put(j+1,m.text,Math.min(10,j+2),0,0,+(m.speaker===last.speaker)))
    const statuses=['open','locked','closed']
    objects.forEach((c,j)=>put(turns.length+j+1,c.name,11,domains.indexOf(c.scenario),1+statuses.indexOf(c.status),+(c.id===replyTo)))
    const f=[1,!!replyTo,Math.min(3,objects.length)]
    const linked=c=>c.id===replyTo||has(text,c.name)
    const features=lexical(last.text,objects.length>1)
    for(const d of domains.slice(1)){
      const g=objects.filter(c=>c.scenario===d), match=g.filter(linked)
      for(const subset of [g,g.filter(c=>c.id===replyTo),g.filter(c=>last.text.toLowerCase().includes(c.name.toLowerCase()))])
        for(const s of statuses) f.push(Math.min(2,subset.filter(c=>c.status===s).length))
      features.push(!!g.length,g.length>1,!!match.length,g.some(c=>c.status!=='open'),match.some(c=>c.status!=='open'),match.some(c=>c.status==='open'))
    }
    x.set(f.map(v=>v*4),1024)
    encode(n)
    if(raw)return {logits:Array.from(x.slice(0,9))}
    const a=best(x.slice(4,9)), d=a?1+best(x.slice(1,4)):0
    features.push(...actions.map((_,i)=>a===i),...domains.map((_,i)=>d===i))
    if(features.length!==68) throw Error('features')
    const z=dense(w,4416,project(w,features),16)
    z[3]+=.8
    let action=actions[best(z.slice(0,5))]
    let scenario=action==='ignore'?'none':domains[1+best(z.slice(6,9))]
    let missing=action==='clarify'?fields[1+best(z.slice(10))]:'complete'
    let target=null,target_item=null
    const matches=objects.filter(linked), uncertain=features[0]||features[1]||features[27]
    if(matches.length===1 && /\b(doi|sua|dieu chinh|cap nhat|tang|giam|thanh|chuyen|keo|lui)\b/.test(text) && action!=='ignore' && !uncertain){
      scenario=matches[0].scenario
      if(matches[0].status!=='open') action='conflict'
      else if(features[18]||features[19]||features[21]||features[36]) action='update'
      if(action!=='clarify') missing='complete'
    }
    if(action==='update'){
      const g=objects.filter(c=>c.scenario===scenario)
      if(uncertain && (features[28]||features[29])){
        action='clarify'
        missing=features[28]?'target_item':'target'
      }else if(!g.some(linked) && /\b(mo|lap|tao|len don|don moi|moi|goi rieng|gom don|don rieng)\b/.test(text) && !/\b(sua|doi|dieu chinh)\b/.test(text)) action='create'
      else {
        ;[target,target_item]=resolve(w,g,replyTo,messages)
        if(!target){action='clarify';missing='target'}
      }
    }
    return {action,scenario,missing,target,target_item}
  }
}
