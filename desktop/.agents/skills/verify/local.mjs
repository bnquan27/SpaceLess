import {registerHooks} from 'node:module'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

process.env.SPACELESS_PG_BIN ??= resolve('server/target/db-v1-1-verify/bin')
process.env.SPACELESS_TEST_TOOLS ??= resolve('.tools/presence-qa/node_modules')
const binary=readFileSync('desktop/target/debug/spaceless.exe')
assert(binary.includes('SPACELESS_QA_KEYS') && binary.includes('SPACELESS_QA_DATA'), 'Build with --features qa')
if (process.argv[2]==='doctor') {
  console.log('QA controls present')
  process.exit(0)
}
assert.equal(process.argv[2],'mochi')
process.argv.splice(2, Infinity, '--desktop-rooms')
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '../../desktop/verify-rooms.mjs' && context.parentURL.endsWith('/verify-local.mjs'))
      return {url:new URL('rooms.mjs',import.meta.url).href,shortCircuit:true}
    return next(specifier, context)
  }
})
await import('../../../../server/cloudflare-api/verify-local.mjs')
