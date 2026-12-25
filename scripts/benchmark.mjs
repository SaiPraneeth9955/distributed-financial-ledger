import {session,listAccounts} from './exercise.mjs'
import {randomUUID} from 'node:crypto'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const api=await session('south.controller')
const results=[],warmups=[]
const file=process.env.BENCHMARK_FILE
assert(file && !file.includes('benchmark.json'),'Set a new output path to preserve the baseline')
const begin=Date.now()
const rounds=Number(process.env.ROUNDS||3)
const duration=Number(process.env.SECONDS||60)
const warmup=Number(process.env.WARMUP||30)
const destination=(await listAccounts(api)).find(a=>a.name==='Supplier payments').id
const source=(await api('/accounts',{name:'Load '+randomUUID(),currency:'USD',amount:1000000000})).id
const input={source,destination,scenario:'MISSING',amount:1}
async function load(clients,seconds) {
  const times=[]
  const start=performance.now()
  let errors=0, rejected=0
  await Promise.all(Array.from({length:clients},async()=>{
    while(performance.now()-start<seconds*1000) {
      const tick=performance.now()
      try {await api('/payments',input)}
      catch(e){if(e.actual===422)rejected++;else {errors++;console.error(e.message.slice(0,80))}}
      times.push(Math.round((performance.now()-tick)*100)/100)
    }
  }))
  const elapsed=(performance.now()-start)/1000
  times.sort((a,b)=>a-b)
  const percentile=p=>times[Math.ceil(times.length*p)-1]
  return {clients,seconds,elapsed,errors,rejected,count:times.length,perSecond:times.length/elapsed,
    p50:percentile(.5),p95:percentile(.95),p99:percentile(.99),times}
}
for(const clients of [1,8,32]) {
  const limited=(await api('/accounts',{name:'Contention '+randomUUID(),currency:'USD',amount:10})).id
  let accepted=0
  await Promise.all(Array.from({length:clients},async(_,index)=>{
    for(let i=index;i<64;i+=clients) {
      const key=randomUUID()
      const request={...input,source:limited}
      try {await api('/payments',request,key);accepted++}
      catch(e){assert.equal(e.actual,422)}
    }
  }))
  assert.equal(accepted,10)
  assert.equal((await api('/accounts/'+limited)).balance.toString(),"0")
  console.log('Overspend',clients,accepted,64-accepted)
  warmups.push(await load(clients,warmup))
  for(let i=0;i<rounds;i++){
    const result=await load(clients,duration)
    const health=await api('/health')
    results.push({...result,health,ended:Date.now()})
    writeFileSync(file,JSON.stringify({revision:process.env.REVISION,begin,duration,warmup,rounds,source,warmups,results}))
    console.log(JSON.stringify({...result,times:undefined,health}))
  }
}
