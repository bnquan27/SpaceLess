import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { appendFile, copyFile, readFile, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { build } from 'esbuild'

async function mount(page) {
  const {outputFiles} = await build({
    stdin:{loader:'tsx', resolveDir:resolve('.'), contents:`
      import { createRoot } from 'react-dom/client'
      import Board from '@/components/ui/workspace/voice-excalidraw-board'
      import { VoiceRoomCollaboration } from '@/lib/voice-collaboration'
      const out = window.out = []
      const board = window.board = new VoiceRoomCollaboration('Bình',{
        send:async text=>out.push([true,text,null]),
        sendSnapshot:async (text,to)=>out.push([false,text,to ?? null])
      })
      board.openBoard()
      createRoot(document.getElementById('app')).render(<Board collaboration={board}/>)
    `},
    bundle:true, write:false, outdir:'desktop/target/qa', jsx:'automatic',
    conditions:['production'], alias:{'@':resolve('src')}, define:{'process.env.NODE_ENV':'"production"'},
    loader:{'.woff2':'dataurl','.woff':'dataurl','.svg':'dataurl','.png':'dataurl'}
  })
  await page.route('**/*', route => route.request().url()==='http://127.0.0.1/' ?
    route.fulfill({contentType:'text/html',body:'<!doctype html><style>body{margin:0}[data-excalidraw-board]{width:100vw;height:100vh}</style><div id="app"></div>'}) : route.abort())
  await page.goto('http://127.0.0.1/')
  for (const file of outputFiles) {
    if (file.path.endsWith('.css')) await page.addStyleTag({content:file.text})
    if (file.path.endsWith('.js')) await page.addScriptTag({content:file.text})
  }
  await page.locator('canvas.interactive').waitFor({timeout:10000})
}

export async function verifyLegacyBoard({api, account, request, channel, room, reader, data, bus, dir}) {
  const {chromium} = createRequire(import.meta.url)(resolve(process.env.SPACELESS_TEST_TOOLS,'playwright'))
  const {token} = await account({full_name:'Bình'})
  await request('POST','/channel-links/'+channel.invite_code+'/join',{token})
  const voice = '/rooms/'+room.room_id+'/voice'
  const browser = await chromium.launch({headless:true})
  let app, peer
  try {
    const {body} = await request('POST',voice+'/join',{token})
    peer = body.voice_session_id
    const page = await browser.newPage({viewport:{width:1100,height:720}})
    await mount(page)
    const shot = name => resolve(dir,'legacy121-'+name+'.png')
    await copyFile('packaging/logo.png',resolve(data,'logo.png'))
    const keys = 'sleep:2700 ctrl-a type:'+reader.username+' tab type:'+reader.password+
      ' enter sleep:3200 ctrl-k sleep:500 type:nhom sleep:500 enter sleep:3000 click:772,34 sleep:1600'+
      ' p drag:760,564,890 sleep:650 hover:700,352 sleep:4500 shot:legacy121-cross'+
      ' sleep:4600 shot:legacy121-left r click:657,177 click:365,290 sleep:600 o click:734,177 click:427,327 sleep:700'+
      ' d click:630,284 sleep:600 a click:861,340 sleep:600 l click:375,513 sleep:600 f click:874,475 sleep:600'+
      ' t click:634,555 sleep:800 type:SpaceLess ctrl-enter sleep:1300 hover:690,457 drop:logo.png sleep:5500'+
      ' shot:legacy121-objects ctrl-shift-l sleep:1400'
    app = spawn(resolve('desktop/target/debug/spaceless.exe'),[],{timeout:65000,stdio:['ignore','ignore','inherit'],
      env:{...process.env,USERNAME:'Legacy121',SPACELESS_QA_SCALE:'100',TMP:data,TEMP:data,SPACELESS_QA_DATA:data,
        SPACELESS_QA_DEVICES:'440',SPACELESS_QA_CALL:'board',SPACELESS_DESKTOP_LOCAL_API:new URL('/api/v1',api).href,
        SPACELESS_SCREENSHOT:shot('end'),SPACELESS_QA_KEYS:keys}})
    const done = once(app,'exit')
    const records = async () => (await readFile(bus,'utf8')).split('\n').slice(0,-1).map(line=>JSON.parse(line))
    let at = 0
    const exchange = async () => {
      const lines = await records()
      const fresh = lines.slice(at).filter(([from,,,to])=>from!==peer && (!to || to==='voice-'+peer))
      at = lines.length
      const out = await page.evaluate(lines=>{
        for (const [from,event,text] of lines) {
          if (event) board.receive(text,{id:'voice-'+from,name:'Minh An'})
          else board.receiveSnapshot(text)
        }
        return window.out.splice(0)
      },fresh)
      if (out.length) await appendFile(bus,out.map(line=>JSON.stringify([peer,...line])+'\n').join(''))
    }
    const until = async check => {
      while (app.exitCode===null && app.signalCode===null) {
        await wait(100)
        if (!await stat(bus).catch(()=>null)) continue
        await exchange()
        if (await page.evaluate(check)) return
      }
      throw Error('No board update: '+check)
    }
    await until(()=>board.getSnapshot().scene.some(e=>e.type==='freedraw') && board.getSnapshot().cursors.length===1)
    const invalid = {kind:'cursor',seq:Number.MAX_SAFE_INTEGER,point:null,scene:true}
    await appendFile(bus,JSON.stringify([peer,true,JSON.stringify(invalid),null])+'\n')
    await page.locator('canvas.interactive').click({position:{x:500,y:500}})
    await page.keyboard.press('p')
    await page.mouse.move(235,235)
    await page.mouse.down()
    await page.mouse.move(395,265,{steps:42})
    await page.mouse.up()
    await page.keyboard.press('Escape')
    await page.mouse.move(465,220)
    await wait(200)
    await exchange()
    const pens = await page.evaluate(()=>board.getSnapshot().scene.filter(e=>e.type==='freedraw'))
    assert.deepEqual(pens.map(p=>p.strokeColor),['#1e1e1e','#7052b6'])
    assert.ok(pens[0].points.length>=6 && pens[1].points.length>=42)
    const dark = await page.evaluate(()=>{
      const ctx = document.querySelector('canvas.static').getContext('2d')
      const pixels = ctx.getImageData(435,315,125,20).data
      let black = 0
      for (let i=0;i<pixels.length;i+=4) if (pixels[i+3]>200 && pixels[i]<70) black++
      return black
    })
    assert.ok(dark>100,'React did not paint the native pen')
    await page.screenshot({path:shot('web')})
    await page.evaluate(()=>{
      const ink = {color:'#7052b6',width:2,opacity:1,points:Array(400).fill([50,80])}
      if (board.addStroke({...ink,points:[...ink.points,[0,0]]})) throw Error('401 points accepted')
      for (let i=0;i<240;i++) if (!board.addStroke(i ? {...ink,points:[[i,i]]} : ink)) throw Error('Valid stroke lost')
      if (board.addStroke(ink)) throw Error('241st stroke accepted')
      board.moveCursor([465,220],ink,true)
      board.requestSync()
    })
    await exchange()
    await until(()=>board.getSnapshot().scene.some(e=>e.type==='image') && board.getSnapshot().files.size===1)
    const state = await page.evaluate(()=>({
      kinds:[...new Set(board.getSnapshot().scene.filter(e=>!e.isDeleted).map(e=>e.type))].sort(),
      image:[...board.getSnapshot().files.values()][0].dataURL
    }))
    assert.deepEqual(state.kinds,['arrow','diamond','ellipse','frame','freedraw','image','line','rectangle','text'])
    assert.ok(Buffer.from(state.image.split(',')[1],'base64').equals(await readFile('packaging/logo.png')))
    await wait(800)
    assert.equal(await page.locator('[role=alert]').count(),0)
    await page.screenshot({path:shot('received')})
    const packets = await records()
    const reply = packets.find(([from,event,,to])=>from!==peer && !event && to==='voice-'+peer)
    assert.ok(reply,'No GPUI sync reply')
    const snapshot = JSON.parse(reply[2])
    assert.deepEqual(snapshot.scene.filter(e=>e.type==='freedraw').map(e=>e.points),pens.map(e=>e.points))
    assert.deepEqual(snapshot.strokes,await page.evaluate(()=>board.getSnapshot().strokes))
    const trail = packets.filter(([from,event])=>from===peer && event).map(line=>JSON.parse(line[2])).find(event=>event.ink)
    assert.equal(trail.ink.points.length,32)
    assert.equal((await done)[0],0)
    const native = async name => page.evaluate(async data=>{
      const img = new Image()
      img.src = 'data:image/png;base64,'+data
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.width
      canvas.height = img.height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img,0,0)
      const purple = ctx.getImageData(560,470,165,40).data
      const pointer = ctx.getImageData(790,455,60,45).data
      let ink = 0, cursor = 0
      for (let i=0;i<purple.length;i+=4) if (purple[i]===112 && purple[i+1]===82 && purple[i+2]===182) ink++
      for (let i=0;i<pointer.length;i+=4) if (Math.min(...pointer.slice(i,i+3))<100) cursor++
      return {ink,cursor}
    }, (await readFile(shot(name))).toString('base64'))
    const cross = await native('cross')
    assert.ok(cross.ink>100 && cross.cursor>100,'Missing web ink or pointer on GPUI')
    assert.equal((await native('left')).cursor,0,'Web pointer did not expire')
    console.log('GPUI ↔ React',pens.map(e=>e.points.length),'points,',snapshot.strokes.length,'legacy strokes, 9 types, matching PNG')
  } finally {
    if (app?.exitCode===null) app.kill()
    await browser.close()
    if (peer) await request('DELETE',voice+'/leave?voice_session_id='+peer,{token,status:204})
  }
}
