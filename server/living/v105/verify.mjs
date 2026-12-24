import test from 'node:test'
import assert from 'node:assert/strict'
import {session,dev} from './session.mjs'
import {lines} from '../v101/cache.mjs'

const vectors=dev()
const cases=lines('../v104/cases.jsonl')
for(const id of [97,172,220,295]){
  const c=cases[id-1]
  test(c.turns[2],async()=>{
    const r=await session(c,vectors).run()
    assert.equal(r.changed,false)
    assert.equal(r.actual,'NI')
  })
}
test('preserve previously correct actions on development set',async()=>{
  const prior=lines('../v104/results.jsonl')
  for(const [i,c] of cases.entries()){
    const {v104,expected}=prior[i]
    if(v104.actual!==expected)continue
    const r=await session(c,vectors).run()
    assert.equal(r.actual,expected,c.turns[2])
    assert.deepEqual(r.after,v104.after,c.turns[2])
  }
})

import {hold} from './decision.mjs'
for(const text of ['KHOAN, chia hóa đơn','Chưa vội xóa dòng hai','Tạm ngưng gom đồ','Nghe bảo bên sân bóng đặt trà','Phòng sáng tạo đang gom đồ ăn','Team kia đặt đồ']){
  test(text,()=>assert.ok(hold(text.normalize('NFD'))))
}
for(const text of ['Chia khoản tiền tối qua','Mở đơn cơm thịt kho ăn trưa','Nhóm mình đang gom đồ ai đặt báo nha','Cho tớ rút khỏi danh sách','Đổi ly thứ ba thành L','Chuyển khoản rồi chia lại cho 7 người']){
  test(text,()=>assert.ok(!hold(text)))
}
