# Security and threat model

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
## Runtime privilege checks

The isolated migration exited with status zero after applying versions 1–4. Neither runtime container received DB_ADMIN. The database reported the following grants in order for journal insert, update, delete, function execution and direct balance update.

| Role | Insert | Update | Delete | Post | Balance |
|---|---|---|---|---|---|
| ledger_app | No | No | No | Yes | No |
| settlement_worker | No | No | No | No | No |
| poster | Yes | No | No | Yes | Yes |

The no-login poster role owns the security-definer procedure. The application can invoke the procedure through its restricted role. The test profile uses a local filesystem marker and JVM property. There is no request parameter, public endpoint or ordinary Compose mount for the markers.

[Privileges and migration history](../evidence/privileges.txt) · [HTTP checks](../evidence/contracts.json)

