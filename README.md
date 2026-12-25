# Distributed Financial Ledger and Settlement System

A Java 21 and PostgreSQL ledger for testing whether a payment retains one financial effect when requests repeat, acknowledgements disappear and an asynchronous worker stops. All accounts and settlement receipts are synthetic.

[Engineering brief](docs/briefing.pdf) · [86.7-second walkthrough](docs/demo.mp4) · [Interface and accessibility](docs/ui-design-review.md) · [Evidence](evidence/manifest.json)

[![Verification](https://github.com/SaiPraneeth9955/distributed-financial-ledger/actions/workflows/verify.yml/badge.svg)](https://github.com/SaiPraneeth9955/distributed-financial-ledger/actions/workflows/verify.yml)

[Overview](#what-the-system-demonstrates) · [Operations](#financial-operations-workspace) · [Startup](#run-locally) · [Architecture](#architecture-and-accounting) · [API](#api-guide) · [Benchmarks](#benchmark-protocol) · [Recovery](#local-recovery-runbook) · [Security](#security-and-threat-model) · [Reproduction](#operating-the-local-fixture)

![Account statement](docs/screens/statement-1440.png)

## What the system demonstrates

A payment is a sequence of financial decisions. The operator first needs to know whether the source can afford the transfer. After capture, the controller needs to know where the funds sit while the external response is outstanding. An auditor needs to reconstruct both decisions after a retry or service interruption. Each of these questions has a different answer in the database.

The application provides a statement, a payment register, a journal, reconciliation snapshots, audit history and operational recovery. The local partner is a deterministic simulation. The browser triggers real HTTP commands and displays committed PostgreSQL records. The video shows the application under test and includes recorded output from the concurrency and interruption studies.

| Question | Evidence |
|---|---|
| Can simultaneous debits overspend an account? | Ten of 64 one-cent debits succeeded against ten cents at each tested concurrency. |
| Can a client retry when it loses the response? | One hundred identical calls returned one reservation. A different payload with the same key conflicted. |
| What happens when the broker or worker stops? | A committed payment retains its outbox events. The crash harness exercised seven interruption points twice. |
| What if the partner reports a different amount? | The capture stays in clearing. A snapshot records the mismatch and links it to the payment. |
| Can the system keep up with its events? | The optimized reservation study ended with nine unpublished events and drained to zero. The original run ended with 135,396. |

### Reading the results

The workload figures describe one development machine. The original benchmark measured synchronous reservation latency. The follow-up measured the same operation after changes to the relay and consumer. A third study exercised the full payment lifecycle. Each uses separate evidence and explicitly identifies its denominator. See [the benchmark protocol](docs/benchmark.md) for the raw distributions and [the verification ledger](docs/checkpoint.md) for the remaining gaps.

### A worked payment

Suppose Operating cash holds 25,000.00 USD and Supplier payments holds 3,700.00 USD. Reserve 123.45 USD. The customer liability decreases to 24,876.55 USD and the reserve liability increases by the same amount. Capture removes the hold and increases clearing. Neither the destination nor the sender receives another balance change during capture.

When the signed acceptance arrives, the clearing liability falls by 123.45 USD and the destination increases to 3,823.45 USD. A controller can reverse the settled transfer if the destination can cover the amount. The journal then contains four pairs, including the compensation. The source and destination balances return to the starting values. The original settlement remains visible.

A refusal produces a different final pair. Clearing is debited and the source receives the credit. A missing receipt produces no final pair. A mismatch leaves a pending payment with a recorded observation. These cases explain why a status alone cannot tell an operator which account holds the funds.

### Trace a request

Open an account statement and select a numbered posting. The detail route groups the events of a payment in chronological order. The journal underneath uses the same transaction identifier for the debit and credit. The audit view can then locate the request correlation and its actor. The operator can inspect the receipt separately from the authoritative entries.

A request identifier identifies one HTTP attempt. A payment identifier groups the lifecycle. An event identifier identifies one outbox record. A receipt identifier survives a retry of the external effect. The idempotency key belongs to the client's command. Keeping these identities separate makes it possible to correlate retries without charging the account again.

### Design decisions

The static client is served by the API on loopback. A session and CSRF token protect same-origin browser commands. The worker reaches the internal receipt route through the private Compose network. The broker receives one partition key per payment. PostgreSQL is the only component that can establish the financial effect.

The system uses bounded synchronous calls for posting and asynchronous delivery for settlement. A database transaction can be retried after rollback. An acknowledged Kafka send can also be repeated when an acknowledgement is lost. The consumer treats those two failure modes differently. The outbox is a durable obligation to publish. The inbox records completed processing. The receipt key protects the boundary between the two services.

[System architecture](docs/architecture.md) · [API guide](docs/api.md) · [Recovery runbook](docs/recovery.md) · [Security review](docs/security.md)

## Run locally

Use Docker Desktop with Linux containers, PowerShell 7, Node 24 and npm. Run these commands from the repository root. The initialization script creates a local ignored .env file with random credentials. Run it once for a new installation.

```powershell
./init.ps1
npm ci --prefix web
npm --prefix web run build
docker compose -p dfl_lab up -d --wait db kafka
docker run --rm --memory 1500m --cpus 3 --network dfl_lab_default --env-file .env -v "${PWD}:/work" -v dfl_lab_maven:/root/.m2 -w /work maven:3.9.11-eclipse-temurin-21 mvn -B -ntp verify
docker compose -p dfl_lab up -d api worker
```

Wait for the API startup message with `docker compose -p dfl_lab logs -f api`. Open [the local application](http://localhost:8080/) and sign in as `north.controller` using the generated DEMO_PASSWORD in .env. The other accounts are north.operator, north.auditor and their south equivalents. The demo uses one initial password for all six users.

Choose **New payment**, select Supplier payments as destination, enter 12.50 and reserve. Capture the reservation to queue a settlement. Open the journal reference to inspect both legs. To see a discrepancy, select the Mismatch simulation and reconcile the captured payments from the workspace selector.

![Payment investigation](docs/screens/settlement.png)



## Architecture and accounting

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

### Financial model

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

### Schema and ownership

The Flyway migrations under src/main/resources/db/migration are the schema source. The finance schema contains these groups.

- tenants, users and memberships bind each demo login to one tenant and a role. accounts owns the currency, status, balance and version. A partial unique index guarantees one system account of each kind per currency.
- payment_intents binds both customer accounts to the same tenant and currency. journal_transactions references its payment. journal_entries uses a composite currency foreign key and a single debit and credit per transaction. Only the security-definer function post inserts these records. The poster role has no login.
- idempotency_records stores the SHA-256 digest of the actor and typed input with the original JSON result. The primary key is tenant, operation and request key. A concurrent insert waits for the other transaction to commit or roll back.
- outbox_events stores one envelope per aggregate version. worker_inbox deduplicates event identity and aggregate version. dead_letters records failed broker offsets. simulator_receipts persists one simulated response per payment. receipts holds accepted delivery identities, and webhook_nonces prevents reusing a signed delivery.
- settlement_batches and settlement_items freeze captures and observations. reconciliation_exceptions has a unique classification per payment per snapshot. audit_records records the actor, reason, subject and request correlation. Spring Batch owns the batch_job and batch_step metadata tables and sequences.

### Isolation

READ COMMITTED uses payment locks for transitions and UUID-sorted account locks for posting. The first concurrency attempt used FOR UPDATE and encountered failures under concurrent foreign-key checks. FOR NO KEY UPDATE serializes writes without conflicting with the key-share locks from those checks. The restriction on journal writes is essential because a single row constraint cannot validate an aggregate sum. The function writes the balanced pair atomically. The independent SQL oracle reconstructs projected balances and checks both legs.

The API uses a ten-connection Hikari pool and a four-second lock timeout. The worker has a separate four-connection pool and three listeners. Hibernate reads account pages using a single entity query. JDBC executes the financial and batch SQL so lock order and statements are explicit. No distributed transaction coordinator is used.

### Delivery and replay

The relay selects up to 128 eligible aggregate heads with SKIP LOCKED. It waits for Kafka acknowledgement before marking them published. The aggregate ID is the partition key. A timeout can cause repeated sends. The worker verifies the envelope, checks the last processed version and rejects gaps. A committed inbox row precedes offset acknowledgement. The worker commits offsets in poll batches of up to 64 records and uses a single conditional insert for nonsettlement events. If the worker crashes after receipt delivery, the persisted simulated response and authoritative receipt key protect the posting. The worker uses bounded exponential retries. The relay uses exponential delays plus jitter.

A controller can replay a failed, recognized outbox event. This republishes the original body. Invalid records with no matching outbox entry remain quarantined. Single-broker KRaft is a local test configuration with no replica redundancy. The event contract is in [payment-event-v1.schema.json](docs/payment-event-v1.schema.json).

### Reconciliation

A single capture query freezes the latest 1,000 captures and the corresponding receipt observations. The batch stores a digest and cutoff. Job parameters contain tenant, batch, cutoff and digest. The reader queries a page of 50 rows and checkpoints its ordinal every five items. The writer uses unique exception identities. A failure in a later chunk leaves earlier chunks committed. Restart uses the original identity and checkpoint. The simulation distinguishes duplicate delivery of one receipt from distinct receipts for one payment.

## Payment lifecycle

```mermaid
stateDiagram-v2
    [*] --> INITIATED
    INITIATED --> RESERVED
    RESERVED --> CAPTURED
    CAPTURED --> PENDING
    PENDING --> SETTLED: accepted receipt
    PENDING --> FAILED: refused and refunded
    PENDING --> PENDING: missing or mismatched evidence
    SETTLED --> REVERSED: compensating posting
```

![Reconciliation evidence](docs/screens/exceptions.png)

## API guide

The local server listens on http://localhost:8080. Sign in using the form at the root. Authenticated users can fetch the generated OpenAPI document at /v3/api-docs. The REST base is /api/v1. A session cookie authenticates browser requests. Fetch GET /csrf and send its token in X-CSRF-TOKEN for each mutation, including form login and logout. Refresh the token after signing in.

| Method | Route | Operation |
|---|---|---|
| GET | /session | Login, tenant and role capabilities |
| GET | /accounts?page=0 | Up to 100 accounts ordered by name |
| GET | /accounts/{id} | Account detail |
| POST | /accounts | Open with simulated funding |
| GET | /accounts/{id}/statement | Up to 40 entries, before a journal ID |
| POST | /payments | Initiate and reserve |
| POST | /payments/{id}/capture | Move reserved funds into clearing |
| POST | /payments/{id}/reverse | Compensate a settled transfer |
| GET | /payments | Search, state and before cursor |
| GET | /payments/{id} | Payment, journal, history and receipts |
| GET | /journal | Up to 40 paired transactions |
| GET | /audit | Tenant audit history |
| POST | /batches | Snapshot and compare recent captures |
| GET | /batches | Recent runs |
| POST | /batches/{id}/restart | Restart a failed snapshot |
| GET | /batches/{id}/exceptions | Frozen exceptions |
| GET | /batches/{id}/export | CSV with typed fields |
| GET | /health | Tenant delivery counters |
| GET, POST | /recovery, /recovery/{eventId} | List or replay failed deliveries |

Use a fresh Idempotency-Key per financial operation, and reuse it with identical input when retrying. Account balances are decimal strings in minor units. Transfer amounts are integers. The example below uses real IDs returned by the local service.

```js
import {session,listAccounts} from './scripts/exercise.mjs'
const api = await session()
const accounts = await listAccounts(api)
const source = accounts.find(a => a.name === 'Operating cash').id
const destination = accounts.find(a => a.name === 'Supplier payments').id
const reserved = await api('/payments',{source,destination,amount:1250,scenario:'SUCCESS'})
await api('/payments/'+reserved.id+'/capture',{})
console.log(await api('/payments/'+reserved.id))
```

The internal POST /internal/receipt endpoint requires X-Worker, X-Time, X-Nonce and X-Signature. The signature covers the exact UTF-8 body prefixed with timestamp and nonce. It is not part of the browser workflow.

HTTP errors include 400 for malformed inputs, 401 for authentication failures, 403 for insufficient permission or CSRF, 404 for an inaccessible account or payment, 409 for conflicts, 422 for invalid financial values and 503 for database availability failures. The X-Request-ID response header correlates the request to its log entry.
### Contract checks

The live OpenAPI document exposed 19 paths and 22 method operations. The harness checked all paths, successful response declarations, security metadata and CSRF headers for browser commands. It validated typed results, account views and batch reports with Ajv, checked five real outbox documents against the event schema and rejected invalid versions and payloads. The schema uses the common JSON Schema keywords supported by the installed validator. The harness checks the state and version relationship separately.

The HTTP suite exercised malformed and missing fields, negative, zero, fractional and overflowing amounts, unsupported currencies, identical accounts, conflicting request keys, unauthorized roles, cross-tenant identifiers, invalid cursors, CSRF, origin checks and signed receipt replay. It compared the payment and source balance before and after the rejection sequence. The valid receipt produced one settlement and six legs. The repeated nonce returned 409. The export was checked for a restricted character set. The generated OpenAPI read models that use maps still have broad schemas. The test validates selected response shapes and does not exercise every error on every route.

[Contract results](evidence/contracts.json) · [Event schema](docs/payment-event-v1.schema.json) · [Test harness](web/contracts.mjs)

## Benchmark protocol

Run from the root against the isolated Compose project after the smoke tests. Use a fresh synthetic account for each run. The transfer is a one-cent USD reservation with a unique key, a fixed destination and no capture. The concurrent workload contends on one source account and the shared reserve account. Before each level, submit 64 debits against ten cents and require exactly ten successes.

Use one, eight and 32 concurrent clients with 30 seconds warmup and three 60-second repetitions each. The Node client records request time through body parsing, including a CSRF token fetch. These are end-to-end single-host measurements. Each completion includes failed requests in the denominator. Sort observed times and select ceil(p × n). Record queue depth and worker lag at the end of each run. The API pool is ten connections and 32 Tomcat threads. The baseline worker had two consumers and four connections.

The accounting oracle independently checks all journals and reconstructs balances from signed legs. The temporary statement query uses 100,000 rows, four tenants, 100 account identifiers and a descending cursor. Compare the same query before and after adding the compound index. Both plans come from one warm local session.

Set BENCHMARK_FILE to a new path and run node scripts/benchmark.mjs and then pipe scripts/oracle.sql to the database with psql. This load changes synthetic balances and creates permanent journal entries. Use an isolated database. The protocol does not measure external banking infrastructure.
### Observed baseline

The baseline ran before the indexed relay and consumer changes. The working tree had no commit yet. The raw samples include individual durations and aggregate health snapshots. See [benchmark.json](evidence/benchmark.json), [resource snapshots](evidence/load-resources.txt) and the [environment](docs/checkpoint.md).

| Clients | Measured requests | Requests/s per repetition | p95 ms per repetition | p99 ms per repetition |
|---:|---:|---|---|---|
| 1 | 13,840 | 82.1, 70.1, 78.4 | 15.02, 16.64, 16.10 | 18.45, 80.88, 19.12 |
| 8 | 23,890 | 92.5, 151.2, 154.1 | 252.72, 150.49, 149.16 | 403.11, 239.13, 225.80 |
| 32 | 21,257 | 84.9, 123.5, 144.0 | 1097.78, 482.77, 389.98 | 1996.81, 1215.65, 511.16 |

There were zero request errors in 58,987 measured reservations. Each overdraft test admitted ten requests and rejected 54. The original relay accumulated 135,396 unpublished events. Its plan scanned and sorted the queue for each event. The indexed relay selected up to 128 eligible heads per transaction. The queue cleared, but a browser settlement exceeded its 20-second timeout while the worker caught up. The worker now uses three partitions and batch offset commits.

The statement fixture took 4.049 ms before indexing and 0.069 ms after indexing in one run. [Query plans](evidence/plans.txt) and [relay plan](evidence/relay-plan.txt) show actual buffer use. The baseline measured one isolation strategy and the upgrade was tested by draining an existing queue. These measurements cannot quantify a sustained throughput improvement.

The four-container stack used about 1.06 GiB at the sampled idle point and 1.09 GiB during one load sample. The database reached 100.58% of one CPU in the load sample. These are point measurements. They exclude the host, browser, Docker VM and build tooling. [Idle](evidence/stack.txt) · [Load](evidence/load-resources.txt)
### Isolation comparison and deterministic fixture

The opt-in Java study used 64 requests per cell, ten cents of available balance, a fixed executor and up to five retries for SQLSTATE 40001. The service ran on the same database and used the same posting function. The study used a fresh tenant and random seed 4096 for 10,000 reservations across 100 customer accounts. It checked the resulting balances against a separate in-memory model and verified all journal pairs. The fixture completed in 78.546 seconds without balance drift.

| Isolation | Clients | Accepted | Rejected | Exhausted | Serialization failures | Retries | p95 ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| Read committed | 1 | 10 | 54 | 0 | 0 | 0 | 15 |
| Serializable | 1 | 10 | 54 | 0 | 0 | 0 | 10 |
| Read committed | 8 | 10 | 54 | 0 | 0 | 0 | 99 |
| Serializable | 8 | 10 | 48 | 6 | 61 | 55 | 120 |
| Read committed | 32 | 10 | 54 | 0 | 0 | 0 | 112 |
| Serializable | 32 | 10 | 54 | 0 | 92 | 92 | 219 |

The serializable experiment exhausted its retry budget on six requests at eight clients. Neither approach overspent. These are single small samples with a shared connection pool. The comparison supports the choice of ordered row locks for this workload. [Raw study](evidence/isolation.txt)

To reproduce, add `-e ISOLATION_STUDY=true` to the Maven container command in the README and replace `verify` with `test -Dtest=IsolationStudyTest`. This creates a new synthetic tenant.
### Optimized reservation study

The second run used published revision 746a281 on a fresh Compose project with the same one-cent requests, CSRF round trip, three repetitions, warmups and client counts. The host and container limits matched the baseline. The fresh database, expanded indexes, three worker listeners and 64-record offset batches differ from the baseline. Browser and build checks overlapped parts of the study. The last repetition also overlapped the startup of a separate test broker. This is a comparison of two local stacks, with shared-host variation.

| Clients | Original requests/s | Optimized requests/s | Optimized p50 ms | Optimized p95 ms | Optimized p99 ms | Final unpublished |
|---:|---|---|---|---|---|---:|
| 1 | 82.1, 70.1, 78.4 | 80.8, 77.6, 80.0 | 11.78, 12.48, 11.93 | 16.32, 16.77, 16.90 | 19.71, 19.80, 20.93 | 67 |
| 8 | 92.5, 151.2, 154.1 | 130.5, 130.8, 136.9 | 35.03, 34.76, 33.07 | 207.66, 215.37, 196.34 | 508.30, 491.29, 497.30 | 42 |
| 32 | 84.9, 123.5, 144.0 | 101.1, 103.5, 89.7 | 252.50, 246.42, 281.66 | 587.09, 540.61, 695.93 | 2006.66, 1971.80, 2215.80 | 9 |

The nine measured intervals contain 55,972 requests with no HTTP errors or business rejections. The separate overdraft probes rejected 54 of 64 at each level. The 32-client warmup produced three HTTP 503 responses and a transaction creation failure. The pool reported all ten connections busy and 22 waiters. Warmup is excluded from measured rates. [Warmup excerpt](evidence/warmup.txt)

The main improvement is backlog control. The original queue ended at 135,396. The optimized queue reached 113 at the largest sampled point and ended at nine. Published events without inbox matches reached 101. The two counts drained to zero after the test. The optimized 32-client throughput was lower than the baseline's last two repetitions. Eight clients gave the strongest sustained reservation rate of the tested levels. Additional concurrency mostly increased waiting on the hot source, reserve account and connection pool.

The [raw timings](evidence/optimized.json) include all nine request distributions. The [resource series](evidence/telemetry.jsonl) contains timestamped published and processed totals, lock waits and per-container resource samples. Divide consecutive count differences by elapsed seconds for relay and worker rates. The sampler started after the first requests and later resumed for the settlement study. The long interval between studies is idle time. The largest sampled lock-wait count was nine, with no reported deadlocks. The application inbox gap is a durable processing measure. Kafka offset lag is separately observable through the consumer group.

The [reservation oracle](evidence/optimized-oracle.txt) recorded 64,822 journals and 30 accounts including warmup, seed funding and contention probes. There were no unbalanced transactions or projection discrepancies.

### End-to-end settlement

Each 60-second level submitted one-cent reservations and captures with the SUCCESS simulation and a new funded source. A maximum of 32 operations could be in flight. Reserve and capture times include the CSRF fetch. The database interval runs from payment creation to the settlement journal timestamp. Completion rate counts settlements within the offered window. Rows completed during the drain interval count toward the settled total. The test ran on the optimized fixture with other verification activity on the host.

| Offered/s | Settled / offered | Completed/s | Reserve p95 ms | Capture p95 ms | Settlement p50 / p95 / p99 ms | Client skips |
|---:|---:|---:|---:|---:|---|---:|
| 5 | 300 / 300 | 4.95 | 32.89 | 30.86 | 262.79 / 423.64 / 1318.93 | 0 |
| 15 | 893 / 900 | 14.87 | 974.09 | 648.00 | 462.02 / 4127.41 / 5171.24 | 7 |
| 30 | 1800 / 1800 | 29.90 | 40.89 | 48.56 | 402.95 / 798.74 / 1059.03 | 0 |

The 15/s spike filled the client cap. Seven scheduled requests never reached the API. There were no failed settlements or partner retries in the three runs. All levels cleared their outbox and inbox gap within the first two seconds after the submission window. Each level has one observation. The 30/s result demonstrates a short successful run. The 15/s result prevents a claim of uninterrupted service throughout the range. [Raw settlement measurements and per-level oracles](evidence/settlement-load.json)

The last snapshot counted 73,804 journals, 33 accounts and 2,993 settled payments. Both invariant checks returned zero. The 64,810 reserved payments belong to the preceding reservation workload. The totals describe this fixture only.

## Local recovery runbook

Check docker compose -p dfl_lab ps and the API and worker logs. Use the Operations view to distinguish unpublished events from published events missing an inbox acknowledgement. Inspect the payment history before retrying. A pending payment may have a missing receipt, a rejected amount or a delayed worker.

1. Restart only the affected project services with docker compose -p dfl_lab start. Preserve database and broker volumes. Reauthenticate after an API restart.
2. Repeat an ambiguous financial request with the original key and body. A committed result is returned even if the client lost its response.
3. Inspect the failed delivery in Operations. A controller can requeue the original event. Check predecessor versions first. The worker skips a known inbox identity and reuses the saved partner receipt.
4. Restart a failed reconciliation from the batch list. The application reuses the original snapshot. For an abrupt JVM termination that leaves a job marked STARTED, investigate the Batch metadata before any manual recovery. The current interface handles recorded failures.
5. Run the independent oracle and compare queue depth, journal count, drift and unbalanced pairs. Use scripts/restore.ps1 on a quiescent database to run a local dump and restore into a fresh database. The script retains the restored database and dump for inspection.

The fault script stops the project Kafka service and kills the API and worker. Use it only against the local disposable stack. It creates a real synthetic transfer and checks its recovered effect. The backup experiment compares aggregates. It does not test point-in-time recovery, automatic failover or cross-region replication.
### Process interruption study

Use a dedicated Compose project with a fresh database, fresh broker and a loopback port. The fault override mounts two directories and enables the JVM property ledger.localFaultTests. The harness creates a marker, waits for the renamed marker and verifies process exit 86. The test uses two trials with 101 and 102 minor units. Every completed trial verifies the source and destination deltas, the receipt identity, one reserve, one capture, one settlement, five published versions and five inbox records. It checks the independent accounting oracle after each recovery.

| Boundary | Measured interruption | Recovery |
|---|---|---|
| Before commit | No payment or committed idempotency record | Reissue the request with the original key |
| After commit | Reserved payment and saved result, response lost | Return the existing result |
| After Kafka acknowledgement | Published timestamp absent | Republish the original event |
| After inbox insert | Durable inbox row and offset still at the interrupted record | Consume the same record without a second effect |
| After simulated receipt persistence | Partner identity exists and no ledger receipt exists | Look up the saved identity and deliver it |
| After receipt submission | Settled payment and one receipt, worker awaiting response | Retry with the saved receipt identity |
| During controlled replay | Failed delivery remains quarantined after transaction rollback | Repeat the controller command |

In the first receipt-submission trial the worker exhausted its retries during API startup. Versions four and five remained in quarantine. The controller replayed them in order. The original posting survived and the receipt identity stayed stable. The harness resumed that trial from the recorded receipt. A restart alone may leave a delivery in quarantine. Inspect the failed versions before closing an incident.

[Raw boundary records](evidence/boundaries.jsonl) · [Harness](scripts/boundaries.mjs)
A separate Kafka test submitted 100 copies of an already processed event and five invalid records. The consumer retained five inbox versions and three journal actions for the original payment. It quarantined a conflicting stale identity, an unsupported schema version, an empty payload, a future version without a predecessor and malformed JSON. [Broker output](evidence/event-replay.json)

## Security and threat model

This repository runs on loopback with synthetic funds. Keep .env private. The API and the simulated settlement worker are trusted code. Browser inputs, request IDs, partner payloads and broker messages require validation. A process with administrative access to the database or Docker can change the system.

| Threat | Control | Residual risk |
|---|---|---|
| Cross-tenant access | Resolve membership from the session, scope queries to tenant and enforce compound foreign keys | A shared database login can read other tenants if the API is compromised |
| Unauthorized action | Operator reserves and captures, controller also opens accounts, reverses, reconciles and replays. Auditor has read access | Demo users share an initial password |
| Forged receipt | Worker credential plus HMAC-SHA256 over timestamp, nonce and body. A 60-second window and durable nonce prevent replay | Simulation and worker share the signing secret |
| Lost response | Unique idempotency record and immutable receipt identity | The browser retains its retry key only in memory |
| Journal modification | No application UPDATE or DELETE on entries. The worker cannot post. Security-definer function uses a fixed search path | Migration owner remains privileged |
| Input injection | Bind user values as query parameters. CSV emits only UUIDs, enums, currencies and positive integer amounts | Internal event ingestion assumes a trusted local broker |
| Session theft or CSRF | BCrypt cost 12, HttpOnly strict cookies, 20-minute session timeout, session CSRF token and origin policy | Local HTTP requires a trusted host |

The application limits login attempts to 30 per minute per process. The rate limit is shared among users. The controller can access Actuator health and metrics. The API records request correlation, status and duration without logging request bodies. The journal carries its originating correlation identifier. Operational counts include pending outbox rows, lag, retries, failed settlements and exceptions.

The local deployment uses Docker network isolation and plaintext traffic between services. A separate Compose migration process runs Flyway with the owner credentials and exits. The API starts after migration succeeds, using ledger_app with Flyway disabled. The worker receives its own restricted role. A production deployment would rotate service secrets, use authenticated TLS and give each identity an independent password. This demonstration has no banking certification.
### Runtime privilege checks

The isolated migration exited with status zero after applying versions 1–4. Neither runtime container received DB_ADMIN. The database reported the following grants in order for journal insert, update, delete, function execution and direct balance update.

| Role | Insert | Update | Delete | Post | Balance |
|---|---|---|---|---|---|
| ledger_app | No | No | No | Yes | No |
| settlement_worker | No | No | No | No | No |
| poster | Yes | No | No | Yes | Yes |

The no-login poster role owns the security-definer procedure. The application can invoke the procedure through its restricted role. The test profile uses a local filesystem marker and JVM property. There is no request parameter, public endpoint or ordinary Compose mount for the markers.

[Privileges and migration history](evidence/privileges.txt) · [HTTP checks](evidence/contracts.json)

## Operating the local fixture

### What starts and when

The database creates the application and worker roles during initialization. The migration container connects with the owner account and applies the Flyway history. It exits after completing the schema. The API depends on successful completion. The worker then joins the consumer group and reads from the broker. If startup fails, inspect the migration log before debugging the client.

The default project publishes only the API on 127.0.0.1. PostgreSQL and Kafka use the internal network. The two data volumes retain the ledger and broker state across restarts. The first startup creates the north and south tenants, their three user roles and their synthetic funding. The same password is used for demonstration identities. The initialization script refuses to overwrite an existing environment file.

| Component | Resource policy | Responsibility |
|---|---|---|
| PostgreSQL | 640 MiB, two CPUs, 40 connections | Ledger, projections, outbox, inbox and Batch metadata |
| Kafka | 1,050 MiB, two CPUs, 384 MiB heap | Three partitions on one KRaft broker |
| Migration | 700 MiB, 256 MiB heap | Schema installation with owner credentials |
| API | 850 MiB, two CPUs, 384 MiB heap, ten connections | Authentication, commands, reconciliation and publication |
| Worker | 700 MiB, one CPU, 280 MiB heap, four connections | Event consumption, simulation and signed receipts |

The project uses a local build container for reproducibility. The application archive is mounted read-only. If you change Java source, stop the API and worker before replacing the archive on Windows. The static web build is mounted from the distribution directory. Rebuild the client after editing its source.

### Diagnose startup problems

```powershell
docker compose -p dfl_lab ps -a
docker compose -p dfl_lab logs --tail 50 migrate api worker
docker compose -p dfl_lab exec -T db pg_isready -U owner -d ledger
docker compose -p dfl_lab exec -T kafka /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 --group settlement-v1 --describe
```

- A migration exit status of zero is expected. Check the schema history if the API cannot find the finance tables.
- A connection refusal during startup can mean the JVM has yet to bind its HTTP port. Wait for the server startup message.
- If a reservation returned an ambiguous result, retry the same command with the same key. A new key represents a new payment.
- If the browser shows stale data, refresh after checking the API and worker. A stale screen does not prove the command rolled back.
- If the worker has stopped, distinguish a waiting outbox row from a published event that has no inbox match. The two counts locate different stages of delivery.
- If the failed-delivery list contains several versions of one payment, replay the earliest unresolved version first. Use the journal and receipt identity to verify the result.
- If the initial user cannot authenticate after a restart, check that the environment file still corresponds to the retained database. The seed process does not regenerate existing users.

### Direct command example

The HTTP helper signs in with a session cookie and refreshes the CSRF token. It generates a request key by default. The following interactive example deliberately reuses a key to show the saved response. Run it from the project root in the Node REPL after the local stack is ready.

```js
const {session, listAccounts} = await import('./scripts/exercise.mjs')
const api = await session('north.controller')
const accounts = await listAccounts(api)
const source = accounts.find(a => a.name === 'Operating cash').id
const destination = accounts.find(a => a.name === 'Supplier payments').id
const body = {source, destination, amount: 12345, scenario: 'SUCCESS'}
const key = crypto.randomUUID()
const first = await api('/payments', body, key)
const again = await api('/payments', body, key)
console.log(first.id === again.id, first.correlation === again.correlation)
await api('/payments/' + first.id + '/capture', {})
console.log(await api('/payments/' + first.id))
```

A captured payment can remain pending when the final read runs. Inspect its status again after the worker has processed the receipt. The first response is a durable record of the reservation. The payment detail represents the later state. This difference is important when a client retries after processing has advanced.

### Inspect the financial result independently

The journal check groups both legs by tenant, transaction and currency. It counts transactions with a missing leg or a nonzero net amount. The projection check independently signs each leg by its normal balance side and compares the reconstructed total to the stored balance. A zero result for both checks is required before interpreting a successful load run.

```powershell
Get-Content -Raw scripts/oracle.sql | docker exec -i dfl_lab-db-1 psql -X -U owner -d ledger
```

The oracle also reports the payment states and two queue counters. A pending transfer can be valid. The accounting invariant requires the corresponding clearing balance to be present. The operational invariant requires the delivery path to explain that state, including any missing receipt or quarantined event.

### Reproduce the isolated experiments

Run the ordinary build first. Use a fresh project name and empty data volumes for each independent study. The following commands use the project names expected by the scripts. The regular stack remains on port 8080. Wait for each API to start before sending commands.

```powershell
docker compose -p dfl_closure -f compose.yaml -f scripts/closure.yaml up -d
$env:LEDGER_URL='http://localhost:8180'
$env:BENCHMARK_FILE='target/reservation-repeat.json'
$env:REVISION=git rev-parse HEAD
node scripts/benchmark.mjs
Get-Content -Raw scripts/oracle.sql | docker exec -i dfl_closure-db-1 psql -X -U owner -d ledger
node scripts/settlement-load.mjs
```

Use a second terminal for the sampler while the workload runs. The sampler records cumulative counts, so differences between adjacent samples give rates. It does not share an HTTP connection with the load generator. The two studies write local evidence files. Use an isolated checkout when reproducing the published measurement package.

```powershell
node scripts/sample.mjs 900
```

The disruption harness requires the fault-specific override. It uses dedicated containers, a private network and a loopback port. The application archive must be copied into the separate test directory so the ordinary runtime does not share its writable test controls.

```powershell
New-Item -ItemType Directory -Force target/closure,target/fault-api,target/fault-worker
Copy-Item target/distributed-financial-ledger-1.0.0-exec.jar target/closure/ledger.jar
docker compose -p dfl_fault -f compose.yaml -f scripts/faults.yaml up -d
$env:LEDGER_URL='http://localhost:8280'
node web/contracts.mjs
node scripts/boundaries.mjs
node scripts/events.mjs
```

The test runner waits for the named fault marker and the exit status. It reads the committed rows before restarting the interrupted process. The ordinary application configuration omits the marker mounts and JVM flag. Run malformed-event tests last because they intentionally leave quarantined records in the disposable fixture.

### Evidence integrity

The manifest covers raw timings, oracle outputs, browser captures, the technical presentation, captions and the video. Verification compares the entire file set and each digest. It also checks the interruption count, receipt identity, inbox versions, accounting output, reservation sample counts and caption duration. The script detects changes after collection. A checksum alone cannot prove how a measurement was obtained, which is why the repository includes the original harnesses and conditions.

The GitHub workflow runs the Maven suite against Compose, checks the TypeScript build and lint, exercises the API and Chromium, runs Java WebDriver, creates dependency inventories and scans the repository and Java dependencies. Long-running load and process interruption studies are separate local experiments. The workflow verifies the archived evidence before running its own fixtures.


## Financial operations workspace

### From a balance to its journal

The statement keeps the selected account, currency and available balance together. Each posting shows the UTC time, action and balance after the entry. A journal reference opens the payment history, where an operator can follow the funds from reservation through settlement.

The journal below shows a **123.45 USD transfer** in reverse chronological order. Read from the bottom up. Reference 70844 reserves the funds, 70845 moves them to clearing and 70846 credits Supplier payments. Reference 70847 reverses the transfer. Both the original settlement and its compensation remain visible.

![Journal with paired debit and credit entries for reservation, capture, settlement and reversal](docs/screens/journal.png)

### Investigate an exception

The reconciliation workspace places the captured amount beside the simulated receipt. A one-cent difference leaves the payment pending in clearing. The analyst can open the payment from the exception row, inspect the posted legs and export the snapshot for review. The audit history shows the actor, reason and correlation ID for each transition.

[Payment history](docs/screens/settlement.png) · [Reconciliation exceptions](docs/screens/exceptions.png) · [Audit history](docs/screens/audit.png) · [Delivery recovery](docs/screens/recovery.png)

### Reading financial records on smaller screens

On wide screens, right-aligned amounts and separate debit and credit columns make paired entries easy to check. At 390 pixels the statement places the debit, credit and resulting balance on labeled lines. The account and available balance stay visible above the postings. Dense journal and audit tables use their own scrolling regions.

![Operating cash statement on a 390-pixel screen with labeled amounts and running balances](docs/screens/statement-390.png)

### Authenticated accessibility and performance

Chrome 159 on Windows exercised nine views at six widths from 360 to 1920 pixels. The browser checked the accessibility tree and ran selected axe rules on each view. The 54 viewport checks found no page-level overflow or controls extending beyond the viewport. The selected rules reported zero violations. Keyboard testing confirmed that Enter opens the payment form, Tab stays inside it and Escape returns focus to the initiating button after a validation error.

| Local measurement | Observed result |
|---|---:|
| Largest contentful paint on a warm authenticated statement reload | 76 ms |
| Maximum cumulative layout shift window during the journey | 0.00525 |
| Workspace selection to loading completion | 116–223 ms |
| Journal page size | 80 rows |
| React render duration across 35 commits in a separate profiling build | 0.9 ms median, 15.8 ms maximum |

The browser measurements include test instrumentation. Eight recorded event durations give too little evidence for an INP estimate. Manual screen-reader testing remains outstanding. [Authenticated browser results](evidence/authenticated.json) · [Chrome trace](evidence/trace.json) · [React profile](evidence/react-profile.json) · [Interface review](docs/ui-design-review.md)

## Reproduce the checks

```powershell
node scripts/evidence.mjs verify
node scripts/exercise.mjs
node web/browser.mjs
npm --prefix web run lint
npm --prefix web audit
Get-Content -Raw scripts/oracle.sql | docker exec -i dfl_lab-db-1 psql -X -U owner -d ledger
```

The video can be recorded with node web/record.mjs after the settlement fixture, using FFmpeg on PATH or the FFMPEG environment variable. The browser check requires Chrome and the settlement fixture created by exercise.mjs. The scripts update evidence files. Verify the original checksums before running them. Use `node scripts/evidence.mjs generate` to record a new manifest after local verification. Run `node scripts/faults.mjs` only on an isolated stack. The reservation study takes about 11 minutes. The settlement workload adds three minutes.

## Documentation

- [Architecture, accounting, isolation and database schema](docs/architecture.md)
- [API and request examples](docs/api.md) · [Event contract](docs/payment-event-v1.schema.json)
- [Threat model](docs/security.md) · [Local recovery](docs/recovery.md)
- [Benchmark protocol and results](docs/benchmark.md) · [Verification ledger](docs/checkpoint.md)
- [Financial workflows and accessibility](docs/ui-design-review.md) · [Interview questions](docs/interview.md)

The stack uses Spring Boot 4.1.4, Spring MVC, Spring Security, Hibernate, Spring Data JPA, Spring Batch, Flyway, PostgreSQL 17, Kafka 4.1.2, React 19 and TypeScript. The [dependency tree](evidence/dependencies.txt) and CycloneDX inventories record exact versions.

## Operating limits

This local simulation uses one broker, a shared demo password and a bounded snapshot of the latest 1,000 captures. Its API port is loopback-only. It has no high-availability failover or connection to banking infrastructure. Missing receipts require investigation. The client loads at most 1,000 accounts. The worker and simulator share a trust boundary.

If the application cannot connect, verify Docker Desktop is running and port 8080 is free. Check the project services with `docker compose -p dfl_lab ps`. Stop them with `docker compose -p dfl_lab stop` to retain the data. For a missing application jar, repeat the Maven build with the API and worker stopped.

[MIT license](LICENSE)
