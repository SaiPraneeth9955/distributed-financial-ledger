import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
const base = process.env.LEDGER_URL || 'http://localhost:8080'
const password = readFileSync('.env','utf8').match(/^DEMO_PASSWORD=(.+)$/m)[1]
export async function session(username='north.controller') {
  let cookie, csrf
  async function request(path, body, key=randomUUID(), expected=200,extra={}) {
    const headers = {cookie:cookie||'', 'Idempotency-Key':key}
    if (csrf) headers['X-CSRF-TOKEN']=csrf
    if(body!==undefined) headers['Content-Type']=body instanceof URLSearchParams?'application/x-www-form-urlencoded':'application/json'
    Object.assign(headers,extra)
    const result=await fetch(base+path,{headers,method:body===undefined?'GET':'POST',
      body:body instanceof URLSearchParams?body:JSON.stringify(body),signal:AbortSignal.timeout(20000)})
    if(result.headers.has('set-cookie')) cookie=result.headers.get('set-cookie').split(';')[0]
    const data=await result.text()
    assert.equal(result.status,expected,path+' '+data.slice(0,220))
    return data?(result.headers.get("content-type")?.startsWith("text/csv")?data:JSON.parse(data)):null
  }
  csrf=(await request('/csrf')).token
  await request('/login',new URLSearchParams({username,password}),randomUUID(),204)
  csrf=(await request('/csrf')).token
  return (path,...args)=>request('/api/v1'+path,...args)
}
export async function listAccounts(api) {
  const accounts=[]
  for(let page=0;page<10;page++) {
    const next=await api('/accounts?page='+page)
    accounts.push(...next)
    if(next.length<100)break
  }
  return accounts
}
if(process.argv[1]?.endsWith('exercise.mjs')) {
  const api=await session()
  const failures=await api('/recovery')
  for(const event of failures) await api('/recovery/'+event.id,{})
  console.log('Requeued',failures.length,'failed deliveries')
  const accounts=await listAccounts(api)
  const source=accounts.find(a=>a.name==='Operating cash').id
  const destination=accounts.find(a=>a.name==='Supplier payments').id
  const south=await session('south.controller')
  await south('/accounts/'+source,undefined,undefined,404)
  const operator=await session('north.operator')
  await operator('/payments/'+randomUUID()+'/reverse',{reason:'test'},undefined,403)
  await api('/payments',{source,destination,amount:1.1,scenario:'SUCCESS'},undefined,400)
  await api('/payments',{source,destination,amount:9000000000000,scenario:'SUCCESS'},undefined,422)
  console.log('Tenant, role, fraction and range checks passed')
  const results=[]
  for (const scenario of ['SUCCESS','DUPLICATE','MISSING','MISMATCH','OUT_OF_ORDER','LOST','TIMEOUT','TEMPORARY','REFUSED']) {
    const key=randomUUID()
    const input={source,destination,amount:1250,scenario}
    const p=await api('/payments',input,key)
    assert.deepEqual(await api('/payments',input,key),p)
    await api('/payments',{...input,amount:1251},key,409)
    await api('/payments/'+p.id+'/capture',{})
    results.push({scenario,id:p.id})
  }
  for(const row of results) {
    const target=['MISSING','MISMATCH','OUT_OF_ORDER'].includes(row.scenario)?'PENDING':row.scenario==='REFUSED'?'FAILED':'SETTLED'
    for(let i=0;i<50;i++) {
      const data=await api('/payments/'+row.id)
      if(data.payment.state===target) {
        row.state=target
        row.legs=data.journal.length
        assert.equal(row.legs,target==='PENDING'?4:6)
        break
      }
      await new Promise(resolve=>setTimeout(resolve,500))
    }
    assert.equal(row.state,target,row.scenario)
    console.log(JSON.stringify(row))
  }
  const batch=await api('/batches',{})
  assert.equal(batch.status,'COMPLETED')
  const issues=await api('/batches/'+batch.id+'/exceptions')
  for(const name of ['MISSING','MISMATCH','OUT_OF_ORDER']) {
    assert(issues.some(i=>i.payment===results.find(r=>r.scenario===name).id && i.classification===name))
  }
  console.log('Batch',batch,'exceptions',issues.length)
  console.log('Operational state',await api('/health'))
}
