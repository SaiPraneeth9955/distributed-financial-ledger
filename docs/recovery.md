# Local recovery runbook

Check docker compose -p dfl_lab ps and the API and worker logs. Use the Operations view to distinguish unpublished events from published events missing an inbox acknowledgement. Inspect the payment history before retrying. A pending payment may have a missing receipt, a rejected amount or a delayed worker.

1. Restart only the affected project services with docker compose -p dfl_lab start. Preserve database and broker volumes. Reauthenticate after an API restart.
2. Repeat an ambiguous financial request with the original key and body. A committed result is returned even if the client lost its response.
3. Inspect the failed delivery in Operations. A controller can requeue the original event. Check predecessor versions first. The worker skips a known inbox identity and reuses the saved partner receipt.
4. Restart a failed reconciliation from the batch list. The application reuses the original snapshot. For an abrupt JVM termination that leaves a job marked STARTED, investigate the Batch metadata before any manual recovery. The current interface handles recorded failures.
5. Run the independent oracle and compare queue depth, journal count, drift and unbalanced pairs. Use scripts/restore.ps1 on a quiescent database to run a local dump and restore into a fresh database. The script retains the restored database and dump for inspection.

The fault script stops the project Kafka service and kills the API and worker. Use it only against the local disposable stack. It creates a real synthetic transfer and checks its recovered effect. The backup experiment compares aggregates. It does not test point-in-time recovery, automatic failover or cross-region replication.
