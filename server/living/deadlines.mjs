const dueKey=(id,at)=>'due:'+String(at).padStart(15,'0')+':'+id

export function nextDeadline(kv){
  for(const [,at] of kv.list({prefix:'due:',limit:1}))return at
}

export function saveRoom(kv,id,room,events){
  const key='room:'+id
  const previous=kv.get(key)?.draft?.expiresAt
  const next=room?.draft?.expiresAt
  if(previous!==next){
    if(previous)kv.delete(dueKey(id,previous))
    if(next)kv.put(dueKey(id,next),next)
  }
  for(const [user,q] of Object.entries(room?.questions||{})){
    if(!room.since||room.epoch!==q.epoch||q.expires<=Date.now()||room.draft?.revision!==q.revision)delete room.questions[user]
  }
  if(room)kv.put(key,room)
  else kv.delete(key)
  const revision=(kv.get('revision:'+id)||0)+1
  kv.put('revision:'+id,revision)
  events?.changed(id,revision,previous!==next)
}

export function expire(kv,id,events,now=Date.now()){
  const room=kv.get('room:'+id)
  if(room?.draft?.expiresAt<=now){
    delete room.draft
    saveRoom(kv,id,room,events)
  }
  return room
}

export function expireDue(kv,events,now=Date.now()){
  for(const [key,at] of Array.from(kv.list({prefix:'due:',limit:64}))){
    if(at>now)break
    kv.delete(key)
    expire(kv,key.split(':')[2],events,now)
  }
  return nextDeadline(kv)
}
