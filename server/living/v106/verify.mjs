import test from 'node:test'
import assert from 'node:assert/strict'
import {session,dev} from './session.mjs'
import {lines} from '../v101/cache.mjs'
import {hold} from './decision.mjs'

const vectors=dev()
const cases=lines('../v105/cases.jsonl')
for(const id of [41,84]){
  const c=cases[id-1]
  test(c.turns[2],async()=>{
    const r=await session(c,vectors).run()
    assert.equal(r.changed,false)
    assert.equal(r.actual,'NI')
  })
}
test('preserve correct V10.5 outcomes including pauses',async()=>{
  const prior=lines('../v105/results.jsonl')
  for(const [i,c] of cases.entries()){
    const {v105,expected}=prior[i]
    if(v105.actual!==expected)continue
    const r=await session(c,vectors).run()
    assert.equal(r.actual,expected,c.turns[2])
    assert.deepEqual(r.after,v105.after,c.turns[2])
  }
})
for(const text of ['Bạn mình đổi ly số hai thành XL','Lan hẹn đi ăn lúc 18h','Bạn cùng trọ mình đang chia bill 482k cho 2 người','Anh họ em vừa xin rút khỏi buổi ăn','Mấy cô hàng xóm rủ nhau ăn chè','Phòng bên đang gom trà sữa','Khoan giảm một ly cacao']){
  test(text,()=>assert.ok(hold(text.normalize('NFD'))))
}
for(const text of ['Nhóm của tôi đang gom đơn trà sữa','Chị gái mình bận nên mình xin rút','Nhóm mình đang đặt bánh mì ai lấy báo nha','Tụi mình hẹn đi ăn 7h mai nha','Chị xin rút khỏi kèo tối','Bạn ơi chia hộ khoản 615k cho 5 người','Cho mình thêm một ly cacao','Mẹ mình bận nên cho mình rút khỏi kèo ăn nhé']){
  test(text,()=>assert.ok(!hold(text)))
}
