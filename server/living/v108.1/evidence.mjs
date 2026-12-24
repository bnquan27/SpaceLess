import fs from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const files=['test-flash.json','test-clef2.json','vectors.json','vectors.gz','frozen.json','../v108/test-flash.json','../v108/test-clef2.json','consent-617603c.rs','audit.json','diagnosis.json','results.jsonl','summary.json']
const sha=Object.fromEntries(files.map(f=>[f,createHash('sha256').update(fs.readFileSync(f)).digest('hex')]))
if(process.argv.includes('--record'))fs.writeFileSync('evidence.json',JSON.stringify(sha,null,2)+'\n',{flag:'wx'})
else assert.deepEqual(sha,JSON.parse(fs.readFileSync('evidence.json')))
