# Benchmark protocol

Run from the root against the isolated Compose project after the smoke tests. Use a fresh synthetic account for each run. The transfer is a one-cent USD reservation with a unique key, a fixed destination and no capture. The concurrent workload contends on one source account and the shared reserve account. Before each level, submit 64 debits against ten cents and require exactly ten successes.

Use one, eight and 32 concurrent clients with 30 seconds warmup and three 60-second repetitions each. The Node client records request time through body parsing, including a CSRF token fetch. These are end-to-end single-host measurements. Each completion includes failed requests in the denominator. Sort observed times and select ceil(p × n). Record queue depth and worker lag at the end of each run. The API pool is ten connections and 32 Tomcat threads. The worker has two consumers and four connections.

The accounting oracle independently checks all journals and reconstructs balances from signed legs. The temporary statement query uses 100,000 rows, four tenants, 100 account identifiers and a descending cursor. Compare the same query before and after adding the compound index. Both plans come from one warm local session.

Run node scripts/benchmark.mjs and then pipe scripts/oracle.sql to the database with psql. This load changes synthetic balances and creates permanent journal entries. Use an isolated database. The protocol does not measure external banking infrastructure.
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


