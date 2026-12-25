# Local recovery runbook

Check docker compose -p dfl_lab ps and the API and worker logs. Use the Operations view to distinguish unpublished events from published events missing an inbox acknowledgement. Inspect the payment history before retrying. A pending payment may have a missing receipt, a rejected amount or a delayed worker.

1. Restart only the affected project services with docker compose -p dfl_lab start. Preserve database and broker volumes. Reauthenticate after an API restart.
2. Repeat an ambiguous financial request with the original key and body. A committed result is returned even if the client lost its response.
3. Inspect the failed delivery in Operations. A controller can requeue the original event. Check predecessor versions first. The worker skips a known inbox identity and reuses the saved partner receipt.
4. Restart a failed reconciliation from the batch list. The application reuses the original snapshot. For an abrupt JVM termination that leaves a job marked STARTED, investigate the Batch metadata before any manual recovery. The current interface handles recorded failures.
5. Run the independent oracle and compare queue depth, journal count, drift and unbalanced pairs. Use scripts/restore.ps1 on a quiescent database to run a local dump and restore into a fresh database. The script retains the restored database and dump for inspection.

The fault script stops the project Kafka service and kills the API and worker. Use it only against the local disposable stack. It creates a real synthetic transfer and checks its recovered effect. The backup experiment compares aggregates. It does not test point-in-time recovery, automatic failover or cross-region replication.
## Process interruption study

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

[Raw boundary records](../evidence/boundaries.jsonl) · [Harness](../scripts/boundaries.mjs)
A separate Kafka test submitted 100 copies of an already processed event and five invalid records. The consumer retained five inbox versions and three journal actions for the original payment. It quarantined a conflicting stale identity, an unsupported schema version, an empty payload, a future version without a predecessor and malformed JSON. [Broker output](../evidence/event-replay.json)


