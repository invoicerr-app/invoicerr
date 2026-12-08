---
sidebar_position: 14.7
---

# Database migrations

Migrations live in `backend/prisma/migrations/` and run when the api starts
(`backend/src/prisma/sync-schema.ts`, one pod at a time behind the `migrate deploy` advisory lock).
Nobody stops the old version first:

- the Helm chart rolls the api Deployment one pod at a time, so the previous release keeps serving
  against the schema the first new pod has just migrated, until the last old pod is gone;
- with `docker-compose.scale.yml`, the worker containers of the previous release keep consuming jobs
  while the new api migrates;
- `helm rollback` and a downgrade on Docker run the previous release against the new schema, since a
  migration is never reverted.

So every migration must leave a schema the **previous release** still works with.

## Expand, then contract

A change that removes or tightens something ships in two releases:

1. **Expand** (release N): add the new table, column or enum value, nullable or with a default. The
   code writes both the old and the new shape, and reads the new one with a fallback to the old one.
   Backfill in the same migration or in code.
2. **Contract** (release N+1 or later): once no published release reads or writes the old shape,
   drop it, or make the new column `NOT NULL`.

| Change | Release N (expand) | Release N+1 (contract) |
|---|---|---|
| Rename a column or table | Add the new one, write both, read the new one, backfill | Drop the old one |
| Drop a column or table | Stop reading and writing it | Drop it |
| Make a column required | Add it nullable or with a default, write it everywhere, backfill | `SET NOT NULL` |
| Change a column's type | Add a column of the new type, write both, backfill | Drop the old column |
| Remove an enum value | Stop writing it, migrate the rows that hold it | Recreate the type without it |

Adding a nullable column, a column with a default, a table, an index or an enum value is always safe
on its own.

## The CI check

`migration-safety.yml` runs on every pull request that adds or changes a `migration.sql`. It fails
when one of them drops a table, a column or a type, renames a table, a column or a type, makes a
column `NOT NULL`, changes a column's type, or adds a `NOT NULL` column without a default.
Constraint and index renames are not flagged.

A contract step is expected to trip it. Check that the previous release no longer uses what the
migration removes, say so in the pull request, and add the **`migration-contract`** label: the check
then reports the statements as warnings and passes. The reviewer confirms the claim before merging.
