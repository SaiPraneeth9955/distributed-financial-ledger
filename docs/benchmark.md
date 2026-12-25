# Benchmark protocol

Run from the root against the isolated Compose project after the smoke tests. Use a fresh synthetic account for each run. The transfer is a one-cent USD reservation with a unique key, a fixed destination and no capture. The concurrent workload contends on one source account and the shared reserve account. Before each level, submit 64 debits against ten cents and require exactly ten successes.

Use one, eight and 32 concurrent clients with 30 seconds warmup and three 60-second repetitions each. The Node client records request time through body parsing, including a CSRF token fetch. These are end-to-end single-host measurements. Each completion includes failed requests in the denominator. Sort observed times and select ceil(p × n). Record queue depth and worker lag at the end of each run. The API pool is ten connections and 32 Tomcat threads. The baseline worker had two consumers and four connections.

The accounting oracle independently checks all journals and reconstructs balances from signed legs. The temporary statement query uses 100,000 rows, four tenants, 100 account identifiers and a descending cursor. Compare the same query before and after adding the compound index. Both plans come from one warm local session.

Set BENCHMARK_FILE to a new path and run node scripts/benchmark.mjs and then pipe scripts/oracle.sql to the database with psql. This load changes synthetic balances and creates permanent journal entries. Use an isolated database. The protocol does not measure external banking infrastructure.
## Observed baseline

The baseline ran before the indexed relay and consumer changes. The working tree had no commit yet. The raw samples include individual durations and aggregate health snapshots. See [benchmark.json](../evidence/benchmark.json), [resource snapshots](../evidence/load-resources.txt) and the [environment](checkpoint.md).

| Clients | Measured requests | Requests/s per repetition | p95 ms per repetition | p99 ms per repetition |
|---:|---:|---|---|---|
| 1 | 13,840 | 82.1, 70.1, 78.4 | 15.02, 16.64, 16.10 | 18.45, 80.88, 19.12 |
| 8 | 23,890 | 92.5, 151.2, 154.1 | 252.72, 150.49, 149.16 | 403.11, 239.13, 225.80 |
| 32 | 21,257 | 84.9, 123.5, 144.0 | 1097.78, 482.77, 389.98 | 1996.81, 1215.65, 511.16 |

There were zero request errors in 58,987 measured reservations. Each overdraft test admitted ten requests and rejected 54. The original relay accumulated 135,396 unpublished events. Its plan scanned and sorted the queue for each event. The indexed relay selected up to 128 eligible heads per transaction. The queue cleared, but a browser settlement exceeded its 20-second timeout while the worker caught up. The worker now uses three partitions and batch offset commits.

The statement fixture took 4.049 ms before indexing and 0.069 ms after indexing in one run. [Query plans](../evidence/plans.txt) and [relay plan](../evidence/relay-plan.txt) show actual buffer use. The tests measured one isolation strategy and the upgrade was tested by draining an existing queue. These measurements cannot quantify a sustained throughput improvement.

The four-container stack used about 1.06 GiB at the sampled idle point and 1.09 GiB during one load sample. The database reached 100.58% of one CPU in the load sample. These are point measurements. They exclude the host, browser, Docker VM and build tooling. [Idle](../evidence/stack.txt) · [Load](../evidence/load-resources.txt)
## Isolation comparison and deterministic fixture

The opt-in Java study used 64 requests per cell, ten cents of available balance, a fixed executor and up to five retries for SQLSTATE 40001. The service ran on the same database and used the same posting function. The study used a fresh tenant and random seed 4096 for 10,000 reservations across 100 customer accounts. It checked the resulting balances against a separate in-memory model and verified all journal pairs. The fixture completed in 78.546 seconds without balance drift.

| Isolation | Clients | Accepted | Rejected | Exhausted | Serialization failures | Retries | p95 ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| Read committed | 1 | 10 | 54 | 0 | 0 | 0 | 15 |
| Serializable | 1 | 10 | 54 | 0 | 0 | 0 | 10 |
| Read committed | 8 | 10 | 54 | 0 | 0 | 0 | 99 |
| Serializable | 8 | 10 | 48 | 6 | 61 | 55 | 120 |
| Read committed | 32 | 10 | 54 | 0 | 0 | 0 | 112 |
| Serializable | 32 | 10 | 54 | 0 | 92 | 92 | 219 |

The serializable experiment exhausted its retry budget on six requests at eight clients. Neither approach overspent. These are single small samples with a shared connection pool. The comparison supports the choice of ordered row locks for this workload. [Raw study](../evidence/isolation.txt)

