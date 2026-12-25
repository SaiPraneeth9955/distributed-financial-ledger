import {execFileSync} from 'node:child_process'
import {writeFileSync,existsSync,readFileSync,appendFileSync,unlinkSync} from 'node:fs'
import {session,listAccounts} from './exercise.mjs'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'

assert.equal(process.env.LEDGER_URL,'http://localhost:8280')
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',timeout:25000}).trim()
const db=sql=>docker('exec','dfl_fault-db-1','psql','-XAtq','-U','owner','-d','ledger','-v','ON_ERROR_STOP=1','-c','set search_path=finance; '+sql)
const probe=(service,name)=>'target/fault-'+service+'/'+name
const arm=(service,name)=>{
  const previous=probe(service,name+'.hit')
  if(existsSync(previous))unlinkSync(previous)
  writeFileSync(probe(service,name),'',{flag:'wx'})
}
const save=data=>appendFileSync('evidence/boundaries.jsonl',JSON.stringify(data)+'\n')
const pause=ms=>new Promise(r=>setTimeout(r,ms))
async function until(check,ms=60000){
  const end=Date.now()+ms
  while(Date.now()<end){
    const result=await check()
    if(result)return result
    await pause(400)
  }
  throw Error('Timed out waiting for '+check)
}
const reconnect=()=>until(async()=>{
  try {return await session()} catch {return false}
})
let api=await reconnect()
const accounts=await listAccounts(api)
const source=accounts.find(a=>a.name==='Operating cash').id
const destination=accounts.find(a=>a.name==='Supplier payments').id
const balance=async id=>Number((await api('/accounts/'+id)).balance)
const oracle=()=>db(readFileSync('scripts/oracle.sql','utf8'))
const inspect=id=>JSON.parse(db(`select json_build_object('state',state,
  'journal',(select json_agg(action order by id) from journal_transactions where payment=p.id),
  'outbox',(select count(*) from outbox_events where aggregate=p.id),
  'published',(select count(published) from outbox_events where aggregate=p.id),
  'inbox',(select count(*) from worker_inbox where aggregate=p.id),
  'simulated',(select receipt from simulator_receipts where payment=p.id),
  'attempts',(select attempt from simulator_receipts where payment=p.id),
  'receipt',(select receipt from receipts where payment=p.id),
  'receipts',(select count(*) from receipts where payment=p.id),
  'source',(select balance from accounts where id=p.source),
  'destination',(select balance from accounts where id=p.destination))
  from payment_intents p where id='${id}'`)||'null')
