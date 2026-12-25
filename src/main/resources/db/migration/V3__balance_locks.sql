CREATE OR REPLACE FUNCTION post(t uuid, p uuid, a text, debit uuid, credit uuid, units bigint, cur text, trace uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,finance AS $$
DECLARE j bigint; d accounts%ROWTYPE; c accounts%ROWTYPE; intent payment_intents%ROWTYPE;
BEGIN
 IF units IS NULL OR units NOT BETWEEN 1 AND 1000000000000 OR debit=credit THEN
   RAISE EXCEPTION 'invalid posting' USING ERRCODE='P0002';
 END IF;
 PERFORM id FROM accounts WHERE tenant=t AND id IN(debit,credit) ORDER BY id FOR NO KEY UPDATE;
 SELECT * INTO STRICT d FROM accounts WHERE tenant=t AND id=debit AND currency=cur AND status='OPEN';
 SELECT * INTO STRICT c FROM accounts WHERE tenant=t AND id=credit AND currency=cur AND status='OPEN';
 IF a='FUND' THEN
   IF d.kind<>'FUNDING' OR c.kind<>'CUSTOMER' OR p IS NOT NULL THEN RAISE EXCEPTION 'invalid funding'; END IF;
 ELSE
   SELECT * INTO STRICT intent FROM payment_intents WHERE tenant=t AND id=p AND amount=units AND currency=cur;
   IF NOT (CASE a
     WHEN 'RESERVE' THEN debit=intent.source AND c.kind='RESERVED' AND intent.state='INITIATED'
     WHEN 'CAPTURE' THEN d.kind='RESERVED' AND c.kind='CLEARING' AND intent.state='RESERVED'
     WHEN 'SETTLE' THEN d.kind='CLEARING' AND credit=intent.destination AND intent.state='PENDING'
     WHEN 'REFUND' THEN d.kind='CLEARING' AND credit=intent.source AND intent.state='PENDING'
     WHEN 'REVERSE' THEN debit=intent.destination AND credit=intent.source AND intent.state='SETTLED'
     ELSE false END) THEN RAISE EXCEPTION 'illegal posting' USING ERRCODE='P0002'; END IF;
 END IF;
 IF d.kind<>'FUNDING' AND d.balance<units THEN RAISE EXCEPTION 'insufficient funds' USING ERRCODE='P0001'; END IF;
 UPDATE accounts SET balance=balance+CASE WHEN kind='FUNDING' THEN units ELSE -units END, version=version+1
 WHERE tenant=t AND id=debit RETURNING balance INTO d.balance;
 UPDATE accounts SET balance=balance+units,version=version+1 WHERE tenant=t AND id=credit RETURNING balance INTO c.balance;
 INSERT INTO journal_transactions(tenant,payment,action,currency,correlation) VALUES(t,p,a,cur,trace) RETURNING id INTO j;
 INSERT INTO journal_entries VALUES(t,j,'D',debit,cur,units,d.balance),(t,j,'C',credit,cur,units,c.balance);
 RETURN j;
END $$;
