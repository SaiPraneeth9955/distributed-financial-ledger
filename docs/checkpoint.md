# Execution ledger

See the two original task attachments for scope. The final override replaces the manual design gate. Repository started empty on main with no remote. Use per-command Git safe.directory for this workspace only. No global settings changed.

| Gate | Work | State |
|---|---|---|
| A | Java 21, Boot BOM, PostgreSQL rollback and commit, Kafka round trip, JDBC Batch, resources | Verified |
| B–C | Accounting, concurrency and durable idempotency | Verified with 30 seeds, 100 duplicate requests, concurrent overdrafts and independent SQL |
| D–F | Settlement, durable messaging, reconciliation, security | Verified local scenarios, partial security coverage |
| G | Plans, backup and restore | Verified statement fixture and aggregate restore |
| H1–H4 | Portfolio and industry research, three previews, independent selection | Local screenshots and CSS reviewed, selected A |
| H5–H7, I–J | Functional client and browser verification | 18 states, six widths, axe and Selenium |
| K | Faults and benchmarks | Baseline and recovery measured, partial fault coverage |
| L | Docs, evidence, briefing and video | Two-page PDF and 49-second captioned browser recording |
| M | Publication and CI | Public repository pushed, first CI run failed on target ownership, corrected in b7889fc |

Windows host, Ryzen 7 6800H, 16 logical CPUs, 16,387,997,696 bytes RAM, 118,521,942,016 bytes free on C. WSL2 Ubuntu-24.04 present. Docker 29.10.2 with 7,935,496,192 bytes available, Compose 5.8.1. Node 24.20.0, npm 11.19.0, Chrome 159.0.8154.113, Git 2.48.1. No native Java, Maven, FFmpeg, gh or psql on PATH. Using isolated Compose project dfl_lab and Maven 3.9.11 Temurin 21. Boot 4.1.4 selected for OSS support. Local-only secrets in ignored .env.
## Evidence and gaps

The [test output](../evidence/java-tests.txt) records eleven passing tests plus one conditional Selenium test. The [separate WebDriver run](../evidence/selenium.txt) passed. See [settlement](../evidence/settlement-final.txt), [fault injection](../evidence/faults.txt), [restore](../evidence/restore.txt) and the [independent oracle](../evidence/final-oracle.txt). The baseline ran before the first commit. Measurements are local and retained alongside the code. The first test fixtures remain in the database, so repeated snapshots include earlier pending captures.

The isolation comparison and 100-account fixture are documented in [benchmark.md](benchmark.md). The real-service environment uses Compose instead of Testcontainers. The remaining verification gaps include direct crash injection at each Kafka acknowledgement boundary, exhaustive API schema checks, live portfolio comparisons, screen reader and React Profiler runs, and a sustained benchmark of the optimized stack. The walkthrough uses live browser footage and recorded test output. Redis and gRPC were omitted because the database and HTTP receipt path cover the required boundaries.
The Java SBOM scan identified four high-severity findings in LZ4 and Snappy. After pinning LZ4 1.11.4 and Snappy 1.1.10.9, the Java suite passed and Trivy reported zero high or critical findings for the 124-component inventory. The npm audit returned zero vulnerabilities. Gitleaks scanned the initial commit with no findings.


