$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
$db='restore_'+[guid]::NewGuid().ToString('N')
$container='dfl_lab-db-1'
$dump="/tmp/$db.dump"
$timer=[Diagnostics.Stopwatch]::StartNew()
docker exec $container pg_dump -U owner -d ledger -Fc -f $dump
docker exec $container createdb -U owner $db
docker exec $container pg_restore -U owner -d $db --exit-on-error $dump
$timer.Stop()
$query=@'
set search_path=finance;
select 'journal',count(*),sum(case side when 'D' then amount else -amount end) from journal_entries
union all select 'balances',count(*),sum(balance) from accounts
union all select 'receipts',count(*),sum(amount) from receipts
union all select 'exceptions',count(*),0 from reconciliation_exceptions
union all select 'outbox',count(*),count(published) from outbox_events
union all select 'inbox',count(*),sum(version) from worker_inbox;
'@
$live=docker exec $container psql -X -U owner -d ledger -At -c $query
$restored=docker exec $container psql -X -U owner -d $db -At -c $query
if(Compare-Object $live $restored){throw 'Source changed during backup or restored aggregates differ'}
"Restored $db in $($timer.ElapsedMilliseconds) ms"
$restored