To reproduce, add `-e ISOLATION_STUDY=true` to the Maven container command in the README and replace `verify` with `test -Dtest=IsolationStudyTest`. This creates a new synthetic tenant.
## Optimized reservation study

The second run used published revision 746a281 on a fresh Compose project with the same one-cent requests, CSRF round trip, three repetitions, warmups and client counts. The host and container limits matched the baseline. The fresh database, expanded indexes, three worker listeners and 64-record offset batches differ from the baseline. Browser and build checks overlapped parts of the study. The last repetition also overlapped the startup of a separate test broker. This is a comparison of two local stacks, with shared-host variation.

| Clients | Original requests/s | Optimized requests/s | Optimized p50 ms | Optimized p95 ms | Optimized p99 ms | Final unpublished |
|---:|---|---|---|---|---|---:|
| 1 | 82.1, 70.1, 78.4 | 80.8, 77.6, 80.0 | 11.78, 12.48, 11.93 | 16.32, 16.77, 16.90 | 19.71, 19.80, 20.93 | 67 |
| 8 | 92.5, 151.2, 154.1 | 130.5, 130.8, 136.9 | 35.03, 34.76, 33.07 | 207.66, 215.37, 196.34 | 508.30, 491.29, 497.30 | 42 |
| 32 | 84.9, 123.5, 144.0 | 101.1, 103.5, 89.7 | 252.50, 246.42, 281.66 | 587.09, 540.61, 695.93 | 2006.66, 1971.80, 2215.80 | 9 |

The nine measured intervals contain 55,972 requests with no HTTP errors or business rejections. The separate overdraft probes rejected 54 of 64 at each level. The 32-client warmup produced three HTTP 503 responses and a transaction creation failure. The pool reported all ten connections busy and 22 waiters. Warmup is excluded from measured rates. [Warmup excerpt](../evidence/warmup.txt)

The main improvement is backlog control. The original queue ended at 135,396. The optimized queue reached 113 at the largest sampled point and ended at nine. Published events without inbox matches reached 101. The two counts drained to zero after the test. The optimized 32-client throughput was lower than the baseline's last two repetitions. Eight clients gave the strongest sustained reservation rate of the tested levels. Additional concurrency mostly increased waiting on the hot source, reserve account and connection pool.

The [raw timings](../evidence/optimized.json) include all nine request distributions. The [resource series](../evidence/telemetry.jsonl) contains timestamped published and processed totals, lock waits and per-container resource samples. Divide consecutive count differences by elapsed seconds for relay and worker rates. The sampler started after the first requests and later resumed for the settlement study. The long interval between studies is idle time. The largest sampled lock-wait count was nine, with no reported deadlocks. The application inbox gap is a durable processing measure. Kafka offset lag is separately observable through the consumer group.

The [reservation oracle](../evidence/optimized-oracle.txt) recorded 64,822 journals and 30 accounts including warmup, seed funding and contention probes. There were no unbalanced transactions or projection discrepancies.

## End-to-end settlement

Each 60-second level submitted one-cent reservations and captures with the SUCCESS simulation and a new funded source. A maximum of 32 operations could be in flight. Reserve and capture times include the CSRF fetch. The database interval runs from payment creation to the settlement journal timestamp. Completion rate counts settlements within the offered window. Rows completed during the drain interval count toward the settled total. The test ran on the optimized fixture with other verification activity on the host.

| Offered/s | Settled / offered | Completed/s | Reserve p95 ms | Capture p95 ms | Settlement p50 / p95 / p99 ms | Client skips |
|---:|---:|---:|---:|---:|---|---:|
| 5 | 300 / 300 | 4.95 | 32.89 | 30.86 | 262.79 / 423.64 / 1318.93 | 0 |
| 15 | 893 / 900 | 14.87 | 974.09 | 648.00 | 462.02 / 4127.41 / 5171.24 | 7 |
| 30 | 1800 / 1800 | 29.90 | 40.89 | 48.56 | 402.95 / 798.74 / 1059.03 | 0 |

The 15/s spike filled the client cap. Seven scheduled requests never reached the API. There were no failed settlements or partner retries in the three runs. All levels cleared their outbox and inbox gap within the first two seconds after the submission window. Each level has one observation. The 30/s result demonstrates a short successful run. The 15/s result prevents a claim of uninterrupted service throughout the range. [Raw settlement measurements and per-level oracles](../evidence/settlement-load.json)

The last snapshot counted 73,804 journals, 33 accounts and 2,993 settled payments. Both invariant checks returned zero. The 64,810 reserved payments belong to the preceding reservation workload. The totals describe this fixture only.



