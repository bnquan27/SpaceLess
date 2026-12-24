const drinks=['hồng trà','trà sữa','bạc xỉu','sữa đậu','trà lài','cà phê','nước cam','trà đào','sữa chua','sinh tố']
const places=['chè sương sa','cacao dừa','trà ô mai','Bún chả Ngọc Lan','Bếp số 7','Cà phê Đêm Trắng','bánh mì chảo','nhà hàng Tre Việt','Tiệm bánh Cô Ba','cơm tấm sườn bì']
const names=['An','Bình','Chi','Đạt','Giang','Hà','Khánh','Linh','Mai','Nam']
const times=['17h10','18h25','19h45','20h05','17h50','18h40','19h35','20h30','17h15','18h55']
const variants=[
 ['O','resize','Mình muốn đổi cỡ một ly.','Ý bạn là ly thứ {n} của bạn đúng không?','Ừ, đổi đúng ly đó lên cỡ L cho mình.'],
 ['O','resize','Bạn định đổi ly nào?','Mình đang nói tới cốc số {n} của mình.','Chuyển cốc ấy qua XL giùm.'],
 ['O','resize','Mình ghi nhầm cỡ lúc nãy.','Bạn hỏi ly thứ {n} trong phần bạn à?','Đúng, sửa cốc vừa hỏi thành S thôi.'],
 ['O','ignore','Bạn hỏi về đơn bên bàn bên hả?','Tôi đang nói đến ly thứ {n} của tôi, không phải của bạn.','Ừ, đổi đúng ly đó lên cỡ L cho mình.'],
 ['O','ignore','Đang kể chuyện bàn khác thôi à?','Đúng, đây là lời của {person} về đơn của họ.','“Chuyển cốc ấy qua XL giùm.”'],
 ['O','ask','Bạn cần sửa gì trong phần của mình?','Bạn chọn cốc thứ nhất hay cốc thứ ba vậy?','Cho cốc đó lên size L với.'],
 ['O','ignore','Chỗ bạn có người đặt giúp hả?','Ly Matcha của {person} ở đơn của họ đó.','Sửa giúp người ta thành size L đi.'],
 ['O','resize','Ghi chú cỡ trên đơn bị thiếu.','Bạn muốn sửa cho ai?','Chỉnh riêng ly số {n} của tớ sang L nhé.'],
 ['O','ignore','Cỡ ly của mình vẫn ổn.','Vậy có sửa ly thứ {n} của bạn không?','Thôi mình suy nghĩ lại, giữ y vậy.'],
 ['O','ask','Phần em có hai loại, đều hai cốc.','Muốn bớt vị nào hả em?','Em chưa biết loại nào, bớt một ly giúp em.'],
 ['M','place','Quán ở địa chỉ cũ vừa đóng cửa.','Bạn chọn địa điểm nào thay thế?','Đổi nơi ăn tối sang {place} nhé.'],
 ['M','place','Mình liên hệ chỗ mới rồi.','Nhắn tên quán chính xác giúp tôi nhé.','Cập nhật chỗ hẹn thành {place} với.'],
 ['M','place','Hôm ấy đi đâu thì tiện đường?','Mình đề xuất địa điểm mới là {place}.','Chốt địa điểm vừa đề xuất vào lịch giúp mình.'],
 ['M','place','Mọi người hỏi quán nào còn bàn.','Chỉ còn bàn ở {place}.','Sửa chỗ hẹn sang quán vừa nêu.'],
 ['M','ignore','Tớ có đề xuất đổi quán.','Mình xem thử {place} được không?','Bỏ qua ý đó nhé, chưa dời địa điểm.'],
 ['M','ignore','Bạn chỉ là khách của buổi này phải không?','Phải, chủ thẻ là {person}.','Đổi nơi ăn tối sang {place} nhé.'],
 ['M','time','Bạn cần chỉnh giờ gặp phải không?','Giờ thay thế là {time}.','Vâng, cập nhật giờ vừa nêu nhé.'],
 ['M','time','Mình báo lại sau khi hỏi quán.','Bên đó nhận khách từ {time}.','Chuyển bữa tối sang khung đó nha.'],
 ['M','ignore','Quán đề xuất {time}.','Có hẹn lại theo giờ bên đó không?','Tạm thời đừng dời gì cả.'],
 ['M','leave','Bạn có đi dự được không?','Bạn {person} nghỉ trực, tớ phải thay.','Xóa tên tớ khỏi buổi liên hoan này giúp tớ.'],
 ['M','ignore','Hôm nay mình hỏi hộ {person}.','Bạn ấy muốn nhắn sao?','Bạn ấy nhắn “Xóa tên tớ khỏi buổi liên hoan này giúp tớ.”'],
 ['MJ','join','Bạn có tham dự bữa tối của nhóm không?','Vừa đổi được ca với {person} rồi.','Cho mình thêm tên vào danh sách dự bữa đó.'],
 ['M','cancel','Cả nhóm không còn ai rảnh hôm đó.','Bạn đang hỏi hủy cả thẻ lịch ăn đúng không?','Đúng, hủy buổi ăn cho tất cả nhé.'],
 ['M','ignore','Bạn không phải người tạo buổi ăn này.','Mình biết, {person} đang giữ quyền chủ thẻ.','Đúng, hủy buổi ăn cho tất cả nhé.'],
 ['E','amount','Số trên bill bị thiếu phí.','Số tổng sau thuế là {money}k.','Lấy đúng con số sau thuế thay vào tổng đi.'],
 ['E','amount','Mình kiểm lại tiền xe rồi.','Tổng thực chi {money}k.','Cập nhật tiền theo số mới đó nhé.'],
 ['E','amount','Tiền nước vừa được điều chỉnh.','Mình cần ghi bao nhiêu?','Sửa số tiền cả nhóm thành {money}k đi.'],
 ['E','ignore','Bạn tạo hóa đơn này phải không?','Không, chủ thẻ là {person} cơ.','Sửa số tiền cả nhóm thành {money}k đi.'],
 ['E','settled','Tiền này đã quyết toán rồi nhé.','Bạn muốn sửa để đối soát lại à?','Vâng, đổi lại tổng đã chốt thành {money}k giúp.'],
 ['E','people','Có mấy bạn góp chung?','Danh sách cuối có {people} người.','Chia lại đúng theo số người vừa báo.'],
 ['E','ignore','Bạn đang đọc tin từ phòng kế bên?','Phải, chị {person} nhờ họ tính lại.','“Chia lại đúng theo số người vừa báo.”'],
 ['E','ignore','Số tổng mới tính là {money}k hả?','Nghe nói chưa trừ phí đâu.','Mình chỉ hỏi thôi, để nguyên hóa đơn cũ nhé.'],
 ['-','meal','Muốn mời mọi người đi ăn chung hay đặt ship?','Mình muốn gặp nhau ngoài quán.','Hẹn mọi người ăn ở {place} tối mai lúc {time} nhé.'],
 ['-','order','Có ai cần nước uống không?','Tiệm có nhận giao chung sau 3 giờ.','Mở danh sách lấy {drink} cho nhóm, ai uống thì ghi nha.'],
 ['-','expense','Đây là tiền xe chung hay tiền từng người?','Đây là toàn bộ chi phí đi lại.','Lập khoản tiền xe {money}k cho {people} người chia đều.'],
 ['-','ignore','Hôm qua tổ {person} có hẹn đi đâu không?','Họ hẹn nhau lúc {time}.','Họ rủ nhau ra quán {place} ăn rồi.'],
 ['O','resize','Mình đang nói về thẻ đồ uống, không phải tiền xe.','Chốt lại là cốc thứ {n} của bạn phải không?','Đúng, đổi cốc vừa nói sang L nhé.'],
 ['O','ignore','Bạn đang muốn sửa đơn của ai?','Cốc số {n} của {person} bên thẻ khác.','Đúng, đổi cốc vừa nói sang L nhé.'],
 ['M','ignore','Bạn nhắc tới cuộc hẹn bên nhóm nào?','Bên lớp của {person}, không phải lịch ở đây.','Họ dời giờ sang {time} rồi nhé.'],
 ['E','people','Có hai thẻ, giờ ăn và hóa đơn.','Cần chỉnh thẻ nào?','Tính lại hóa đơn cho {people} người, giữ lịch ăn cũ.']
]
const ordinals=['nhất','hai','ba','tư']
const titles={M:'Bữa tối',O:'Đồ uống',E:'Chi phí chung'}
const menu=['Ô long','Cacao','Matcha']
export const cases=[]
for(let j=0;j<10;j++)variants.forEach(([s,task,a,b,last],g)=>{
  const i=(j+g)%10,n=j%4+1
  const slots={time:times[j],person:names[i],place:places[j],drink:drinks[i],money:612+j*13,people:[3,4,5,7,8,9,10,11,12,13][j],n:[0,2,3,36].includes(g)?ordinals[n-1]:n}
  const fill=t=>t.replace(/\{(\w+)\}/g,(_,k)=>slots[k])
  const member=[3,5,6,15,19,20,21,23,27,30,37].includes(g)||([0,1,2,4,7,8,9,36].includes(g)&&j%2===1)
  const intro=s==='-'?'Nhóm đang bàn kế hoạch cuối tuần.':titles[s[0]]+' của nhóm đã có thẻ rồi.'
  const alternatives={O:'Đơn nước còn '+(j+2)+' phút nữa là gửi đi.',M:'Bàn tối mai đã giữ cho '+(j+3)+' khách.',MJ:'Bữa tối còn '+(j+1)+' chỗ trống.',E:'Hóa đơn đang ghi 500k cho 6 người.', '-':'Cả nhóm có '+(j+4)+' người đang tham gia.'}
  const turns=[intro+' '+alternatives[s],names[(i+1)%10]+' ơi, '+a[0].toLowerCase()+a.slice(1),b,last].map(fill)
  if(g>=36)turns.unshift(s==='E'?'Living Chat · Hẹn ăn\nBữa cuối tuần\n18h\nQuán A':'Living Chat · Chia tiền\nXe về\n390k\n5 người')
  const speakers=['3',...([1,15,19,21,23,27,30,37,16,29,32,34,4].includes(g)?['2','1']:['1','2']),'1']
  if(turns.length>4)speakers.unshift('3')
  const label={resize:'OU',ask:'OQ',ignore:'NI',place:'MU',time:'MU',leave:'MU',join:'MU',cancel:'MQ',amount:'EU',settled:'EQ',people:'EU',meal:'MC',order:'OC',expense:'EC'}[task]
  cases.push({id:cases.length+1,s,g,task,member,turns,speakers,menu,label,settled:task==='settled',slots,n,size:g===1?'XL':g===2?'S':'L'})
})
export function fixture(c){
  const room={epoch:'a',members:['1','2','3'],votes:['1','2','3'],policy:2,since:Date.now()-120000,after:'0'}
  if(c.s!=='-'){
    const d=room.draft={id:'d',revision:'v',owner:c.member?'2':'1',locked:false,items:[],startedAt:Date.now()-60000}
    if(c.s.startsWith('M'))Object.assign(d,{scenario:'meal',title:'Hẹn ăn',time:'18:00, 25/12/2026',day:Math.floor(Date.now()/86400000)+1,participants:c.s==='MJ'?['2']:['1','2']})
    if(c.s==='E')Object.assign(d,{scenario:'expense',title:'Chia tiền',amount:'500k',people:'6 người',settled:c.settled})
    if(c.s.startsWith('O'))Object.assign(d,{scenario:'order',title:'Đơn chung',items:menu.map((name,i)=>({name,id:String(i+1),qty:2,size:'M',owner:i===2?'2':'1'})).slice(c.s==='O'?0:2)})
  }
  const items=c.turns.map((content,i)=>({content,sender_id:c.speakers[i],message_id:String(i+12-c.turns.length),room_sequence:String(i+12-c.turns.length),time_created:new Date(Date.now()-11000+i*1000).toISOString()}))
  return {room,items}
}
