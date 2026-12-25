import {session,listAccounts} from './exercise.mjs'
import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
const compose=(...args)=>execFileSync('docker',['compose','-p','dfl_lab',...args],{stdio:'pipe'})
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const api=await session()
const accounts=await listAccounts(api)
const source=accounts.find(a=>a.name==='Operating cash').id
const destination=accounts.find(a=>a.name==='Supplier payments').id
const input={source,destination,amount:234,scenario:'LOST'}
const key=randomUUID()
let p
try {
  compose('kill','worker')
  compose('stop','kafka')
  p=await api('/payments',input,key)
  await api('/payments/'+p.id+'/capture',{})
  assert.equal((await api('/payments/'+p.id)).payment.state,'PENDING')
  console.log('Broker stopped and worker killed. Reservation and capture committed.',p.id)
  compose('kill','api')
} finally {
  compose('start','kafka')
  compose('start','api','worker')
}
let next
for(let i=0;i<60;i++){
  try {next=await session();break} catch {await delay(1000)}
}
assert(next)
assert.deepEqual(await next('/payments',input,key),p)
console.log('Original response recovered after API termination.')
for(let i=0;i<90;i++){
  const data=await next('/payments/'+p.id)
  if(data.payment.state==='SETTLED'){
    assert.equal(data.journal.length,6)
    assert.equal(data.receipts.length,1)
    console.log('Recovered settlement with six legs and one receipt',await next('/health'))
    process.exit(0)
  }
  await delay(1000)
}
throw Error('Settlement still pending')
