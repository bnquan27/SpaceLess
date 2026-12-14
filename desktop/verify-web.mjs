// Run from the repository root after building the desktop binary with --features qa.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'

const { chromium } = createRequire(import.meta.url)(resolve(process.env.SPACELESS_TEST_TOOLS || '.tools/worker/node_modules', 'playwright'))
const host = 'https://spaceless.example.test'
const token = 'ab'.repeat(32)
const state = 'x'.repeat(43)
const browser = await chromium.launch({ headless: true, executablePath: process.env.SPACELESS_CHROMIUM })
const dir = resolve('docs/qa/gpui')
let address
const api = createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json')
  if (req.url === '/api/v1/status') return res.end('{"status":"ready"}')
  if (req.url !== '/api/v1/auth/forgot-password') return res.writeHead(404).end()
  let body = ''
  for await (const c of req) body += c
  address = JSON.parse(body).desktop_return
  res.end('{}')
})

async function verify(max) {
  const prefix = max ? 'max70' : 'std70'
  const viewport = max ? { width: 1707, height: 889 } : { width: 1100, height: 790 }
  const page = await browser.newPage({ viewport })
  const shot = name => page.screenshot({ path: resolve(dir, prefix + '-' + name + '.png') })
  await page.route(host + '/**', route => route.fulfill({
    path: route.request().url().endsWith('/open.js') ? 'web/open.js' : 'web/index.html'
  }))
  await page.addInitScript(denied => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      async writeText(value) {
        if (denied) throw new Error('denied')
        window.copied = value
      }
    } })
  }, max)
  const open = page.locator('#open')
  const fallback = page.locator('#fallback')
  const code = page.locator('#code')
  const visit = async path => {
    await page.goto('about:blank')
    await page.goto(host + path)
  }
  for (const path of ['/invite/', '/invite/' + 'a'.repeat(257), '/invite/abc?extra=1',
    '/invite/a%2Fb', '/reset-password#token=x', '/reset-password/members?token=bad',
    '/reset-password?token=' + token + '#token=' + token,
    '/reset-password#token=' + token + '&token=' + token]) {
    await visit(path)
    for (const element of [open, code, fallback]) assert.equal(await element.isVisible(), false)
  }
  await visit((max ? '/reset-password/members' : '/reset-password') + '#token=bad')
  const renew = await page.locator('#renew').getAttribute('href')
  assert.equal(renew, (max ? 'spacelessmembers' : 'spacelessapp') + '://forgot-password')
  await shot('invalid')
  for (const value of ['a'.repeat(256), 'An_123-xy']) {
    await visit('/invite/' + value)
    assert.equal(await open.getAttribute('href'), 'spacelessapp://invite/' + value)
    assert.equal(await code.inputValue(), value)
    // Keep the installed app untouched while exercising Chromium's missing-handler path.
    const missing = 'spaceless-qa-' + crypto.randomUUID() + '://invite/' + value
    const session = await page.context().newCDPSession(page)
    await session.send('Page.enable')
    const requests = []
    session.on('Page.frameRequestedNavigation', event => requests.push(event.url))
    await open.evaluate((el, url) => { el.href = url }, missing)
    await open.click()
    await page.waitForTimeout(300)
    await session.detach()
    assert.ok(requests.includes(missing))
    assert.equal(page.url(), host + '/invite/' + value)
    assert.match(await page.locator('#help').innerText(), /Thêm kênh → Tham gia kênh rồi dán mã/)
    assert.equal(await code.inputValue(), value)
    await open.evaluate((el, url) => { el.href = url }, 'spacelessapp://invite/' + value)
    assert.equal(await code.isVisible(), true)
    await page.locator('#copy').click()
    if (max) {
      assert.deepEqual(await code.evaluate(el => [el === document.activeElement, el.selectionStart, el.selectionEnd]), [true, 0, value.length])
    } else assert.equal(await page.evaluate(() => window.copied), value)
  }
  await shot('invite')
  for (const path of ['/reset-password', '/reset-password/members']) {
    const app = (path.endsWith('members') ? 'spacelessmembers' : 'spacelessapp') + '://reset-password/' + token
    for (const suffix of ['', '&port=65536&state=' + state, '&port=4567&state=short']) {
      await visit(path + '?token=' + token + suffix)
      assert.equal(await open.getAttribute('href'), app)
      assert.equal(await code.isVisible(), false)
    }
  }
  await shot('scheme')
  address = null
  const run = promisify(execFile)(resolve('desktop/target/debug/spaceless.exe'), max ? [renew, '--maximized'] : [renew], {
    timeout: 75000, env: {
      ...process.env, USERNAME: prefix + 'WebQA', SPACELESS_QA_SCALE: '100',
      SPACELESS_DESKTOP_LOCAL_API: 'http://127.0.0.1:' + api.address().port + '/api/v1',
      SPACELESS_QA_DATA: resolve('desktop/target/' + prefix + '-web-' + Date.now()),
      SPACELESS_QA_KEYS: `sleep:3500 shot:${prefix}-forgot type:an%40example.test enter sleep:12500`,
      SPACELESS_SCREENSHOT: resolve(dir, prefix + '-form.png')
    }
  })
  try {
    for (let i = 0; i < 200 && !address; i++) await wait(100)
    assert.ok(address)
    const path = max ? '/reset-password/members?' : '/reset-password#'
    const link = host + path + 'token=' + token + '&port=' + address.port + '&state='
    const submit = async proof => {
      await page.goto(link + proof, { waitUntil: 'commit' })
      await page.waitForURL('http://127.0.0.1:*/reset?**', { timeout: 3500 })
      return page.locator('h1').innerText()
    }
    assert.match(await submit(state), /không hợp lệ/)
    await page.goBack({ waitUntil: 'domcontentloaded' })
    assert.equal(await fallback.getAttribute('href'), (max ? 'spacelessmembers' : 'spacelessapp') + '://reset-password/' + token)
    await shot('retry')
    await page.goto('about:blank')
    assert.match(await submit(address.state), /Tiếp tục trong SpaceLess/)
    await shot('sent')
    console.log(prefix, 'invite, clipboard, invalid URLs, fallback, rejected and accepted loopback passed')
  } finally {
    await run
    await page.close()
  }
}

try {
  await mkdir(dir, { recursive: true })
  await new Promise(resolve => api.listen(0, '127.0.0.1', resolve))
  await verify(false)
  await verify(true)
} finally {
  await browser.close()
  api.close()
  api.closeAllConnections()
}
