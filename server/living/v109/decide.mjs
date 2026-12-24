import {request as base,decode,models} from '../v108/decide.mjs'
export {decode,models}
export function request(row,draft){
  const body=base(row,draft)
  body.questions.source={
    type:'choice',
    instructions:'For the requested update, where is the new amount, headcount, time, venue, or the cup to resize? latest = explicit in latest. previous = latest adopts exactly one value from the immediately preceding turn, or references one of my cups identified there. alternatives = previous turn offers at least two of my cups and latest requests a size change without choosing. none = missing, unrelated, rejected, quoted, conflicting, belongs to another person, or no update. Never infer from older turns.',
    criteria:{latest:null,previous:null,alternatives:null,none:null}
  }
  return body
}
export async function decide(ai,model,row,draft){
  if(!Object.values(models).includes(model))throw Error('Unknown model')
  const body=request(row,draft)
  const {answers}=await ai.run(model,body)
  return decode(body.questions,answers)
}
