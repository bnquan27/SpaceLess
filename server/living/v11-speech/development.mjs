import {decode} from './expense.mjs'
import assert from 'node:assert/strict'
import {readFileSync as read} from 'node:fs'
const cases=JSON.parse(read('../v11-expense/blindExpenseSlice.json'))
const answers=JSON.parse(read('../v11-expense/answers.json'))
for(const [i,c] of cases.entries()){
  const {op,operand}=JSON.parse(answers[i].answer)
  if(c.op==='none')continue
  const result=decode({op,operand,kind:'request',targetSource:'m2'},{latest:{text:c.latest,key:'m2'},history:[{key:'m1',text:c.history.at(-1)}]})
  assert.equal(result?.op,c.op,c.latest)
}