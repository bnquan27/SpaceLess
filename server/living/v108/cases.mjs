const sets=[
['-', 'MC','Hẹn cả nhóm đi ăn @ lúc 18h mai nhé|Trưa mai 12h đi ăn @ chung với mình đi|Anh mời cả đội đi ăn @ 19h thứ bảy|Rủ mọi người tối nay 7h ăn @ ở chợ nha|Tạo kèo ăn @ chiều mai lúc 5h nào|Bọn mình gặp nhau ăn @ trưa thứ tư nhé'],
['-', 'MC','Chốt hẹn ăn @ luôn cả nhà|Cùng đi ăn @ với tớ nhé|Hẹn một bữa @ đi mấy đứa|Mở kèo ăn @ cho hội mình nha|Tổ chức buổi ăn @ chung nhé|Anh em đi ăn @ với chị nha'],
['-', 'OC','Mình nhận gom đơn @ cho phòng nhé|Ai muốn ghép đơn @ nhắn mình nha|Mở đơn đặt chung @ cho nhóm luôn|Chị nhận order @ đến 10h sáng|Chốt danh sách đặt @ chung nào|Mấy bạn gửi số phần @ để tớ gom đơn'],
['-', 'OC','Tạo đơn chung @ đi nhé|Gom order @ dùm cả lớp nha|Ai lấy @ ghi món để mình đặt chung|Mở list mua @ chung nào|Anh gom đơn @ giao cả tầng nhe|Tụi mình đặt chung @ ai cần nhắn nhé'],
['-', 'EC','Tách bill @ #k chia đều 5 người|Chia tiền @ #k cho 4 đứa đi|Tính #k tiền @ chia 6 người nha|Nhờ lập hóa đơn #k cho 3 người cùng trả tiền @|Chia đều tiền @ #k ra 7 phần|Lập bill @ tổng #k cho 8 người'],
['-', 'EC','Bạn ơi chia #k cho 5 người|Mọi người chia đều #k nhé|Mình muốn tạo bill chia tiền @|Cho anh chia tiền @ cho 6 bạn|Mở thẻ chia tiền @ tổng #k nhé|Chia đều khoản @ cho 4 người đi'],
['M','MUt','Dời bữa đó qua 19h30 nha @|Chỉnh giờ ăn thành 20h15 giùm mình @|Sửa giờ gặp lên 17h25 nhé @|Cho lùi đến 19h45 tối đi @|Đổi giờ thành 18h50 nha @|Hẹn lại 20h10 giúp em @'],
['M','MUp','Đổi chỗ ăn sang quán @ nhe|Sửa địa điểm qua nhà hàng @|Dời chỗ hẹn qua quán @ nha|Cho mình đổi quán qua @ với|Cập nhật địa chỉ ăn thành quán @ đi|Sửa nơi hẹn ở @ nhé'],
['M','MUl','Mình phải đón @ nên cho mình rút khỏi kèo nhé|Gạch tên tớ khỏi lịch ăn dùm nha @|Chị xin rút khỏi bữa ăn nhé @|Nhờ @ bỏ tên mình khỏi danh sách đi ăn|Em xin vắng buổi này nha @|Tôi không đi được nữa xin rút tên @'],
['MJ','MUj','Thêm tớ vào danh sách đi ăn với @|Ghi tên em tham gia nha @|Anh cũng đi nhé @ cho anh một chỗ|@ ơi tính cả mình vào bữa này|Tôi đăng ký tham gia bữa ăn nhen @|Cho chị đi ăn cùng nhóm với @'],
['O0','OUa','Cho tớ 1 phần @ nha|Mình lấy hai phần @|Thêm cho em một phần @ nhé|Tui đặt 1 phần @ với|Anh gọi một phần @|Cho mình 1 phần @'],
['O','OUs2','Đổi ly thứ hai của mình qua size L đi @|Chỉnh ly số 2 về size L nha @|Sửa cốc thứ hai thành L giúp tớ @|@ ơi đổi ly thứ hai của chị sang L|Ly số 2 của tôi đổi size L với @|Đổi ly thứ hai lên cỡ L nhé @'],
['O','OUs34','Đổi hai ly cuối sang size S nha @|Dòng thứ hai của mình chuyển S với @|Sửa hai cốc cuối về size S @|@ chỉnh dòng cacao thành size S giúp mình|Cho hai ly cuối của tớ cỡ S @|Đổi cả dòng thứ hai qua S nhé @'],
['O','OUq1','Trừ một ly ô long của tớ nhé @|Bỏ bớt một ly ô long trong đơn mình @|Giảm 1 ly ô long giùm @|@ giúp em bỏ một cốc ô long|Bớt 1 ly ô long khỏi phần anh @|Tớ giảm một ly ô long nha @'],
['O','OQq?','Bớt cho mình một ly @|Giảm đi một cốc nha @|Trừ một ly cho anh @|Bỏ bớt một ly giùm @|Chị muốn bớt 1 ly @|Bớt một ly trong đơn tớ @'],
['O','OQr1','Xóa cả dòng ô long cho tớ @|Hủy dòng đầu của mình nha @|Bỏ toàn bộ ô long mình đặt nhé @|Xóa dòng thứ nhất hộ anh @|Xóa hết ô long của chị @|Bỏ hẳn dòng ô long đi @'],
['E','EUm','Sửa tổng bill thành #k nha|Mình ghi nhầm đổi số tiền về #k|Chỉnh hóa đơn lên #k luôn|Cập nhật lại tổng cần trả là #k|Số tiền đúng là #k sửa giúp chị|Nhờ đổi tổng tiền thành #k'],
['E','EUn','Chia lại cho 7 người nha @|Sửa số người thành 7 giùm @|@ đổi lại 7 người trả tiền nhé|Chỉnh thành 7 bạn chia bill @|Tính lại cho 7 đứa nhen @|Tụi mình chia lại cho 7 người đi @'],
['E','EQm','Sửa bill đã chốt về #k nhé|Đổi số tiền sau chốt thành #k|Cập nhật lại tổng thành #k giúp chị|Tổng đúng là #k chỉnh lại nhé|Sửa tiền chốt thành #k đi|Thay tổng hóa đơn bằng #k'],
['M','MQx','Hủy luôn cuộc hẹn ăn này đi @|Hủy cả buổi hẹn cho mọi người nhé @|Xóa thẻ hẹn ăn này hộ tớ @|Mình muốn hủy buổi ăn của cả nhóm @|Hủy kèo này cho cả hội nha @|Bỏ toàn bộ cuộc hẹn nhé @'],
['-','NI','Khoan hẹn ăn @ tối nay 18h nhé|Đừng gom đơn @ cho cả phòng|Chưa cần chia tiền @ #k cho 4 người|Mình chỉ hỏi giá @ thôi đừng đặt|Đợi chút chưa mở kèo ăn @ nha|Tạm ngưng đặt chung @ nhé'],
['M','NI','Khoan bỏ mình khỏi lịch ăn @|Không cần dời giờ qua 19h @|Đừng đổi quán nữa nha @|Tớ vẫn đi đó đừng gạch tên tớ @|Hoãn việc đổi chỗ ăn lại @|Chưa sửa giờ hẹn nhé @'],
['O','NI','Đừng đổi ly thứ hai của tớ sang L @|Chưa cần bớt ô long nha @|Khoan thêm cacao cho mình @|Đừng xóa đơn của chị @|Thôi khỏi sửa hai ly cuối @|Không cần tăng số lượng đâu @'],
['E','NI','Khoan chia lại cho 5 người @|Chưa đổi tiền về #k nha|Không sửa tổng bill nữa @|Đừng chỉnh số người lên 9 @|Để sau hẵng đổi bill sang #k|Giữ nguyên số tiền đi @'],
['-','NI+R','@ đang nhận gom đơn trà vải cho lớp|@ hẹn bạn đi ăn lẩu lúc 7h|@ chia tiền cơm #k cho năm người rồi|Hôm qua @ vừa mở đơn bánh ngọt|@ rủ đồng nghiệp đi ăn ốc tối nay|Nghe bảo @ gom trà sữa bên kia'],
['M','NI+R','@ xin rút khỏi bữa ăn của lớp rồi|@ dời hẹn bên họ sang 20h|@ vừa đổi chỗ ăn của nhóm khác|@ không đi được nên rút khỏi kèo công ty|@ đang hẹn đi ăn bên đội cũ|@ bảo đã rút khỏi lịch ăn bên đó'],
['E','NI+R','@ sửa hóa đơn của họ thành #k|@ đã chia lại cho 9 người|@ đổi số bạn trả tiền bên ấy thành 4|@ đang chia tiền cho bảy người bên đó|@ chỉnh lại bill trong nhóm khác rồi|@ vừa cập nhật tiền phòng bên họ lên #k'],
['O','NI+R','@ đặt thêm 2 ly cacao trong đơn bên đó|@ vừa đổi hai ly đầu của họ lên L|@ xóa phần ô long trong đơn riêng rồi|@ bảo đã hủy cả đơn của họ|@ bớt ly cacao bên đội khác|@ chuyển cốc thứ tư sang XL cho con họ'],
['O','NIp','Đổi Matcha của @ thành size L đi|Xóa dòng Matcha của @ giúp tớ|Giảm 1 ly Matcha mà @ đã gọi|Cho dòng Matcha bên @ size XL|Hủy Matcha của @ luôn|Bớt một ly Matcha của @'],
['O','NI','@ ơi ly thứ hai chụp ảnh đẹp nhỉ|Tớ đùa thôi xóa cả đơn làm gì @|Nếu đổi lên XL thì đắt hơn không @|Bỏ cacao đi thì còn mấy ly nhỉ @|Hồi nãy ai sửa size vậy @|@ ơi còn mã giảm không'],
['M','MUt','Chốt theo giờ đó nha @|Đúng rồi đổi sang giờ vừa nói giúp tớ @|@ sửa giờ theo tin trên đi|Lấy giờ mới đó nha @|Ừ chuyển qua giờ đó đi @|Chỉnh theo mốc vừa nhắn giúp mình @'],
['O','OUs2','Đổi ly đó lên L nha @|Cốc vừa nói sửa size L đi @|Ừ cho ly đó cỡ L @|Sửa đúng ly ấy thành L @|Đổi cốc đó lên size L giúp tớ @|Ly vừa hỏi cho sang L nhé @'],
['E','EUm','Chốt số vừa nhắn làm tổng nhé @|Ừ sửa tiền thành số đó @|Thay bill theo số trên giùm @|Cập nhật tổng theo tin trước nha @|Đúng số ấy đổi hộ chị @|Lấy số vừa báo thay vào hóa đơn @'],
['O','NI','Ừ để nguyên như cũ @|Không đổi đâu @|Mình chỉ đang hỏi @|Không làm vậy nha @|Bỏ qua đi @|Từ từ đã @'],
['M','NI','@ ơi nó bảo “rút tên em khỏi kèo” đấy|@ nhắn nguyên văn là đổi lịch qua 9h|Mình trích lời @ thôi “hủy hẹn ăn đi”|“Bỏ tên tôi” là câu @ nói hôm kia|@ có bảo gạch tên đâu nhỉ|Nếu @ không đi thì sao nhỉ'],
['E','EUn','Chỉnh thẻ tiền về 7 người @|Bill của mình chia lại cho 7 bạn @|Sửa hóa đơn chia 7 người nha @|Chỉ đổi số người trả tiền lên 7 @|Chọn hóa đơn chia 7 phần nhé @|Chia lại tiền 7 người đi @'],
['O','OUs2','Trong đơn nước đổi ly số 2 qua L nhé @|Sửa cốc thứ hai của mình thành L @|Đổi ly thứ hai bên thẻ gom đơn lên L @|Chuyển ly thứ hai qua size L nha @|Chỉnh ly thứ hai của anh lên L @|Trong đơn chung cho ly thứ hai cỡ L @'],
['M','NI','Tớ đang xem thẻ chia tiền thôi @|Không đụng vào lịch ăn nha @|Cả hai thẻ nhìn ổn rồi @|Mình kiểm tra lại hóa đơn chút @|Kệ hai thẻ đó đi @|Để nguyên cả hai nhé @'],
['O','OQx','Hủy thẻ gom món này nha @|Hủy đơn chung của cả nhóm @|Bỏ cả thẻ order này đi @|Xóa toàn bộ thẻ đơn chung nhé @|Hủy đơn cho cả phòng đi @|Tớ muốn hủy thẻ đặt món này @'],
['E','NI','Bên mình chuyển khoản chưa @|@ cho xin ảnh hóa đơn nhé|Tờ bill mới in bị mờ @|Tớ trả tiền hôm qua rồi @|@ ơi gửi mình mã QR|Chia như vậy hợp lý rồi @']
]

