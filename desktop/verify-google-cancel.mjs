import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

const { chromium } = createRequire(import.meta.url)(resolve(process.env.SPACELESS_TEST_TOOLS || '.tools/worker/node_modules', 'playwright'))
const dir = resolve('docs/qa/gpui')
await mkdir(dir, { recursive: true })
const start = Date.now()
const attempts = []
const exchanges = []
const server = createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  res.setHeader('content-type', 'application/json')
  if (req.url === '/api/v1/qa/consent') {
    attempts.push(JSON.parse(body))
  } else if (req.url === '/api/v1/auth/google/exchange') {
    const {code, loopback_port} = JSON.parse(body)
    exchanges.push([code, loopback_port])
    res.statusCode = 401
  } else if (req.url === '/api/v1/users/me') {
    res.statusCode = 401
  }
  res.end('{"status":"ready"}')
})
const browser = await chromium.launch({headless:true})
let child
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const context = await browser.newContext({javaScriptEnabled:false})
  await context.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1'
    ? route.continue() : route.abort())
  const [oldTab, retryTab] = await Promise.all([context.newPage(), context.newPage()])
  const env = {...process.env, USERNAME:'Cancel13', SPACELESS_QA_GOOGLE:'cancel', SPACELESS_QA_SCALE:'100',
    SPACELESS_DESKTOP_LOCAL_API:'http://127.0.0.1:'+server.address().port+'/api/v1',
    SPACELESS_QA_DATA:resolve('desktop/target/qa-cancel-'+start),
    SPACELESS_SCREENSHOT:resolve(dir,'std13-rejected.png'),
    SPACELESS_QA_KEYS:'sleep:3000 click:825,592 sleep:1500 shot:std13-waiting escape sleep:1200 shot:std13-cancelled click:825,592 sleep:8800'}
  delete env.SPACELESS_QA_KEEP
  child = spawn(resolve('desktop/target/debug/spaceless.exe'), [], {env, timeout:30000, stdio:'ignore'})
  const done = once(child, 'exit')
  async function attempt(at) {
    while (Date.now()-start < 20000 && !attempts[at] && child.exitCode === null) await wait(50)
    assert.ok(attempts[at], 'Missing loopback consent attempt '+at)
    return attempts[at]
  }
  const address = ({port,state}, code) => 'http://127.0.0.1:'+port+'/?'+new URLSearchParams({state,code})
  const first = await attempt(0)
  await oldTab.setContent('<a href="'+address(first,'stale')+'">Return</a>')
  const retry = await attempt(1)
  assert.notEqual(first.state, retry.state)
  const oldUrl = await oldTab.locator('a').getAttribute('href')
  if (first.port === retry.port) {
    assert.equal((await oldTab.goto(oldUrl)).status(), 400)
  } else {
    await assert.rejects(oldTab.goto(oldUrl, {timeout:3000}), /ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET/)
  }
  assert.equal((await retryTab.goto(address({...first,port:retry.port},'stale'))).status(), 400)
  assert.equal(exchanges.length, 0)
  assert.equal((await retryTab.goto(address(retry,'latest'))).status(), 502)
  assert.equal((await done)[0], 0)
  assert.equal(attempts.length, 2)
  assert.deepEqual(exchanges, [['latest', retry.port]])
  for (const name of ['waiting','cancelled','rejected']) assert.ok((await stat(resolve(dir,'std13-'+name+'.png'))).mtimeMs >= start)
  console.log('PASS GPUI cancellation, retired callback and stale state rejected, only retry reached local exchange')
} catch (error) {
  throw new Error(error.message.replace(/state=[^&\s]*/g, 'state=REDACTED'))
} finally {
  if (child?.exitCode === null) child.kill()
  server.close()
  await browser.close()
}
