export function features(text){
  const words=text.split(' ')
  const keys=['bias','start:'+words.slice(0,2).join(' ')]
  for(let i=0;i<words.length;i++){
    const token=words[i]
    keys.push('w:'+token)
    if(i<3)keys.push(i+':'+token)
    if(i)keys.push('b:'+words[i-1]+' '+token)
  }
  return [...new Set(keys)]
}

export const normalize=s=>s.normalize('NFC').toLowerCase().replace(/[^\p{L}\d]+/gu,' ').trim()
