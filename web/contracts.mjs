import {session,listAccounts} from '../scripts/exercise.mjs'
import {randomUUID,createHmac} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import Ajv from 'ajv'
const base=process.env.LEDGER_URL||'http://localhost:8080'
const secrets=Object.fromEntries(readFileSync('.env','utf8').trim().split(/\r?\n/).map(l=>l.split('=')))
const api=await session()
const spec=await api('/../../v3/api-docs')
const expected=['/csrf','/internal/receipt',...['session','accounts','accounts/{id}','accounts/{id}/statement','payments','payments/{id}','payments/{id}/capture','payments/{id}/reverse','journal','audit','health','batches','batches/{id}/exceptions','batches/{id}/restart','batches/{id}/export','recovery','recovery/{id}'].map(s=>'/api/v1/'+s)]
assert.deepEqual(Object.keys(spec.paths).sort(),expected.sort())
const operations=Object.entries(spec.paths).flatMap(([path,item])=>Object.entries(item).map(([method,op])=>({path,method,op})))
for(const {path,method,op} of operations){
  assert(op.responses['200'])
  if(path!='/csrf'&&!path.endsWith('/session'))assert(op.security?.length)
  if(method==='post'&&path.startsWith('/api/'))assert(op.parameters.some(p=>p.name==='X-CSRF-TOKEN'&&p.required))
  assert(op['x-access'])
}
const schemas=spec.components.schemas
assert.equal(schemas.Transfer.properties.amount.format,'int64')
assert.equal(schemas.View.properties.balance.type,'string')
assert.deepEqual(schemas.Transfer.required.sort(),['amount','destination','scenario','source'])
const ajv=new Ajv({strict:false,formats:{int64:{type:'number',validate:Number.isSafeInteger},int32:{type:'number',validate:Number.isInteger}}})
const check=(name,value)=>assert(ajv.validate(schemas[name],value),ajv.errorsText())
const accounts=await listAccounts(api)
const source=accounts.find(x=>x.name==='Operating cash').id,destination=accounts.find(x=>x.name==='Supplier payments').id
const other=await session('south.controller'),auditor=await session('north.auditor'),operator=await session('north.operator')
const input={source,destination,amount:107,scenario:'MISSING'}
const tenant=(await api('/session')).tenant
const token=randomUUID()
const payment=await api('/payments',input,token)
check('Result',payment)
check('View',await api('/accounts/'+source))
const id=payment.id
const before=await api('/payments/'+id)
const balance=(await api('/accounts/'+source)).balance
const checks=[]
async function reject(name,fn,status){
  await fn()
  checks.push({name,status})
}
async function invalid(name,body,status=400,headers={}){
  await reject(name,()=>api('/payments',body,randomUUID(),status,headers),status)
}
await invalid('missing field',{...input,source:undefined},422)
await invalid('unknown field',{...input,extra:1})
await invalid('invalid UUID',{...input,source:'invalid'})
await invalid('zero',{...input,amount:0},422)
await invalid('negative',{...input,amount:-1},422)
await invalid('overflow',{...input,amount:1e20})
await invalid('fraction',{...input,amount:1.5})
await invalid('string amount',{...input,amount:'100'})
await invalid('cross currency',{...input,destination:accounts.find(x=>x.currency==='EUR'&&x.kind==='CUSTOMER').id},422)
await invalid('same account',{...input,destination:source},422)
await invalid('missing CSRF',input,403,{'X-CSRF-TOKEN':''})
await invalid('bad CSRF',input,403,{'X-CSRF-TOKEN':'invalid'})
await invalid('origin',input,403,{Origin:'https://example.org'})
await reject('conflicting key',()=>api('/payments',{...input,amount:108},token,409),409)
await reject('currency',()=>api('/accounts',{name:'Unsupported',currency:'XYZ',amount:1},undefined,422),422)
await reject('cross tenant account',()=>other('/accounts/'+source,undefined,undefined,404),404)
await reject('cross tenant payment',()=>other('/payments/'+id,undefined,undefined,404),404)
await reject('cross tenant capture',()=>other('/payments/'+id+'/capture',{},undefined,404),404)
await reject('operator reversal',()=>operator('/payments/'+id+'/reverse',{reason:'test'},undefined,403),403)
await reject('operator batch',()=>operator('/batches',{},undefined,403),403)
await reject('operator audit',()=>operator('/audit',undefined,undefined,403),403)
await reject('auditor reservation',()=>auditor('/payments',input,undefined,403),403)
await reject('early reversal',()=>api('/payments/'+id+'/reverse',{reason:'test'},undefined,409),409)
await reject('malformed cursor',()=>api('/payments?before=bad',undefined,undefined,400),400)
assert.equal((await fetch(base+'/api/v1/accounts')).status,401)
assert.deepEqual(await api('/payments/'+id),before)
assert.equal((await api('/accounts/'+source)).balance,balance)
assert.deepEqual(await api('/payments',input,token),payment)
await api('/payments/'+id+'/capture',{})
await reject('repeat capture',()=>api('/payments/'+id+'/capture',{},undefined,409),409)
const receipt={payment:id,tenant,amount:107,currency:'USD',status:'ACCEPTED',receipt:randomUUID()}
const nonce=randomUUID(),body=JSON.stringify(receipt)
async function webhook(name,code,delta=0,override={}){
  const time=Math.floor(Date.now()/1000)+delta
  const signature=createHmac('sha256',secrets.PARTNER_KEY).update(time+'.'+nonce+'.'+body).digest('hex')
  const res=await fetch(base+'/internal/receipt',{method:'POST',headers:{'Content-Type':'application/json',
    'X-Worker':secrets.WORKER_KEY,'X-Nonce':nonce,'X-Time':String(time),'X-Signature':signature,...override},body})
  assert.equal(res.status,code,name)
  checks.push({name,status:code})
}
await webhook('forged',401,0,{'X-Signature':'invalid'})
await webhook('expired',401,-120)
await webhook('worker auth',401,0,{'X-Worker':'invalid'})
assert.equal((await api('/payments/'+id)).journal.length,4)
await webhook('signed',200)
await webhook('replay',409)
const settled=await api('/payments/'+id)
assert.equal(settled.receipts.length,1)
assert.equal(settled.journal.length,6)
assert.equal(settled.receipts[0].receipt,receipt.receipt)
assert(settled.history.some(r=>r.correlation===payment.correlation))
const batch=await api('/batches',{})
check('Report',batch)
const rows=await api('/batches/'+batch.id+'/exceptions')
assert(rows.every(r=>r.expected>0))
const file=await api('/batches/'+batch.id+'/export',undefined,undefined,200,{Accept:'text/csv'})
assert(file.split(/\r?\n/).every(l=>!l||/^[a-zA-Z0-9_,\-]+$/.test(l)))
const page=await api('/payments')
const next=await api('/payments?before='+encodeURIComponent(page.at(-1).cursor))
assert(!next.some(r=>page.some(p=>p.id===r.id)))
const schema=JSON.parse(readFileSync('docs/payment-event-v1.schema.json'))
delete schema.$schema
const validate=ajv.compile(schema)
const raw=execFileSync('docker',['exec',process.env.TEST_DB||'dfl_fault-db-1','psql','-XAtq','-U','owner','-d','ledger','-c',"select body from finance.outbox_events where aggregate='"+id+"' order by version"],{encoding:'utf8'})
const events=raw.trim().split('\n').map(JSON.parse)
assert.equal(events.length,5)
for(const [i,e] of events.entries()){
  assert(validate(e),ajv.errorsText(validate.errors))
  assert.equal(e.aggregateVersion,i+1)
  assert.equal(e.eventType,'payment.'+e.payload.state)
}
assert(!validate({...events[0],schemaVersion:2}))
assert(!validate({...events[0],payload:{}}))
writeFileSync('evidence/contracts.json',JSON.stringify({operations:operations.length,checks,events,schemas},null,2))
console.log(operations.length,'operations',checks.length,'HTTP checks',events.length,'validated envelopes')
