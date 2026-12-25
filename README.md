# Distributed Financial Ledger and Settlement System

A Java 21 and PostgreSQL ledger for testing whether a payment retains one financial effect when requests repeat, acknowledgements disappear and an asynchronous worker stops. All accounts and settlement receipts are synthetic.

[Engineering brief](docs/briefing.pdf) · [49-second walkthrough](docs/demo.mp4) · [Design review](docs/ui-design-review.md) · [Evidence](evidence/manifest.json)

![Account statement](docs/screens/statement-1440.png)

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

## Transaction boundary

```mermaid
flowchart LR
    Browser --> API[Spring Boot API]
    API --> DB[(PostgreSQL)]
    DB --> Outbox[Outbox relay]
    Outbox --> Kafka[Kafka KRaft]
    Kafka --> Worker[Settlement worker]
    Worker --> Partner[Simulated receipt]
    Partner -->|Signed HTTP| API
    Worker --> Inbox[(Durable inbox)]
    API --> Batch[Spring Batch]
    Batch --> DB
```

The database function posts equal debit and credit entries in a single currency. It locks accounts in UUID order, checks available funds and updates the projection. Reservation moves funds from the source to a hold. Capture moves the hold into clearing. An accepted receipt credits the destination. Refusal returns the funds. Reversal creates a compensating transaction.

A financial command commits its audit record, idempotency result and outbox event with the ledger. The worker maintains a durable inbox and a simulated receipt identity. Kafka can deliver an event repeatedly. The worker never writes the journal. The reconciliation job freezes recent captures and their observations and uses a JDBC checkpoint every five rows.

## Verification

| Check | Observed result |
|---|---|
| Duplicate reservation | 100 identical requests returned one result |
| Concurrent debit | Ten of 64 attempts succeeded at each of 1, 8 and 32 clients |
| Accounting oracle | Zero invalid journals and zero balance drift across 81,227 journals and 432 accounts at the sampled checkpoint |
| Lost response and process interruption | Recovered the original response and one receipt with six journal legs |
| Batch restart | Five committed exceptions survived an injected failure. Restart produced all 12 in the first fixture |
| Database restore | 1.497 s for a local dump and restore with matching aggregate checks |
| Statement plan | 4.049 ms before and 0.069 ms after indexing the temporary fixture |

A separate 100-account fixture verified 10,000 seeded reservations against an independent model. The original relay accumulated 135,396 unpublished events during 58,987 measured reservations. The upgraded relay cleared that backlog, exposing a second bottleneck in the consumer. The [benchmark report](docs/benchmark.md) records the original latency distributions, hardware, query plans and limitations.

## Reproduce the checks

```powershell
node scripts/evidence.mjs verify
node scripts/exercise.mjs
node web/browser.mjs
npm --prefix web run lint
npm --prefix web audit
Get-Content -Raw scripts/oracle.sql | docker exec -i dfl_lab-db-1 psql -X -U owner -d ledger
```

The video can be recorded with node web/record.mjs after the settlement fixture, using FFmpeg on PATH or the FFMPEG environment variable. The browser check requires Chrome and the settlement fixture created by exercise.mjs. The scripts update evidence files. Verify the original checksums before running them. Use `node scripts/evidence.mjs generate` to record a new manifest after local verification. Run `node scripts/faults.mjs` only on an isolated stack. The load test creates permanent synthetic reservations and takes about 11 minutes.

## Documentation

- [Architecture, accounting, isolation and database schema](docs/architecture.md)
- [API and request examples](docs/api.md) · [Event contract](docs/payment-event-v1.schema.json)
- [Threat model](docs/security.md) · [Local recovery](docs/recovery.md)
- [Benchmark protocol and results](docs/benchmark.md) · [Verification ledger](docs/checkpoint.md)
- [Interface research and design decisions](docs/ui-design-review.md) · [Interview questions](docs/interview.md)

The stack uses Spring Boot 4.1.4, Spring MVC, Spring Security, Hibernate, Spring Data JPA, Spring Batch, Flyway, PostgreSQL 17, Kafka 4.1.2, React 19 and TypeScript. The [dependency tree](evidence/dependencies.txt) and CycloneDX inventories record exact versions.

## Operating limits

This local simulation uses one broker, a shared demo password and a bounded snapshot of the latest 1,000 captures. Its API port is loopback-only. It has no high-availability failover or connection to banking infrastructure. Missing receipts require investigation. The client loads at most 1,000 accounts. The worker and simulator share a trust boundary.

If the application cannot connect, verify Docker Desktop is running and port 8080 is free. Check the project services with `docker compose -p dfl_lab ps`. Stop them with `docker compose -p dfl_lab stop` to retain the data. For a missing application jar, repeat the Maven build with the API and worker stopped.

[MIT license](LICENSE)
