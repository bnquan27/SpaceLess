#!/usr/bin/env node
import {randomBytes} from 'node:crypto'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {join, resolve} from 'node:path'

const token = 'ab'.repeat(32)
const email = 'type:ban shot:input enter'
const strength = 'type:Qa' + randomBytes(2).toString('hex') + '7!'
const flows = {
  login: ['--small', 'enter'],
  signup: ['--small', 'shift-tab enter sleep:500 shot:form enter'],
  forgot: ['--small', 'tab tab tab enter sleep:500 shot:form ' + email],
  'forgot-link': ['spacelessapp://forgot-password', email],
  'forgot-legacy': ['spacelessmembers://forgot-password', email],
  reset: ['spacelessapp://reset-password/' + token, strength],
  'reset-legacy': ['spacelessmembers://reset-password/' + token, strength]
}
const flow = process.argv[2]
const binary = resolve('desktop/target/debug/spaceless.exe')
const exe = readFileSync(binary)
assert(exe.includes('SPACELESS_QA_KEYS') && exe.includes('SPACELESS_QA_DATA'), 'Build with --features qa')
if (flow === 'doctor') {
  console.log(binary, exe.length, 'bytes, QA controls present')
  process.exit(0)
}
assert(Object.hasOwn(flows, flow), 'Choose doctor or ' + Object.keys(flows).join(', '))
const [arg, actions] = flows[flow]
const keys = 'sleep:2500 shot:before ' + actions + ' sleep:900'
mkdirSync('docs/qa/verify', {recursive:true})
const dir = mkdtempSync(resolve('docs/qa/verify', flow + '-'))
const data = mkdtempSync(resolve('desktop/target/verify-'))
const requests = []
const server = createServer((req, res) => {
  const route = req.method + ' ' + req.url
  requests.push(route)
  res.setHeader('content-type', 'application/json')
  if (route === 'GET /api/v1/status') res.end('{"status":"ready"}')
  else {
    res.statusCode = 404
    res.end('{}')
  }
})
console.log(dir)
const report = {binary, arg, keys: keys.replace(strength,'type:[masked]'), data, requests}
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  report.api = 'http://127.0.0.1:' + server.address().port + '/api/v1'
  const env = {...process.env}
  for (const name of Object.keys(env)) if (/^SPACELESS_/i.test(name)) delete env[name]
  const child = spawn(binary, [arg], {timeout:30000, stdio:'inherit', env:{
    ...env, USERNAME:'verify-' + process.pid, SPACELESS_QA_DATA:data,
    SPACELESS_DESKTOP_LOCAL_API:report.api, SPACELESS_QA_SCALE:'100',
    SPACELESS_SCREENSHOT:join(dir,'after.png'), SPACELESS_QA_KEYS:keys
  }})
  report.pid = child.pid
  const [exit, signal] = await once(child, 'exit')
  Object.assign(report, {exit, signal})
  assert.equal(exit, 0)
  assert(requests.length && requests.every(r => r === 'GET /api/v1/status'), JSON.stringify(requests))
  for (const name of [...keys.matchAll(/shot:(\w+)/g)].map(m => m[1]).concat('after')) {
    assert.equal(readFileSync(join(dir, name + '.png')).toString('ascii',1,4), 'PNG')
  }
} finally {
  server.close()
  server.closeAllConnections()
  report.files = readdirSync(data, {recursive:true})
  writeFileSync(join(dir, 'run.json'), JSON.stringify(report, null, 2))
  rmSync(data, {recursive:true})
}
console.log('Inspect the screenshots and run.json against the feature map.')
