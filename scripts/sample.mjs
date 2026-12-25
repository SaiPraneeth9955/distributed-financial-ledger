import {execFileSync} from 'node:child_process'
import {appendFileSync,existsSync} from 'node:fs'
const sql=`set search_path=finance;
select json_build_object('queued',count(*) filter(where published is null),
'published',count(published),'processed',(select count(*) from worker_inbox),
'lockWaiters',(select count(*) from pg_stat_activity where wait_event_type='Lock'),
'deadlocks',(select deadlocks from pg_stat_database where datname='ledger'),
'pending',(select count(*) from payment_intents where state='PENDING'),
'retries',(select coalesce(sum(attempt-1),0) from simulator_receipts)) from outbox_events`
const run=(...args)=>execFileSync('docker',args,{encoding:'utf8',timeout:15000}).trim()
const end=Date.now()+Number(process.argv[2]||900)*1000
while(Date.now()<end && !existsSync('target/end-sampling')){
  const stamp=Date.now()
  const data=JSON.parse(run('exec','dfl_closure-db-1','psql','-XAtq','-U','owner','-d','ledger','-c',sql))
  const stats=run('stats','--no-stream','--format','{{.Name}} {{.CPUPerc}} {{.MemUsage}}',
    ...['api','db','kafka','worker'].map(s=>'dfl_closure-'+s+'-1'))
  appendFileSync('evidence/telemetry.jsonl',JSON.stringify({stamp,...data,stats})+'\n')
  await new Promise(r=>setTimeout(r,10000))
}
