import {readdirSync,readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {strict as assert} from 'node:assert'
const manifest='evidence/manifest.json'
const files=['evidence','docs/screens','docs/design'].flatMap(dir=>readdirSync(dir).map(f=>dir+'/'+f))
  .filter(f=>f!==manifest).sort()
const sums=Object.fromEntries(files.map(f=>[f,createHash('sha256').update(readFileSync(f)).digest('hex')]))
if(process.argv[2]==='generate')writeFileSync(manifest,JSON.stringify(sums,null,2)+'\n')
else if(process.argv[2]==='verify')assert.deepEqual(sums,JSON.parse(readFileSync(manifest)))
else throw Error('Expected generate or verify')
console.log(files.length,'evidence artifacts',process.argv[2]==='generate'?'recorded':'verified')
