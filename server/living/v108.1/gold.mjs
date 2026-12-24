export function samePlace(value,expected){
  const norm=s=>s.normalize('NFC').trim().toLowerCase().replace(/\s+/gu,' ')
  if(!value||!expected)return false
  const name=norm(expected)
  return [name,'quán '+name,'nhà hàng '+name].includes(norm(value))
}
