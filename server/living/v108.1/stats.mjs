export function paired(diffs){
  const n=diffs.length
  const sum=diffs.reduce((s,d)=>s+d,0)
  let paths=new Map([[0,1]])
  for(const d of diffs){
    const next=new Map()
    for(const [v,count] of paths)for(const k of [v-d,v+d])next.set(k,(next.get(k)||0)+count)
    paths=next
  }
  let extreme=0
  for(const [v,count] of paths)if(Math.abs(v)>=Math.abs(sum))extreme+=count
  let seed=1081
  const values=[]
  for(let i=0;i<50000;i++){
    let x=0
    for(let j=0;j<n;j++){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0
      x+=diffs[Math.floor(n*seed/4294967296)]
    }
    values.push(10*x/n)
  }
  values.sort((a,b)=>a-b)
  return {families:n,wins:diffs.filter(d=>d>0).length,losses:diffs.filter(d=>d<0).length,
    deltaPoints:10*sum/n,p:extreme/2**n,ci:[values[1250],values[48749]]}
}
