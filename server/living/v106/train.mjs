import {readFileSync as read,writeFileSync as write} from 'node:fs'
import {features,normalize} from './features.mjs'

const rows=[]
function add(raw,other){
  rows.push([features(normalize(raw)),Number(other)])
}
for(const v of [104,105]){
  const data=read('../v'+v+'/cases.jsonl','utf8').trim().split('\n').map(JSON.parse)
  const labels=read('../v'+v+'/a'+v+'.txt','utf8').trim().split(/\s+/u)
  for(const [i,c] of data.entries())if(labels[i]!=='NI')add(c.turns[2],false)
}
const reports=new Set([235,2,169,336,103,270,37,204,371,138,305,72,239,6,173,340,107,274,41,208,150,317,84,57,224,395,162])
for(const c of read('../v105/cases.jsonl','utf8').trim().split('\n').map(JSON.parse)){
  if(reports.has(c.id))add(c.turns[2],true)
}
const others='bạn mình|bạn tớ|chị mình|anh mình|em mình|Lan|Nam|Hương|Minh|Thảo|Hải|Hùng|anh bạn tôi|chị họ tớ|em gái mình|ông anh mình|cô bạn em|bạn của mình|bạn cùng phòng|mấy đứa bạn|mấy chị hàng xóm|bố tôi|mẹ em|đồng nghiệp cũ|thằng bạn thân|nhà bên|bọn họ|tụi nó|các bạn lớp bên|nhóm kia|team khác|phòng kinh doanh|tổ bên cạnh|hội bạn anh|bên hành chính|bên chỗ em|anh Nam|chị Lan|bạn Hùng|nhóm của Hà|nghe nói họ|nghe bảo bên kia|thấy bảo họ|hình như họ|nghe đồn nhóm bạn|người ta|bạn ấy|cậu ấy|cô ấy|anh ấy|chị ấy|nó'.split('|')
const own='mình|tớ|anh|chị|em|tui|tôi|chúng mình|team mình|nhóm ta|hội mình|bọn mình|tụi mình|cả nhà mình|phòng mình|mình muốn|cho mình|bạn ơi|mọi người ơi|giúp mình|nhờ bạn|chị ơi|nhóm mình|anh em mình|nhóm của tôi|team của mình|nhóm của mình|hội của tớ|bên mình|anh em ta|tụi tôi'.split('|')
const actions=['đi ăn ở chợ','gom đơn bánh giò','chia tiền cho sáu bạn','đổi ly thứ hai lên L','rút khỏi bữa liên hoan','hẹn ăn trưa ngày mai','chia bill 707k cho bảy người','bỏ một ly cà phê','đặt chung cơm sườn','sửa giờ ăn sang 18h']
for(const [i,action] of actions.entries()){
  for(const [j,actor] of others.entries()){
    const aspect=['','đang','vừa','đã','định','sắp','bảo sẽ'][(i+j)%7]
    add(actor+' '+action,true)
    add(actor+' '+aspect+' '+action,true)
    if(j%3===0)add(actor+[' bận nên giúp mình ',' nghỉ rồi cho tớ ',' không đi nên mình '][i%3]+action+' nhé',false)
  }
  for(const actor of own){
    add(actor+' '+action,false)
    add(actor+' đang '+action+' nha',false)
  }
}
const weights={}
for(let pass=0;pass<120;pass++){
  const gradient={}
  for(const [keys,y] of rows){
    const score=keys.reduce((s,k)=>s+(weights[k]??0),0)
    const delta=y-1/(1+Math.exp(-score))
    for(const k of keys)gradient[k]=(gradient[k]??0)+delta
  }
  for(const [k,g] of Object.entries(gradient))weights[k]=(weights[k]??0)*.998+g*.003
}
write('subject.json',JSON.stringify(Object.fromEntries(Object.entries(weights).map(([k,w])=>[k,+w.toFixed(6)])))+'\n')
console.log(rows.length,Object.keys(weights).length)
