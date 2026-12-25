import {session,listAccounts} from './exercise.mjs'
import {execFileSync} from 'node:child_process'
import {writeFileSync,readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
assert.equal(process.env.LEDGER_URL,'http://localhost:8180')
const api=await session()
const destination=(await listAccounts(api)).find(a=>a.name==='Supplier payments').id
const sql=text=>execFileSync('docker',['exec','dfl_closure-db-1','psql','-XAtq','-U','owner','-d','ledger','-c','set search_path=finance; '+text],{encoding:'utf8'}).trim()
const runs=[]
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
for(const rate of [5,15,30]){
  const source=(await api('/accounts',{name:'Settlement '+randomUUID(),currency:'USD',amount:10000000})).id
  const begin=Date.now(),requests=[],samples=[]
  const seconds=60
  const tasks=new Set()
  const send=async()=>{
    const start=performance.now()
    const row={start:Date.now()}
    requests.push(row)
    try {
      const p=await api('/payments',{source,destination,amount:1,scenario:'SUCCESS'})
      row.id=p.id
      row.reserve=performance.now()-start
      await api('/payments/'+p.id+'/capture',{})
      row.capture=performance.now()-start-row.reserve
    }catch(e){row.error=e.actual||e.name}
  }
  for(let i=0;i<rate*seconds;i++){
    const wait=begin+i*1000/rate-Date.now()
    if(wait>0)await sleep(wait)
    if(tasks.size>=32){requests.push({error:'client limit'});continue}
    const task=send().finally(()=>tasks.delete(task))
    tasks.add(task)
  }
  await Promise.all(tasks)
  let health
  for(let i=0;i<60;i++){
    health=await api('/health')
    samples.push({stamp:Date.now(),...health})
    if(!health.lag&&!health.queued)break
    await sleep(1000)
  }
  const drainMs=Date.now()-begin-60000
  const raw=sql(`select p.id,p.state,extract(epoch from (j.occurred-p.created))*1000,extract(epoch from j.occurred)*1000,s.attempt
    from payment_intents p left join journal_transactions j on j.tenant=p.tenant and j.payment=p.id and j.action='SETTLE'
    left join simulator_receipts s on s.tenant=p.tenant and s.payment=p.id where p.source='${source}'`)
  const actual=new Map(raw.split('\n').map(line=>{const [id,state,elapsed,finished,attempt]=line.split('|');return [id,{state,elapsed:Number(elapsed),finished:Number(finished),attempt:Number(attempt)}]}))
  for(const r of requests)Object.assign(r,actual.get(r.id))
  const settled=requests.filter(r=>r.state==='SETTLED')
  const percentile=key=>{
    const v=settled.map(r=>r[key]).sort((a,b)=>a-b)
    return [.5,.95,.99].map(p=>v[Math.ceil(p*v.length)-1])
  }
  const oracle=sql(readFileSync('scripts/oracle.sql','utf8'))
  assert.match(oracle,/^\d+\|0\s+\d+\|0/m)
  const summary={rate,begin,seconds,offered:rate*seconds,settled:settled.length,failed:requests.filter(r=>r.state==='FAILED').length,
    errors:requests.filter(r=>r.error).length,completedPerSecond:settled.filter(r=>r.finished<=begin+60000).length/60,
    retries:settled.reduce((sum,r)=>sum+r.attempt-1,0),reserve:percentile('reserve'),capture:percentile('capture'),
    endToEnd:percentile('elapsed'),drainMs,health}
  runs.push({summary,requests,samples,oracle})
  writeFileSync('evidence/settlement-load.json',JSON.stringify(runs))
  console.log(JSON.stringify(summary))
}
