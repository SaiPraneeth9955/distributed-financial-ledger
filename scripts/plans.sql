BEGIN;
SET LOCAL search_path=finance;
CREATE TEMP TABLE fixture AS SELECT g AS journal, g%100 AS account, g%4 AS tenant, g%10000 AS amount
FROM generate_series(1,100000) g;
ANALYZE fixture;
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM fixture WHERE tenant=2 AND account=42 AND journal<80000 ORDER BY journal DESC LIMIT 40;
CREATE INDEX ON fixture(tenant,account,journal DESC);
ANALYZE fixture;
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM fixture WHERE tenant=2 AND account=42 AND journal<80000 ORDER BY journal DESC LIMIT 40;
ROLLBACK;
