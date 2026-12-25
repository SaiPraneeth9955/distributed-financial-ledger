# Architecture and accounting

The REST application owns the financial record. The worker consumes versioned payment events and submits signed simulated receipts. PostgreSQL commits the ledger, balance projection, payment state, audit record, outbox and idempotent response in a single transaction. The broker and HTTP endpoints have independent failure boundaries.

```mermaid
flowchart LR
    UI[React] --> API[Spring MVC and Security]
    API --> DB[(PostgreSQL finance)]
    DB --> Relay[Relay]
    Relay --> Kafka[Kafka payments.v1]
    Kafka --> Worker[Settlement worker]
    Worker --> Sim[Simulated partner]
    Sim --> API
    Worker --> Inbox[(Inbox and receipts)]
    API --> Batch[Spring Batch]
    Batch --> DB
```

## Financial model

All amounts are signed 64-bit integer minor units, with a positive per-command limit of 1,000,000,000,000. PostgreSQL rejects overflow. USD, EUR and INR use two decimal places. Customer, reserved and clearing accounts are credit-normal liabilities. Funding is a debit-normal simulated asset. Customer accounts hold available funds. Reserved and clearing accounts are pooled by tenant and currency.

| Action | Debit | Credit | Result |
|---|---|---|---|
| FUND | Funding | Customer | Opening balance |
| RESERVE | Source | Reserved | Reserved |
| CAPTURE | Reserved | Clearing | Pending |
| SETTLE | Clearing | Destination | Settled |
| REFUND | Clearing | Source | Failed |
| REVERSE | Destination | Source | Reversed |

Initiated and reserved share a commit. Captured and pending share a second commit. A failed reservation rolls back the intent and all side effects. A reversal requires the destination to have sufficient funds. Repeated receipt delivery returns the prior result. A distinct late receipt is retained for investigation. Missing, mismatched or nonterminal receipts keep the payment pending.

## Schema and ownership

The Flyway migrations under src/main/resources/db/migration are the schema source. The finance schema contains these groups.

- tenants, users and memberships bind each demo login to one tenant and a role. accounts owns the currency, status, balance and version. A partial unique index guarantees one system account of each kind per currency.
- payment_intents binds both customer accounts to the same tenant and currency. journal_transactions references its payment. journal_entries uses a composite currency foreign key and a single debit and credit per transaction. Only the security-definer function post inserts these records. The poster role has no login.
- idempotency_records stores the SHA-256 digest of the actor and typed input with the original JSON result. The primary key is tenant, operation and request key. A concurrent insert waits for the other transaction to commit or roll back.
- outbox_events stores one envelope per aggregate version. worker_inbox deduplicates event identity and aggregate version. dead_letters records failed broker offsets. simulator_receipts persists one simulated response per payment. receipts holds accepted delivery identities, and webhook_nonces prevents reusing a signed delivery.
- settlement_batches and settlement_items freeze captures and observations. reconciliation_exceptions has a unique classification per payment per snapshot. audit_records records the actor, reason, subject and request correlation. Spring Batch owns the batch_job and batch_step metadata tables and sequences.

## Isolation

READ COMMITTED uses payment locks for transitions and UUID-sorted account locks for posting. The first concurrency attempt used FOR UPDATE and encountered failures under concurrent foreign-key checks. FOR NO KEY UPDATE serializes writes without conflicting with the key-share locks from those checks. The restriction on journal writes is essential because a single row constraint cannot validate an aggregate sum. The function writes the balanced pair atomically. The independent SQL oracle reconstructs projected balances and checks both legs.

The API uses a ten-connection Hikari pool and a four-second lock timeout. The worker has a separate four-connection pool and three listeners. Hibernate reads account pages using a single entity query. JDBC executes the financial and batch SQL so lock order and statements are explicit. No distributed transaction coordinator is used.

## Delivery and replay

The relay selects up to 128 eligible aggregate heads with SKIP LOCKED. It waits for Kafka acknowledgement before marking them published. The aggregate ID is the partition key. A timeout can cause repeated sends. The worker verifies the envelope, checks the last processed version and rejects gaps. A committed inbox row precedes offset acknowledgement. The worker commits offsets in poll batches of up to 64 records and uses a single conditional insert for nonsettlement events. If the worker crashes after receipt delivery, the persisted simulated response and authoritative receipt key protect the posting. The worker uses bounded exponential retries. The relay uses exponential delays plus jitter.

A controller can replay a failed, recognized outbox event. This republishes the original body. Invalid records with no matching outbox entry remain quarantined. Single-broker KRaft is a local test configuration with no replica redundancy. The event contract is in [payment-event-v1.schema.json](payment-event-v1.schema.json).

## Reconciliation

A single capture query freezes the latest 1,000 captures and the corresponding receipt observations. The batch stores a digest and cutoff. Job parameters contain tenant, batch, cutoff and digest. The reader queries a page of 50 rows and checkpoints its ordinal every five items. The writer uses unique exception identities. A failure in a later chunk leaves earlier chunks committed. Restart uses the original identity and checkpoint. The simulation distinguishes duplicate delivery of one receipt from distinct receipts for one payment.