const idle=()=>until(async()=>{const h=await api('/health');return !h.queued&&!h.lag})
const boundaries=['before-commit','after-commit','published','inbox','partner-persisted','receipt-submitted','replay']
const trials=process.env.TRIALS?process.env.TRIALS.split(',').map(Number):[1,2]
const offset=partition=>docker('exec','dfl_fault-kafka-1','/opt/kafka/bin/kafka-consumer-groups.sh','--bootstrap-server','localhost:9092','--group','settlement-v1','--describe').split('\n').map(l=>l.trim().split(/\s+/)).find(r=>r[1]==='payments.v1'&&r[2]===partition)?.[3]
for(const trial of trials){
  for(const boundary of boundaries){
    if(process.env.BOUNDARY && process.env.BOUNDARY!==boundary)continue
    if(process.env.RESUME==='true' && readFileSync('evidence/boundaries.jsonl','utf8').trim().split('\n')
      .some(line=>{const row=JSON.parse(line);return row.trial===trial&&row.boundary===boundary&&row.final}))continue
    const prior=process.env.RESUME==='true' && readFileSync('evidence/boundaries.jsonl','utf8').trim().split('\n')
      .map(JSON.parse).find(row=>row.trial===trial&&row.boundary===boundary&&row.interrupted?.receipt)
    if(prior){
      await idle()
      const id=db("select payment from receipts where receipt='"+prior.interrupted.receipt+"'")
      const final=inspect(id)
      assert.deepEqual(final.journal,['RESERVE','CAPTURE','SETTLE'])
      assert.equal(final.inbox,5)
      assert.equal(final.published,5)
      assert.equal(final.receipt,prior.interrupted.simulated)
      assert.equal(final.receipts,1)
      assert.equal(final.source,prior.initial[0]-100-trial)
      assert.equal(final.destination,prior.initial[1]+100+trial)
      const check=oracle()
      assert.match(check,/^\d+\|0\s+\d+\|0/m)
      save({trial,boundary,id,final,oracle:check,recoveredBy:'controller replay of versions 4 and 5'})
      continue
    }
    await idle()
    const initial=[await balance(source),await balance(destination)]
    const key=randomUUID()
    const input={source,destination,amount:100+trial,scenario:'SUCCESS'}
    const service=['partner-persisted','inbox'].includes(boundary)?'worker':'api'
    const container='dfl_fault-'+service+'-1'
    let id,delivery
    if(['partner-persisted','receipt-submitted','replay'].includes(boundary)){
      id=(await api('/payments',input,key)).id
      await idle()
    }
    if(boundary==='replay'){
      arm('worker','refuse-delivery')
      await api('/payments/'+id+'/capture',{})
      delivery=await until(async()=>(await api('/recovery')).find(x=>x.aggregate===id))
      unlinkSync(probe('worker','refuse-delivery'))
    }
    arm(service,boundary)
    let lost=false
    try {
      if(boundary==='replay')await api('/recovery/'+delivery.id,{})
      else if(id)await api('/payments/'+id+'/capture',{})
      else id=(await api('/payments',input,key)).id
    } catch(e){if(e instanceof TypeError)lost=true;else throw e}
    await until(()=>existsSync(probe(service,boundary+'.hit')))
    const exit=Number(docker('wait',container))
    assert.equal(exit,86)
    const hit=docker('logs','--tail','80',container).split('\n').find(l=>l.startsWith('FAULT '+boundary+' '))
    assert(hit)
    const identity=hit.split(' ').at(-1)
    if(!id)id=identity
    const interrupted=inspect(id)
    const committed=Number(db("select count(*) from idempotency_records where request_key='"+key+"'"))
    assert.equal(committed,boundary==='before-commit'?0:1)
    if(boundary==='before-commit')assert.equal(interrupted,null)
    if(boundary==='after-commit')assert.equal(interrupted.state,'RESERVED')
    if(boundary==='published')assert(interrupted.published<interrupted.outbox)
    if(boundary==='partner-persisted'){assert(interrupted.simulated);assert.equal(interrupted.receipts,0)}
    if(boundary==='receipt-submitted'){assert.equal(interrupted.receipts,1);assert.equal(interrupted.state,'SETTLED')}
    if(boundary==='replay')assert.equal(db("select count(*) from dead_letters where replayed is null and body::jsonb->>'aggregateId'='"+id+"'"),'1')
    let beforeOffset
    if(boundary==='inbox'){
      const [partition,position]=identity.split(':')
      beforeOffset=offset(partition)
      assert(Number(beforeOffset)<=Number(position))
      assert(interrupted.inbox>=1)
    }
    save({trial,boundary,initial,exit,hit,committed,lost,interrupted,beforeOffset})
    docker('start',container)
    if(service==='api')api=await reconnect()
    if(boundary==='replay')await api('/recovery/'+delivery.id,{})
    const recovered=await api('/payments',input,key)
    assert.deepEqual(await api('/payments',input,key),recovered)
    if(boundary==='before-commit')assert.notEqual(recovered.id,id)
    else assert.equal(recovered.id,id)
    id=recovered.id
    if(inspect(id).state==='RESERVED')await api('/payments/'+id+'/capture',{})
    await until(()=>inspect(id).state==='SETTLED')
    if(boundary==='receipt-submitted'){
      const queued=await api('/recovery')
      for(const item of queued.filter(event=>event.aggregate===id)){
        await api('/recovery/'+item.id,{})
        save({trial,boundary,replay:item.version,aggregate:id})
      }
    }
    await until(async()=>{
      const h=await api('/health')
      if(!h.queued&&!h.lag)return true
      if(boundary==='receipt-submitted'){
        const queued=await api('/recovery')
        for(const item of queued.filter(event=>event.aggregate===id)){
          await api('/recovery/'+item.id,{})
          save({trial,boundary,replay:item.version,aggregate:id})
        }
      }
      return false
    },120000)
    const final=inspect(id)
    assert.deepEqual(final.journal,['RESERVE','CAPTURE','SETTLE'])
    assert.equal(final.source,initial[0]-input.amount)
    assert.equal(final.destination,initial[1]+input.amount)
    assert.equal(final.receipts,1)
    assert.equal(final.receipt,final.simulated)
    if(interrupted?.simulated)assert.equal(final.receipt,interrupted.simulated)
    assert.equal(final.outbox,5)
    assert.equal(final.published,5)
    assert.equal(final.inbox,5)
    const check=oracle()
    assert.match(check,/^\d+\|0\s+\d+\|0/m)
    save({trial,boundary,id,final,oracle:check})
    console.log(trial,boundary,'verified')
  }
}
