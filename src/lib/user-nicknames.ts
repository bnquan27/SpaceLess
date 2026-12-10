import { useEffect, useRef, useState } from 'react';
import type { Bootstrap, Person } from './api';

export type Nicknames = Record<string,string>;
const empty:Nicknames={};
async function openDatabase() {
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open('spaceless-user-nicknames',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('accounts');
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
  });
}
export async function nicknameStore(owner:string,target?:string,nickname?:string):Promise<Nicknames> {
  const db=await openDatabase();
  try {return await new Promise((resolve,reject)=>{
    const tx=db.transaction('accounts',target?'readwrite':'readonly'),store=tx.objectStore('accounts');
    const request=store.get(owner);let values:Nicknames={};
    request.onsuccess=()=>{values={...(request.result??{})};if(target){if(nickname)values[target]=nickname;else delete values[target];store.put(values,owner)}};
    tx.oncomplete=()=>resolve(values);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
  })}finally{db.close()}
}
export function applyNicknames(data:Bootstrap|null,nicknames:Nicknames):Bootstrap|null {
  if(!data)return null;
  const person=<T extends Person>(value:T):T=>nicknames[value.user_id]&&value.user_id!==data.profile.user_id?{...value,original_name:value.full_name,full_name:nicknames[value.user_id]}:value;
  return {...data,friends:data.friends.map(person),friend_requests:data.friend_requests.map(value=>({...value,user:person(value.user)})),channels:data.channels.map(channel=>({...channel,members:channel.members.map(person)}))};
}
export function useUserNicknames(owner?:string) {
  const [stored,setStored]=useState<{owner:string;values:Nicknames}>();
  const activeOwner=useRef(owner);activeOwner.current=owner;
  const generation=useRef(0);
  useEffect(()=>{const version=++generation.current;if(owner)void nicknameStore(owner).then(values=>{if(version===generation.current)setStored({owner,values})}).catch(()=>{});return()=>{generation.current++}},[owner]);
  const save=async(target:string,value:string)=>{
    if(!owner)throw new Error('Chưa xác định tài khoản.');
    const nickname=value.trim().normalize('NFC');
    if(Array.from(nickname).length>50||/[\p{C}]/u.test(nickname))throw new Error('Biệt danh tối đa 50 ký tự và không chứa ký tự điều khiển.');
    generation.current++;
    const values=await nicknameStore(owner,target,nickname);
    if(activeOwner.current===owner)setStored({owner,values});
  };
  return {nicknames:stored&&stored.owner===owner?stored.values:empty,setNickname:save};
}
