import assert from 'node:assert/strict'
import test from 'node:test'
import {inspect,parseValue} from './numbers.mjs'
import {decode} from './expense.mjs'

const names='không một hai ba bốn năm sáu bảy tám chín'.split(' ')
function spell(n,full){
  const h=Math.floor(n/100),t=Math.floor(n/10)%10,u=n%10
  const a=h||full?[names[h],'trăm']:[]
  if(t>1)a.push(names[t],'mươi')
  else if(t)a.push('mười')
  else if(u&&a.length)a.push(n%2?'lẻ':'linh')
  if(u)a.push(t>1&&u===1?'mốt':t&&u===5?'lăm':names[u])
  return a.join(' ')
}
function money(n){
  const parts=[]
  for(const [scale,label] of [[1000000,' triệu'],[1000,' nghìn'],[1,'']]){
    const group=Math.floor(n/scale)%1000
    if(group)parts.push(spell(group,parts.length>0)+label)
  }
  return parts.join(' ')+' đồng'
}
test('round trip 10000 written amounts and 999 headcounts',()=>{
  for(let i=1;i<=10000;i++){
    const n=i<=1000?i*1000:(i*791903)%999999999
    const s=money(n)
    assert.equal(parseValue('amount',s),n,s)
    const {found,unresolved}=inspect(s)
    assert.deepEqual([unresolved,...found.map(t=>t.operand)],[false,n],s)
    if(i<1000)assert.equal(parseValue('people',spell(i,false)+' khách'),i)
  }
})
test('negation is not an unparsed zero, incomplete numbers still block fallback',()=>{
  const check=text=>decode({kind:'request',targetSource:'m3',op:'amount_add',operand:30000},{latest:{text,key:'m3'},history:[{key:'m1',text:'ship 30k'},{key:'m2',text:'vé xe 80k'}]})
  assert.equal(check('Cộng phí đó vào luôn, không cần hỏi lại').valueSource,'m1')
  for(const s of ['không đồng','1 củ','ba trăm','30k 2 lần'])assert.ok(!check(s))
  for(const [text,n] of [['tám khách',8],['một anh tài xế',1],['3 người không ăn',3],['một triệu không trăm bảy mươi lăm nghìn',1075000],['một triệu hai trăm ba mươi lăm nghìn',1235000]]){
    const {found,unresolved}=inspect(text)
    assert.deepEqual([unresolved,...found.map(t=>t.operand)],[false,n],text)
  }
})
