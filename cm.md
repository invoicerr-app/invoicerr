Confirmed on `dev` (2b296ae1), reading the code.

**Root cause:** `searchClients` (`clients.service.ts`) uses Prisma `contains` without `mode: "insensitive"`, and Postgres `LIKE` is case-sensitive.

**Fix:** add the mode. The document reference search already lowercases the label and the query (`document-reference.provider.ts`), so it is not affected by this cause.
