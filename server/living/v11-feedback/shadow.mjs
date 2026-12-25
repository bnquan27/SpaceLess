import {apply} from '../v11/policy.mjs'
import {allowed} from './expense.mjs'

export function veto(text){
  return /(?:^|[^\p{L}])(?:đừng(?!\s+quên(?=$|[^\p{L}]))|khoan)(?=$|[^\p{L}])/iu.test(text.normalize('NFC'))
}

export function daily(kv,id,day){
  const key='shadow-day:'+id+':'+day
  return kv.get(key)??{day,counts:{},votes:{},byVeto:{},manualEdits:0,withoutSuggestion:0}
}

export function storeDaily(kv,id,stats){
  kv.put('shadow-day:'+id+':'+stats.day,stats)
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
  if(d.amount!==amount+'đ')changes.push(['amount',amount])
  if(d.people!==people+' người')changes.push(['people',people])
  if(!changes.length)return 409
  for(const [op,value] of changes){
    if(!apply(room,user,false,{op,value:String(value),card:d.id,revision:room.draft.revision,source:[]},true))return 409
  }
  room.undo.before=d
  if(room.feedback?.[user]){
    const shown=kv.get('shadow:'+id)?.shown
    const stats=daily(kv,id,today)
    stats.manualEdits++
    if(!shown||shown.revision!==revision||shown.enrollment!==room.feedback[user]||shown.expires<=Date.now())stats.withoutSuggestion++
    storeDaily(kv,id,stats)
  }
  return 200
}
