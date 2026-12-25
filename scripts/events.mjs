import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const exec=(args,input)=>execFileSync('docker',args,{encoding:'utf8',input,timeout:30000}).trim()
const query=sql=>exec(['exec','dfl_fault-db-1','psql','-XAtq','-U','owner','-d','ledger','-c','set search_path=finance; '+sql])
const event=JSON.parse(query("select body from outbox_events where version=1 and aggregate in(select id from payment_intents where state='SETTLED') limit 1"))
const id=event.aggregateId
const before=query("select count(*) from journal_transactions where payment='"+id+"'")
const initial=Number(query('select count(*) from dead_letters'))
const bad=[
  JSON.stringify({...event,eventId:randomUUID()}),
  JSON.stringify({...event,schemaVersion:2}),
  JSON.stringify({...event,payload:{}}),
  JSON.stringify({...event,eventId:randomUUID(),aggregateId:randomUUID(),aggregateVersion:4,eventType:'payment.PENDING',payload:{...event.payload,state:'PENDING'}}),
  '{bad-json'
]
const records=[...Array(100).fill(JSON.stringify(event)),...bad]
const lines=records.map((body,i)=>(i===103?JSON.parse(body).aggregateId:id)+'|'+body).join('\n')+'\n'
exec(['exec','-i','dfl_fault-kafka-1','/opt/kafka/bin/kafka-console-producer.sh','--bootstrap-server','localhost:9092','--topic','payments.v1','--property','parse.key=true','--property','key.separator=|'],lines)
const end=Date.now()+90000
while(Date.now()<end&&Number(query('select count(*) from dead_letters'))<initial+bad.length)await new Promise(r=>setTimeout(r,1000))
const rejected=query('select body from dead_letters order by created desc limit 5').split('\n')
assert.deepEqual(rejected.sort(),bad.sort())
assert.equal(query("select count(*) from journal_transactions where payment='"+id+"'"),before)
assert.equal(query("select count(*) from worker_inbox where aggregate='"+id+"'"),'5')
const offsets=exec(['exec','dfl_fault-kafka-1','/opt/kafka/bin/kafka-consumer-groups.sh','--bootstrap-server','localhost:9092','--describe','--group','settlement-v1'])
writeFileSync('evidence/event-replay.json',JSON.stringify({event,copies:100,rejected,offsets,journals:before},null,2))
console.log('100 duplicates, five quarantined, unchanged payment journal')
