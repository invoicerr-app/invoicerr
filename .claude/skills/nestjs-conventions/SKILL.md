---
name: nestjs-conventions
description: NestJS conventions of this repository (NestJS 12, Prisma 7 on Postgres, BullMQ, zod 4, Vitest). Load it before writing, changing or reviewing any file under backend/src - controllers, services, modules, DTOs, Prisma queries, queue jobs, outbound calls.
---

# NestJS conventions

`CLAUDE.md` wins over this file. Read its "Backend layering", "Prisma / migrations", "Nest wiring"
and "Conventions" sections first (`Controller → Service → Prisma`, `@ActiveCompany()`, guards, no
`import type` on injected classes, Biome): they are not repeated here.

These rules apply to the code you write or touch. Older code breaks some of them; do not copy it, and
do not rewrite it in an unrelated pull request.

Paths below are relative to `backend/src`.

## Files

**1. A new file stays under 300 lines; a file already over 300 does not grow.** Split by
responsibility: one service per concern, pure functions (mapping, rules, schemas) beside it, DTOs in
their own file. Why: a 1,000-line service cannot be reviewed or tested in parts. Not checked by CI on
the backend: the reviewer checks it.
Specs (`*.spec.ts`) are exempt, as on the frontend.

## Input

**2. Every body and query field is validated at runtime before it is used.** This API has **no global
`ValidationPipe`** and DTOs are erased at runtime: the type of `dto.quantity` proves nothing. Check by
hand, in the service or in a parse function beside the DTO, and throw `BadRequestException`.
Examples: `assertValidDuration` in `modules/time-tracking/time-entries.service.ts`,
`parseListDocumentsQuery` in `modules/documents/dto/list-documents.dto.ts`.

**3. Write to Prisma field by field. Never spread a body into `data`.** Why: a spread lets the caller
set `companyId` or any other column.

```ts
// Bad:  prisma.article.update({ where: { id }, data: { ...dto } }) // the body can carry companyId
// Good: prisma.article.update({ where: { id, companyId }, data: { name: dto.name ?? existing.name } })
```

**4. In a partial update, separate "absent" from "cleared":** `dto.x !== undefined ? dto.x : existing.x`
for a nullable column. `??` turns an explicit `null` into "keep". For a non-nullable column, refuse
`null` with a 400. Path and query values are strings: convert and check them.

## Data access

**5. A write carries its conditions in its own `where`, tenant included.** A prior `findFirst` is not
a lock: the row can change before the write.

```ts
// Bad
await prisma.timeEntry.update({ where: { id }, data })
// Good
const { count } = await prisma.timeEntry.updateMany({ where: { id, companyId, invoiceId: null }, data })
if (count === 0) throw new ConflictException('This time entry has just been billed.')
```

**6. Writes that must succeed together use `prisma.$transaction`, and every query inside uses `tx`.**
A query on `prisma` inside the callback runs outside the transaction.

**7. No network call, queue enqueue or PDF rendering inside a transaction.** Fetch and render before it;
enqueue jobs and send webhooks or emails only after it commits. Why: it holds a pooled connection and
row locks while a third party is slow, and a job enqueued earlier can run before the row exists, or
for a write that was rolled back.

**8. Uniqueness is a database constraint; map Prisma's `P2002` to `ConflictException`.** A "does it
exist?" query first lets two concurrent requests both pass. In a job, treat it as "already done"
instead. Inside a `$transaction`, catch it outside the callback: Postgres has already aborted the
transaction.

**9. No query per item in a loop.** Use `include`, `select` or `where: { id: { in: ids } }`. A list
endpoint that can grow is paginated.

## HTTP

**10. Errors are Nest exceptions, never a success body.** Why: a `200 { message }` is read as data by
the frontend and by API clients.

```ts
// Bad:  if (!article) return { message: 'Not found' }
// Good: if (!article) throw new NotFoundException('Article not found')
```

**11. A new `@Post()` that creates nothing declares `@HttpCode(200)`.** The default is 201; changing it on an existing route changes the API contract.

**12. Static routes are declared before `:id` routes** (`low-stock` in
`modules/articles/articles.controller.ts`). The same applies to controller order in a module
(`modules/clients/clients.module.ts`).

**13. Never return a secret column.** `select` what the response needs, or map the row, for any model
holding credentials, tokens or password hashes.

Authorization metadata on each route (`@Roles`, `@RequiresScope`, `@Public`) is enforced by
`guards/route-authorization.spec.ts`; the reviewer checks that the chosen role and scope are right.

## Modules and providers

**14. List a provider in one module, export it, import that module.** Listing the same class in two
`providers` arrays creates two instances with separate state.

**15. No `forwardRef` and no `@Global()` feature module.** Break a cycle by moving the shared part to
a third module.

**16. No request data in a provider field, and no `Scope.REQUEST`.** Providers are singletons shared
by every company. Pass `companyId` as an argument; ambient context goes through
`lib/request-context.ts`.

## Jobs, calls, configuration

**17. A queue job can run twice: make the handler idempotent** (check state, or guard the write as in
rule 5). Enqueue under a deterministic `jobId` without `:` (`buildDocumentActionJobId`), and call
`clearTerminalJob` first if a finished job may be run again (both in `modules/documents/queue/`).

**18. Every outbound `fetch` has a timeout** (`signal: AbortSignal.timeout(ms)`). For a URL a user can
influence, call `assertPublicOutboundUrl` (`utils/outbound-url.ts`) before each request, then pass its
result to `fetch` as `dispatcher: pinnedDispatcher(resolved)`, with `redirect: 'manual'`. Checking
without pinning leaves DNS rebinding open. For a bare host (SMTP), use `assertPublicOutboundHost`.

**19. Read a positive integer with `readIntEnv(name, fallback)` (`utils/read-int-env.ts`) and an on/off
flag with `isEnvFlagOn(env, name)` (`utils/read-bool-env.ts`)**, not `parseInt(process.env.X)` or a
truthiness test (`"false"` is truthy). `readIntEnv` replaces `0`, negatives and decimals with the
fallback: if `0` is valid, parse it explicitly.

**20. Log with `logger` from `logger/logger.service.ts` (`category`, `details`) for events a company
must be able to see**; Nest's `Logger` for process-level messages. Never put a secret in the message.
Outside an authenticated HTTP request (job, sweep, `@Public()` webhook), wrap the work in
`runWithCompanyId(companyId, …)` from `lib/request-context.ts`; otherwise the row has no company and
nobody there sees it.

## Tests

**21. A behaviour change comes with a colocated `*.spec.ts`.** For a tenant-scoped write, assert that
`companyId` is in the `where`. Mock Prisma at `@/prisma/prisma.service`
(`modules/articles/articles.service.spec.ts`); test concurrency and constraints against real Postgres.

Verify with `npm run build` (not `tsc --noEmit`); lint and tests run in CI.
