SET search_path=finance;
EXPLAIN (ANALYZE,BUFFERS)
select id,aggregate,body::text as body from outbox_events o
where published is null and not dead and due<=now()
and (select count(*) from outbox_events prev where prev.tenant=o.tenant
    and prev.aggregate=o.aggregate and prev.version<o.version and prev.published is null)=0
order by created,id limit 128 for update skip locked;
