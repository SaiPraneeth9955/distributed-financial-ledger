# API guide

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
## Contract checks

The live OpenAPI document exposed 19 paths and 22 method operations. The harness checked all paths, successful response declarations, security metadata and CSRF headers for browser commands. It validated typed results, account views and batch reports with Ajv, checked five real outbox documents against the event schema and rejected invalid versions and payloads. The schema uses the common JSON Schema keywords supported by the installed validator. The harness checks the state and version relationship separately.

The HTTP suite exercised malformed and missing fields, negative, zero, fractional and overflowing amounts, unsupported currencies, identical accounts, conflicting request keys, unauthorized roles, cross-tenant identifiers, invalid cursors, CSRF, origin checks and signed receipt replay. It compared the payment and source balance before and after the rejection sequence. The valid receipt produced one settlement and six legs. The repeated nonce returned 409. The export was checked for a restricted character set. The generated OpenAPI read models that use maps still have broad schemas. The test validates selected response shapes and does not exercise every error on every route.

[Contract results](../evidence/contracts.json) · [Event schema](payment-event-v1.schema.json) · [Test harness](../web/contracts.mjs)

