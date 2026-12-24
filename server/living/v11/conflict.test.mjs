import test from 'node:test'
import assert from 'node:assert/strict'
import {apply,resolve} from './policy.mjs'
import {fixture} from '../v108.1/cases.mjs'
const room=s=>fixture({s,turns:[]}).room
const proposal=(op,value)=>({op,value,at:Date.now(),card:'d',revision:'v',source:['11']})
test('only affected user can answer time conflict and organizer keeps agreed time',()=>{
  const r=room('M')
  r.draft.availableAfter={'2':'19:00'}
  const q=apply(r,'1',true,proposal('time','17h30'))
  assert.ok(resolve(r,'1',true,q,{choice:'confirm'}))
  const privateQ=r.questions['2']
  assert.ok(!resolve(r,'1',true,privateQ,{choice:'yes'}))
  assert.ok(resolve(r,'2',false,privateQ,{choice:'yes'}))
  assert.ok(r.draft.time.startsWith('18:00'))
})
