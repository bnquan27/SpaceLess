import {apply} from '../v11/policy.mjs'
import {parseValue} from './numbers.mjs'
import {allowed} from './expense.mjs'

const timeZone='Asia/Ho_Chi_Minh'
const calendar=new Intl.DateTimeFormat('sv-SE',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'})
export const reportDay=()=>calendar.format(Date.now())

export function veto(text){
  return /(?:^|[^\p{L}])(?:đừng(?!\s+quên(?=$|[^\p{L}]))|khoan)(?=$|[^\p{L}])/iu.test(text.normalize('NFC'))
}

export function daily(kv,id,day){
  const key='shadow-vn:'+id+':'+day
  return kv.get(key)??{day,timeZone,counts:{},votes:{},byVeto:{},manualEdits:0,withoutSuggestion:0}
}

export function storeDaily(kv,id,stats){
  kv.put('shadow-vn:'+id+':'+stats.day,stats)
}

export function currentTicket(ticket,room,draft=room?.draft){
  return ticket&&room?.since&&ticket.epoch===room.epoch&&ticket.card===draft?.id&&
    ticket.currentRevision===draft?.revision&&ticket.expires>Date.now()
}

export function manualExpense(room,user,body,kv,id,today){
  const {amount,people,revision}=body
  if(!Number.isSafeInteger(amount)||amount<1||amount>1e12||!Number.isInteger(people)||people<1||people>999)return 400
  const d=room.draft
  if((d?.revision??null)!==revision)return 409
  if(!d){
    if(!apply(room,user,false,{op:'create_expense',initial:{amount:String(amount),people:String(people)},source:[],at:Date.now()},true))return 409
    room.draft.preview=false
    return 200
  }
  if(!allowed(room,user)||d.settled)return 403
  const changes=[]
  if(parseValue('amount',d.amount||'')!==amount)changes.push(['amount',amount])
  if(parseValue('people',d.people||'')!==people)changes.push(['people',people])
  if(!changes.length)return 409
  for(const [op,value] of changes){
    if(!apply(room,user,false,{op,value:String(value),card:d.id,revision:room.draft.revision,source:[]},true))return 409
  }
  room.undo.before=d
  if(room.feedback?.[user]){
    const slot='shadow:'+id
    const state=kv.get(slot)
    const {pending,shown}=state??{}
    if(currentTicket(pending,room,d)&&pending.enrollment===room.feedback[user]){
      pending.currentRevision=room.draft.revision
      kv.put(slot,state)
    }
    const stats=daily(kv,id,today)
    stats.manualEdits++
    if(!shown||changes.some(([field])=>field!==shown.field)||shown.revision!==revision||shown.enrollment!==room.feedback[user]||shown.expires<=Date.now()){
      const failure=kv.get('failed:'+id)
      if(failure?.revision===revision&&failure.enrollment===room.feedback[user]&&failure.expires>Date.now())stats.editsAfterError=(stats.editsAfterError??0)+1
      else stats.withoutSuggestion++
    }
    storeDaily(kv,id,stats)
  }
  return 200
}
