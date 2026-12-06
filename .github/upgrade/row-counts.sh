#!/usr/bin/env bash
# One "<table> <rows>" line per table of the public schema, sorted, for verify.sh to compare.
set -euo pipefail
psql "$DATABASE_URL" -At -v ON_ERROR_STOP=1 <<'SQL' | LC_ALL=C sort
SELECT format('SELECT %L || '' '' || count(*) FROM %I.%I;', table_name, table_schema, table_name)
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations'
\gexec
SQL
