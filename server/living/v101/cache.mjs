import {readFileSync as read} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {classifier,lexicalFeatures} from '../model.mjs'
export const json=p=>JSON.parse(read(p))
export const lines=p=>read(p,'utf8').trim().split('\n').map(JSON.parse)
export const patterns=json('../target/patterns.json')
export const wasm=new WebAssembly.Module(read('../target/encoder.wasm'))
export const base=classifier(wasm,patterns,true)
export const lexical=lexicalFeatures(patterns)
export function cache(name){
  const texts=json(name+'.json'), bytes=gunzipSync(read(name+'.gz'))
  if(bytes.length!==texts.length*2048)throw Error('vector cache')
  return new Map(texts.map((t,i)=>[t,Float32Array.from(new Float16Array(bytes.buffer,bytes.byteOffset+i*2048,1024))]))
}
