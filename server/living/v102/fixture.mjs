export const now=Date.parse('2026-12-24T10:00:00+07:00')
export const members=['1','2','3']
export const domains={none:'N',meal:'M',order:'O',expense:'E'}
export const code=p=>p.action==='ignore'||p.scenario==='none'?'NI':domains[p.scenario]+({create:'C',update:'U',clarify:'Q',conflict:'X'})[p.action]
export function fixture(c){
  const room={policy:2,members,votes:members,since:now-600000,after:'0',epoch:'session'}
  if(c.s!=='-'){
    const d=room.draft={id:'d',revision:'v',owner:'1',locked:false,items:[],startedAt:now-120000}
    if(c.s.startsWith('M'))Object.assign(d,{scenario:'meal',title:'Hẹn ăn',day:Math.floor(now/86400000)+1,time:'18:00, 25/12/2026',participants:c.s==='MJ'?['2']:['1','2']})
    if(c.s==='E')Object.assign(d,{scenario:'expense',title:'Chia tiền',amount:'500k',people:'6 người'})
    if(c.s.startsWith('O')){
      const items=(c.menu||['Trà vải','Cacao','Matcha']).map((name,i)=>({name,id:String(i+1),qty:2,size:'M',owner:i===2?'2':'1'}))
      Object.assign(d,{scenario:'order',title:'Đơn chung',items:c.s==='O'?items:items.slice(2)})
    }
  }
  const items=c.turns.map((content,i)=>({content,sender_id:(c.speakers||['2','3','1'])[i],message_id:String(i+1),room_sequence:String(i+1),time_created:new Date(now-3000+i*1000).toISOString()}))
  const row={messages:items.map(m=>({text:m.content,speaker:m.sender_id,at:Date.parse(m.time_created)})),state:{objects:[]}}
  return {room,items,row}
}
