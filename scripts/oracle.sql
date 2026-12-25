SET search_path=finance;
SELECT count(*) AS journals, count(*) FILTER (WHERE legs<>2 OR net<>0) AS invalid
FROM (SELECT j.tenant,j.id,j.currency,count(e.side) legs,sum(CASE e.side WHEN 'D' THEN amount ELSE -amount END) net
FROM journal_transactions j LEFT JOIN journal_entries e ON e.tenant=j.tenant AND e.journal=j.id
GROUP BY j.tenant,j.id,j.currency) q;
SELECT count(*) AS accounts, count(*) FILTER (WHERE balance<>coalesce(CASE WHEN kind='FUNDING' THEN -total ELSE total END,0)) AS drift
FROM accounts a LEFT JOIN (SELECT tenant,account,sum(CASE side WHEN 'D' THEN -amount ELSE amount END) total
FROM journal_entries GROUP BY tenant,account) e ON a.tenant=e.tenant AND a.id=e.account;
SELECT state,count(*) FROM payment_intents GROUP BY state;
SELECT count(*) FILTER (WHERE published IS NULL) AS queued,count(*) FILTER (WHERE published IS NOT NULL AND i.id IS NULL) AS lag
FROM outbox_events o LEFT JOIN worker_inbox i ON o.id=i.id;
