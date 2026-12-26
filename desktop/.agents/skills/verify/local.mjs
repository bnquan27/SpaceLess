import {registerHooks} from 'node:module'
import {resolve} from 'node:path'
import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'

process.env.SPACELESS_PG_BIN ??= resolve('server/target/db-v1-1-verify/bin')
process.env.SPACELESS_TEST_TOOLS ??= resolve('.tools/presence-qa/node_modules')
if (process.argv[2]==='media' && !existsSync('desktop/target/colors.mp4'))
  execFileSync('powershell.exe',['-NoProfile','-File',resolve('desktop/qa-media.ps1')],{windowsHide:true})
process.env.VERIFY_FLOW = process.argv[2]
process.argv.splice(2, Infinity, '--desktop-rooms', '--previews', '--links')
registerHooks({
  load(url,context,next) {
    const mod=next(url,context)
    if (!url.endsWith('/cloudflare-api/verify-local.mjs') || process.env.VERIFY_FLOW!=='call') return mod
    const original=String(mod.source)
    const source=original.replace(/  provider = voiceProcess\([\s\S]*?  const bindings = /,`
  const {startSFU}=await import('${new URL('sfu.mjs',import.meta.url).href}')
  provider=await startSFU(providerOrigin,voiceKey,voiceSecret)
  const bindings = `)
    if (source===original) throw Error('Local provider fixture changed')
    return {...mod,source}
  },
  resolve(specifier, context, next) {
    if (specifier === '../../desktop/verify-rooms.mjs' && context.parentURL.endsWith('/verify-local.mjs'))
      return {url:new URL('rooms.mjs',import.meta.url).href,shortCircuit:true}
    return next(specifier, context)
  }
})
await import('../../../../server/cloudflare-api/verify-local.mjs')
