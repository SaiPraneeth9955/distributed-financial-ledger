import {readdirSync,readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {strict as assert} from 'node:assert'
const manifest='evidence/manifest.json'
const files=['evidence','docs/screens','docs/design'].flatMap(dir=>readdirSync(dir).map(f=>dir+'/'+f))
  .filter(f=>f!==manifest).concat(['docs/demo.mp4','docs/briefing.pdf','docs/captions.json']).sort()
const sums=Object.fromEntries(files.map(f=>[f,createHash('sha256').update(readFileSync(f)).digest('hex')]))
if(process.argv[2]==='generate')writeFileSync(manifest,JSON.stringify(sums,null,2)+'\n')
else if(process.argv[2]==='verify'){
  assert.deepEqual(sums,JSON.parse(readFileSync(manifest)))
  const trials=readFileSync('evidence/boundaries.jsonl','utf8').trim().split(/\r?\n/).map(JSON.parse)
  const hits=trials.filter(x=>x.exit===86)
  const recovered=trials.filter(x=>x.final)
  assert.equal(hits.length,14)
  assert.equal(recovered.length,14)
  for(const row of hits){
    const match=recovered.find(x=>x.boundary===row.boundary&&x.trial===row.trial)
    assert.equal(match.final.receipts,1)
    assert.equal(match.final.receipt,match.final.simulated)
    assert.equal(match.final.inbox,5)
    assert.match(match.oracle,/^\d+\|0\s+\d+\|0/m)
  }
  const runs=JSON.parse(readFileSync('evidence/optimized.json')).results
  assert.equal(runs.length,9)
  for(const run of runs)assert.equal(run.count,run.times.length)
  const captions=JSON.parse(readFileSync('docs/captions.json'))
  const video=JSON.parse(readFileSync('evidence/video.json')).streams[0]
  assert.equal(captions.at(-1).endMs,Number(video.duration)*1000)
}
else throw Error('Expected generate or verify')
console.log(files.length,'evidence artifacts',process.argv[2]==='generate'?'recorded':'verified')
