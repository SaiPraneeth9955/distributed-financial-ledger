CREATE TABLE tenants(id uuid PRIMARY KEY, name text NOT NULL UNIQUE);
CREATE TABLE users(id uuid PRIMARY KEY, login text NOT NULL UNIQUE, password_hash text NOT NULL);
CREATE TABLE memberships(
 tenant uuid REFERENCES tenants, actor uuid REFERENCES users,
 role text NOT NULL CHECK(role IN ('OPERATOR','CONTROLLER','AUDITOR')),
 PRIMARY KEY(tenant,actor), UNIQUE(actor)
);
CREATE TABLE accounts(
 tenant uuid REFERENCES tenants, id uuid NOT NULL, name text NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
 kind text NOT NULL CHECK(kind IN ('FUNDING','CUSTOMER','RESERVED','CLEARING')),
 currency text NOT NULL CHECK(currency IN ('USD','EUR','INR')),
 status text NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN','FROZEN')),
 balance bigint NOT NULL DEFAULT 0 CHECK(balance>=0),
 version bigint NOT NULL DEFAULT 0,
 PRIMARY KEY(tenant,id), UNIQUE(tenant,id,currency), UNIQUE(tenant,name)
);
CREATE UNIQUE INDEX one_system_account ON accounts(tenant,currency,kind) WHERE kind <> 'CUSTOMER';
CREATE TABLE payment_intents(
 tenant uuid REFERENCES tenants, id uuid NOT NULL, source uuid NOT NULL, destination uuid NOT NULL,
 currency text NOT NULL, amount bigint NOT NULL CHECK(amount BETWEEN 1 AND 1000000000000),
 state text NOT NULL CHECK(state IN ('INITIATED','RESERVED','CAPTURED','PENDING','SETTLED','FAILED','REVERSED')),
 scenario text NOT NULL CHECK(scenario IN ('SUCCESS','DUPLICATE','MISSING','MISMATCH','OUT_OF_ORDER','LOST','TIMEOUT','TEMPORARY','REFUSED')),
 version bigint NOT NULL CHECK(version>0), created timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant,id), CHECK(source<>destination),
 FOREIGN KEY(tenant,source,currency) REFERENCES accounts(tenant,id,currency),
 FOREIGN KEY(tenant,destination,currency) REFERENCES accounts(tenant,id,currency)
);
CREATE TABLE journal_transactions(
 tenant uuid REFERENCES tenants, id bigint GENERATED ALWAYS AS IDENTITY,
 payment uuid, action text NOT NULL CHECK(action IN ('FUND','RESERVE','CAPTURE','SETTLE','REFUND','REVERSE')),
 currency text NOT NULL, correlation uuid NOT NULL, occurred timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant,id), UNIQUE(tenant,id,currency), UNIQUE(tenant,payment,action),
 FOREIGN KEY(tenant,payment) REFERENCES payment_intents,
 CHECK((action='FUND')=(payment IS NULL))
);
CREATE TABLE journal_entries(
 tenant uuid, journal bigint, side char(1) CHECK(side IN ('D','C')), account uuid NOT NULL,
 currency text NOT NULL, amount bigint NOT NULL CHECK(amount>0), balance_after bigint NOT NULL CHECK(balance_after>=0),
 PRIMARY KEY(tenant,journal,side),
 FOREIGN KEY(tenant,journal,currency) REFERENCES journal_transactions(tenant,id,currency),
 FOREIGN KEY(tenant,account,currency) REFERENCES accounts(tenant,id,currency)
);
CREATE INDEX statement_cursor ON journal_entries(tenant,account,journal DESC);
CREATE TABLE idempotency_records(
 tenant uuid REFERENCES tenants, operation text, request_key text, digest text NOT NULL, response jsonb,
 PRIMARY KEY(tenant,operation,request_key)
);
CREATE TABLE audit_records(
 tenant uuid REFERENCES tenants, id bigint GENERATED ALWAYS AS IDENTITY, actor text NOT NULL,
 action text NOT NULL, reason text NOT NULL, subject uuid NOT NULL, correlation uuid NOT NULL,
 occurred timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(tenant,id)
);
CREATE TABLE outbox_events(
 id uuid PRIMARY KEY, tenant uuid NOT NULL, aggregate uuid NOT NULL, version bigint NOT NULL,
 body jsonb NOT NULL, created timestamptz NOT NULL DEFAULT clock_timestamp(), published timestamptz,
 attempts integer NOT NULL DEFAULT 0, due timestamptz NOT NULL DEFAULT now(), dead boolean NOT NULL DEFAULT false,
 UNIQUE(tenant,aggregate,version), FOREIGN KEY(tenant,aggregate) REFERENCES payment_intents
);
CREATE INDEX relay_due ON outbox_events(due,created) WHERE published IS NULL AND NOT dead;
CREATE TABLE settlement_batches(
 tenant uuid REFERENCES tenants, id uuid, cutoff timestamptz NOT NULL DEFAULT clock_timestamp(),
 digest text NOT NULL, status text NOT NULL DEFAULT 'READY' CHECK(status IN ('READY','FAILED','COMPLETED')),
 PRIMARY KEY(tenant,id)
);
CREATE TABLE settlement_items(
 tenant uuid, batch uuid, payment uuid, ordinal integer NOT NULL, expected bigint NOT NULL,
 currency text NOT NULL, observed jsonb NOT NULL,
 PRIMARY KEY(tenant,batch,ordinal), UNIQUE(tenant,batch,payment),
 FOREIGN KEY(tenant,batch) REFERENCES settlement_batches, FOREIGN KEY(tenant,payment) REFERENCES payment_intents
);
CREATE TABLE receipts(
 tenant uuid, payment uuid, receipt uuid, status text NOT NULL CHECK(status IN ('ACCEPTED','REFUSED','PENDING')),
 amount bigint NOT NULL CHECK(amount>0), currency text NOT NULL, received timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant,receipt), FOREIGN KEY(tenant,payment) REFERENCES payment_intents
);
CREATE INDEX receipt_payment ON receipts(tenant,payment,received);
CREATE TABLE reconciliation_exceptions(
 tenant uuid, batch uuid, payment uuid, classification text NOT NULL,
 PRIMARY KEY(tenant,batch,payment,classification),
 FOREIGN KEY(tenant,batch,payment) REFERENCES settlement_items(tenant,batch,payment)
);
CREATE TABLE worker_inbox(
 id uuid PRIMARY KEY, tenant uuid NOT NULL, aggregate uuid NOT NULL, version bigint NOT NULL,
 processed timestamptz NOT NULL DEFAULT now(), UNIQUE(tenant,aggregate,version)
);
CREATE TABLE dead_letters(
 partition_id integer, position_id bigint, body text NOT NULL, failure text NOT NULL,
 created timestamptz NOT NULL DEFAULT now(), replayed timestamptz, PRIMARY KEY(partition_id,position_id)
);
CREATE TABLE simulator_receipts(
 tenant uuid, payment uuid, receipt uuid, attempt integer NOT NULL DEFAULT 1,
 body jsonb NOT NULL, PRIMARY KEY(tenant,payment)
);
CREATE TABLE webhook_nonces(nonce uuid PRIMARY KEY, received timestamptz NOT NULL DEFAULT now());
REVOKE ALL ON SCHEMA finance FROM public;
GRANT USAGE ON SCHEMA finance TO ledger_app, settlement_worker, poster;
GRANT SELECT ON tenants,users,memberships,accounts,payment_intents,journal_transactions,journal_entries,
 audit_records,idempotency_records,outbox_events,receipts,settlement_batches,settlement_items,
 reconciliation_exceptions,dead_letters,worker_inbox TO ledger_app;
