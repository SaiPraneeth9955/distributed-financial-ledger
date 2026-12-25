# Execution ledger

See the two original task attachments for scope. The final override replaces the manual design gate. Repository started empty on main with no remote. Use per-command Git safe.directory for this workspace only. No global settings changed.

| Gate | Work | State |
|---|---|---|
| A | Java 21, Boot BOM, PostgreSQL rollback and commit, Kafka round trip, JDBC Batch, resources | Verified |
| B–C | Accounting, concurrency and durable idempotency | Verified with 30 seeds, 100 duplicate requests, concurrent overdrafts and independent SQL |
| D–F | Settlement, durable messaging, reconciliation, security | Verified local scenarios, HTTP, grant and receipt checks, partial production security coverage |
| G | Plans, backup and restore | Verified statement fixture and aggregate restore |
| H1–H4 | Portfolio and industry research, three previews, independent selection | Local screenshots and CSS reviewed, selected A |
| H5–H7, I–J | Functional client and browser verification | 54 viewport checks, keyboard, axe, Selenium and profiling |
| K | Faults and benchmarks | Two trials at seven boundaries and two workload families |
| L | Docs, evidence, briefing and video | Six-page PDF and 86.7-second captioned browser recording |
| M | Publication and CI | Public repository pushed, first CI run failed on target ownership, corrected in b7889fc |

Windows host, Ryzen 7 6800H, 16 logical CPUs, 16,387,997,696 bytes RAM, 118,521,942,016 bytes free on C. WSL2 Ubuntu-24.04 present. Docker 29.10.2 with 7,935,496,192 bytes available, Compose 5.8.1. Node 24.20.0, npm 11.19.0, Chrome 159.0.8154.113, Git 2.48.1. No native Java, Maven, FFmpeg, gh or psql on PATH. Using isolated Compose project dfl_lab and Maven 3.9.11 Temurin 21. Boot 4.1.4 selected for OSS support. Local-only secrets in ignored .env.
## Evidence and gaps

The [initial test output](../evidence/java-tests.txt) records eleven passing tests plus one conditional Selenium test. The [separate WebDriver run](../evidence/selenium.txt) passed. See [settlement](../evidence/settlement-final.txt), [fault injection](../evidence/faults.txt), [restore](../evidence/restore.txt) and the [original development database oracle](../evidence/final-oracle.txt). The baseline ran before the first commit. Measurements are local and retained alongside the code. The [closure regression output](../evidence/closure-java.txt) records eleven active tests and two separately gated cases. The first test fixtures remain in the database, so repeated snapshots include earlier pending captures.

The isolation comparison and 100-account fixture are documented in [benchmark.md](benchmark.md). The real-service environment uses Compose instead of Testcontainers. The remaining verification gaps include exhaustive API schema checks, manual screen-reader journeys and sustained capacity beyond the tested windows. The walkthrough uses live browser footage and recorded test output. Redis and gRPC were omitted because the database and HTTP receipt path cover the required boundaries.
The Java SBOM scan identified four high-severity findings in LZ4 and Snappy. After pinning LZ4 1.11.4 and Snappy 1.1.10.9, the Java suite passed and Trivy reported zero high or critical findings for the 124-component inventory. The npm audit returned zero vulnerabilities. Gitleaks scanned the initial commit with no findings.

## Original requirement audit

The status applies to the local implementation and the linked evidence. Section numbers refer to the original master task. The autonomous UI override replaces the design approval step.

| Sections | Classification | Evidence and limits |
|---|---|---|
| 1–4 | Implemented and verified | Local synthetic system, bounded Compose services and documented execution environment |
| 5, 22–23 | Implemented but partially verified | Ten local portfolio reviews and four live comparisons. Three desktop and mobile studies. Independent selection. |
| 6–7 | Equivalent implementation | Java 21, Spring Boot BOM and actual Compose integration services. Seeded JUnit tests and Node HTTP load replace jqwik and k6. |
| 8–13 | Implemented and verified | Posting function, journal reconstruction, tenant keys, ordered locks, durable responses and concurrent debit checks |
| 14–16 | Implemented and verified | Kafka delivery, signed receipts, lifecycle scenarios and Batch restart on a frozen snapshot |
| 17–18 | Implemented but partially verified | OpenAPI and selected response contracts. Broad map schemas, shared demo password and local transport remain. |
| 19–21 | Implemented but partially verified | Query plans, isolated restore, correlation logs, counters and pool evidence. No sustained lock-duration histogram or multi-region failover. |
| 24–25 | Implemented but partially verified | Statement-first client, native dialog, keyboard, reduced motion, responsive capture and profiler. Limited mobile table visibility requires horizontal scroll. |
| 26–28 | Implemented and verified | Regression tests, 30 seeds, 100-account fixture, load and interruption studies. The settlement levels have one repetition each. |
| 29–30 | Implemented and verified | Pinned Actions, build and scans, SBOM and checksum verifier. Earlier benchmark evidence remains separate from current observations. |
| 31–35 | Implemented and verified | README, engineering histories, interview guide, PDF, public recording and local startup |
| 36–39 | Publication verified through GitHub | The latest remote status is available in the [Actions history](https://github.com/SaiPraneeth9955/distributed-financial-ledger/actions). The delivery report records the exact release commit. |
| Optional Redis and gRPC | Intentionally omitted | PostgreSQL owns the durable keys and signed HTTP handles partner delivery. |
| Manual screen-reader exercise | Blocked by unavailable test capability | Windows Narrator is installed. The isolated headless test session has no verified speech output. AX tree and keyboard evidence cover the accessible browser controls. |

The visual override's H1–H4 are documented in the design review. H5–H6 use the live backend, browser captures and corrected focus behavior. H7 is partially verified because the automated accessibility checks do not establish screen-reader behavior or full WCAG conformance. The limited interaction sample does not establish INP.



