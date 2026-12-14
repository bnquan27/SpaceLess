import assert from 'node:assert/strict'
import { createServer, request as forward } from 'node:http'
import { connect } from 'node:net'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { mkdir, stat } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { crc32, deflateSync } from 'node:zlib'

function swatch(rgb) {
  function chunk(type, bytes) {
    const data = Buffer.concat([Buffer.from(type), bytes])
    const length = Buffer.alloc(4), crc = Buffer.alloc(4)
    length.writeUInt32BE(bytes.length)
    crc.writeUInt32BE(crc32(data))
    return Buffer.concat([length, data, crc])
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.from([0,0,0,1,0,0,0,1,8,2,0,0,0])),
    chunk('IDAT', deflateSync(Buffer.from([0, ...rgb]))), chunk('IEND', Buffer.alloc(0))])
}

export async function verifyImages({ api, account, request, uploadSigned }) {
  const reader = await account({ full_name: 'Minh An' })
  const owner = await account({ full_name: 'Binh' })
  async function attach(channel, color) {
    const bytes = swatch(color)
    const token = channel ? owner.token : reader.token
    const path = channel ? '/channels/' + channel.channel_id : '/users/me'
    const body = { file_name: 'fixture.png', mime_type: 'image/png', file_size_bytes: bytes.length }
    if (channel) body.purpose = 'ICON'
    const { body: grant } = await request('POST', path + (channel ? '/images' : '/avatar') + '/uploads/presign', { token, body })
    assert.equal((await uploadSigned(grant, bytes)).status, 200)
    await request('PATCH', path, { token, body: { [channel ? 'icon_upload_id' : 'avatar_upload_id']: grant.upload_id } })
    return grant.upload_id
  }
  const join = c => request('POST', '/channel-links/' + c.invite_code + '/join', { token: reader.token })
  async function channel(channel_name) {
    const { body } = await request('POST', '/channels', { token: owner.token, status: 201, body: { channel_name } })
    await join(body.channel)
    return body.channel
  }
  const avatar = await attach(null, [10,160,100])
  const icon = await attach(await channel('Đội thử'), [30,100,240])
  const restricted = await channel('Đội thử')
  const moderator = await account({ full_name: 'Dieu hanh' })
  await request('POST', '/channel-links/' + restricted.invite_code + '/join', {token:moderator.token})
  const route = '/channels/' + restricted.channel_id
  await request('PATCH', route + '/members/' + moderator.id + '/role', {
    token:owner.token, body:{role:'MODERATOR'}
  })
  await request('DELETE', route + '/members/' + owner.id, {token:moderator.token,status:403})
  const late = await attach(restricted, [255,100,0])
  const downloads = new Map()
  const held = Promise.withResolvers()
  const sockets = new Set()
  // Hold a successful file response after the Worker authorizes it, before GPUI receives it.
  const proxy = createServer((req, res) => {
    const upstream = forward({ hostname: api.hostname, port: api.port, path: req.url, method: req.method,
      headers: { ...req.headers, host: api.host, 'accept-encoding': 'identity' } }, async response => {
      const path = req.url.split('?')[0]
      if (path.startsWith('/api/v1/images/') && response.statusCode === 200) {
        let data = ''
        for await (const chunk of response) data += chunk
        const grant = JSON.parse(data)
        const url = new URL(grant.url)
        assert.equal(url.origin, api.origin)
        url.port = String(proxy.address().port)
        grant.url = url.href
        res.setHeader('content-type', 'application/json')
        return res.end(JSON.stringify(grant))
      }
      const id = /^\/files\/(\d+)/.exec(req.url)?.[1]
      if (id && response.statusCode === 200) {
        downloads.set(id, (downloads.get(id) || 0) + 1)
        if (id === late && downloads.get(id) === 1) await held.promise
      }
      res.writeHead(response.statusCode, response.headers)
      response.pipe(res)
    })
    upstream.on('error', () => res.destroy())
    req.pipe(upstream)
  })
  proxy.on('upgrade', (req, client, head) => {
    const upstream = connect(api.port, api.hostname, () => {
      const headers = Object.entries({ ...req.headers, host: api.host }).map(([k,v]) => k + ': ' + v)
      upstream.write(['GET ' + req.url + ' HTTP/1.1', ...headers, '', ''].join('\r\n'))
      upstream.write(head)
      client.pipe(upstream).pipe(client)
    })
    for (const socket of [client, upstream]) {
      sockets.add(socket)
      socket.on('error', () => socket.destroy())
    }
  })
  await new Promise(r => proxy.listen(0, '127.0.0.1', r))
  const prefix = process.argv.includes('--maximized') ? 'max73' : 'std73'
  const dir = resolve('docs/qa/gpui')
  await mkdir(dir, { recursive:true })
  const shot = key => resolve(dir, prefix + '-' + key + '.png')
  const start = Date.now()
  const child = spawn(resolve('desktop/target/debug/spaceless.exe'), prefix === 'max73' ? ['--maximized'] : [], {
    env: { ...process.env, USERNAME: prefix + 'Images', SPACELESS_QA_SCALE:'100',
      SPACELESS_DESKTOP_LOCAL_API: 'http://127.0.0.1:' + proxy.address().port + '/api/v1',
      SPACELESS_QA_DATA: resolve('desktop/target/' + prefix + '-' + start), SPACELESS_SCREENSHOT: shot('end'),
      SPACELESS_QA_KEYS: 'sleep:3400 ctrl-a type:' + reader.username + ' tab type:' + reader.password +
        ' enter sleep:3500 shot:' + prefix + '-allowed sleep:4500 shot:' + prefix + '-removed sleep:3500 shot:' + prefix +
        '-late sleep:4500 shot:' + prefix + '-restored sleep:2600 shot:' + prefix + '-rename ctrl-k sleep:500 type:doi sleep:450 shot:' + prefix +
        '-found down sleep:450 shot:' + prefix + '-second enter sleep:800 shot:' + prefix +
        '-opened ctrl-k sleep:500 type:zzz123 sleep:450 shot:' + prefix + '-empty escape sleep:400' }, stdio:['ignore','ignore','inherit'] })
  const done = once(child, 'exit')
  async function checkpoint(name) {
    while (child.exitCode === null && Date.now()-start < 65000) {
      if ((await stat(shot(name)).catch(() => null))?.mtimeMs >= start) return wait(350)
      await wait(100)
    }
    throw Error('Missing screenshot ' + name)
  }
  try {
    await checkpoint('allowed')
    console.log('authorized downloads', downloads.size)
    for (const id of [avatar,icon,late]) assert.equal(downloads.get(id), 1)
    await request('DELETE', '/channels/' + restricted.channel_id + '/members/' + reader.id, { token: moderator.token, status: 204 })
    await request('GET', '/images/' + late + '/url', {token:reader.token, status:404})
    await checkpoint('removed')
    held.resolve()
    await checkpoint('late')
    await join(restricted)
    await checkpoint('restored')
    assert.equal(downloads.get(late), 2, 'Rejoin requires a new authorized download')
    await request('PATCH', route, { token:reader.token, body:{channel_name:'Không được sửa'}, status:403 })
    await request('PATCH', route, { token:owner.token, body:{channel_name:'Đội mới', description:'Đã đổi tên'} })
    const snapshot = (await request('GET', '/bootstrap', {token:reader.token})).body
    assert.equal(snapshot.channels.find(c => c.channel_id === restricted.channel_id).channel_name, 'Đội mới')
    assert.equal((await done)[0], 0)
    console.log('PASS authorized avatar, icon, delayed response, revocation and rejoin')
  } finally {
    held.resolve()
    if (child.exitCode === null) child.kill()
    for (const socket of sockets) socket.destroy()
    proxy.close()
    proxy.closeAllConnections()
  }
}