GRANT INSERT ON tenants,users,memberships,payment_intents,audit_records,idempotency_records,
 outbox_events,receipts,settlement_batches,settlement_items,reconciliation_exceptions,webhook_nonces TO ledger_app;
GRANT INSERT(tenant,id,name,currency,kind) ON accounts TO ledger_app;
GRANT UPDATE(state,version) ON payment_intents TO ledger_app;
GRANT UPDATE(response) ON idempotency_records TO ledger_app;
GRANT UPDATE(published,attempts,due,dead) ON outbox_events TO ledger_app;
GRANT UPDATE(status) ON settlement_batches TO ledger_app;
GRANT UPDATE(replayed) ON dead_letters TO ledger_app;
GRANT SELECT,INSERT,UPDATE ON batch_job_instance,batch_job_execution,batch_job_execution_params,
 batch_step_execution,batch_step_execution_context,batch_job_execution_context TO ledger_app;
GRANT USAGE ON SEQUENCE batch_job_instance_seq,batch_job_execution_seq,batch_step_execution_seq,
 audit_records_id_seq TO ledger_app;
GRANT SELECT,INSERT ON worker_inbox,dead_letters,simulator_receipts TO settlement_worker;
GRANT UPDATE(attempt) ON simulator_receipts TO settlement_worker;
GRANT SELECT ON accounts,payment_intents TO poster;
GRANT UPDATE(balance,version) ON accounts TO poster;
GRANT INSERT,SELECT ON journal_transactions,journal_entries TO poster;
GRANT USAGE ON SEQUENCE journal_transactions_id_seq TO poster;
CREATE FUNCTION post(t uuid, p uuid, a text, debit uuid, credit uuid, units bigint, cur text, trace uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,finance AS $$
DECLARE j bigint; d accounts%ROWTYPE; c accounts%ROWTYPE; intent payment_intents%ROWTYPE;
BEGIN
 IF units IS NULL OR units NOT BETWEEN 1 AND 1000000000000 OR debit=credit THEN
   RAISE EXCEPTION 'invalid posting' USING ERRCODE='P0002';
 END IF;
 PERFORM id FROM accounts WHERE tenant=t AND id IN(debit,credit) ORDER BY id FOR UPDATE;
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
ALTER FUNCTION post OWNER TO poster;
REVOKE ALL ON FUNCTION post FROM public;
GRANT EXECUTE ON FUNCTION post TO ledger_app;
