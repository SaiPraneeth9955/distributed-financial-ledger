#!/bin/sh
set -eu
psql -X -v ON_ERROR_STOP=1 -U owner -d ledger <<'SQL'
\getenv app APP_PASSWORD
\getenv worker WORKER_PASSWORD
SELECT 'CREATE ROLE ledger_app LOGIN' WHERE NOT EXISTS(SELECT FROM pg_roles WHERE rolname='ledger_app') \gexec
SELECT 'CREATE ROLE settlement_worker LOGIN' WHERE NOT EXISTS(SELECT FROM pg_roles WHERE rolname='settlement_worker') \gexec
SELECT 'CREATE ROLE poster NOLOGIN' WHERE NOT EXISTS(SELECT FROM pg_roles WHERE rolname='poster') \gexec
ALTER ROLE ledger_app PASSWORD :'app';
ALTER ROLE settlement_worker PASSWORD :'worker';
CREATE SCHEMA IF NOT EXISTS smoke;
REVOKE CREATE ON SCHEMA public FROM public;
SQL