const foods='bánh cuốn chay|bún cá miền Tây|cacao dừa|bánh căn tôm|bún bò cay|bánh mì pate|trà sen vàng|xôi gà nấm|chè sương sa|bánh canh cua|trà ô mai|bún đậu chay'.split('|')
const names='Hà|Hoàng|Sơn|Phương|Tú|Uyên|Duy|Giang|Vinh|Nhi|Hiếu|Trâm'.split('|')
const menu=['Ô long','Cacao','Matcha']
const intro=['Mọi người xem lại kế hoạch giúp nhé','Mình vừa đọc xong','Để mình kiểm tra chút','Nhắn tiếp ở đây nha','Ừ cứ nói đi','Mình đang nghe đây','Có gì thay đổi không','Đợi tớ xem lại','Tớ mở được rồi','Bên này thấy rồi']
const card='Living Chat · Chia tiền\nTiền xe\n300k\n3 người'
export const cases=[]
for(let i=0;i<12;i++)sets.forEach(([s,label,forms],g)=>{
  const j=(i*5+g)%12
  const who=names[j],money=410+g*13+i*17
  const food=g<6||g===7||g===10||g===20
  const text=forms.split('|')[i%6].replaceAll('@',food?foods[j]:who).replaceAll('#',money)+(i>=6?' ạ':'')
  const turns=Array.from({length:10},(_,k)=>intro[(k+j)%10])
  if(g===30)turns[9]='Giờ mới là 19h30 nhé'
  if(g===31)turns[9]='Ý bạn là ly thứ hai trong đơn bạn đúng không?'
  if(g===32)turns[9]='Tổng hóa đơn đúng là '+money+'k'
  if(g===33)turns[9]='Muốn đổi ly cacao cuối sang S không?'
  if(g>=35&&g<=37)turns[7]=s==='E'?'Living Chat · Hẹn ăn\nBữa trưa\n12h\nQuán X':card
  if(![30,31,32,33].includes(g))turns[9]=s==='-'?'Có ai muốn đề xuất gì cho nhóm không?':s==='M'||s==='MJ'?'Buổi ăn tối mai lúc 18h còn ai cần thay đổi gì không?':s==='O'||s==='O0'?'Đơn đang mở, cần sửa món nào thì nhắn nha':'Mọi người kiểm tra bill 500k chia 6 người nhé'
  turns.push(text)
  cases.push({id:cases.length+1,s,turns,speakers:turns.map((_,k)=>k===10?'1':String((k+i)%3+1)),menu,label,g,split:i<2?'validation':'test',money,settled:g===18})
})
export function fixture(c){
  const room={epoch:'a',members:['1','2','3'],votes:['1','2','3'],policy:2,since:Date.now()-120000,after:'0'}
  if(c.s!=='-'){
    const d=room.draft={id:'d',revision:'v',owner:'1',locked:false,items:[],startedAt:Date.now()-60000}
    if(c.s.startsWith('M'))Object.assign(d,{scenario:'meal',title:'Hẹn ăn',time:'18:00, 25/12/2026',day:Math.floor(Date.now()/86400000)+1,participants:c.s==='MJ'?['2']:['1','2']})
    if(c.s==='E')Object.assign(d,{scenario:'expense',title:'Chia tiền',amount:'500k',people:'6 người',settled:c.settled})
    if(c.s.startsWith('O'))Object.assign(d,{scenario:'order',title:'Đơn chung',items:menu.map((name,i)=>({name,id:String(i+1),qty:2,size:'M',owner:i===2?'2':'1'})).slice(c.s==='O'?0:2)})
  }
  const items=c.turns.map((content,i)=>({content,sender_id:c.speakers[i],message_id:String(i+1),room_sequence:String(i+1),time_created:new Date(Date.now()-11000+i*1000).toISOString()}))
  return {room,items}
}
