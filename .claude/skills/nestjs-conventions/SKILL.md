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

## Input

**2. Every body and query field is validated at runtime before it is used.** This API has **no global
`ValidationPipe`** and DTOs are erased at runtime: the type of `dto.quantity` proves nothing. Check in
the service (or with a zod `safeParse` there) and throw `BadRequestException`.
Example: `assertValidDuration` in `modules/time-tracking/time-entries.service.ts`.

**3. Write to Prisma field by field. Never spread a body into `data`.** Why: a spread lets the caller
set `companyId` or any other column.

```ts
// Bad:  prisma.article.create({ data: { ...dto, companyId } })
// Good: prisma.article.create({ data: { companyId, name: dto.name, type: dto.type ?? ItemType.SERVICE } })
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

**7. No network call, queue enqueue or PDF rendering inside a transaction.** Do it before or after.
Why: it holds a pooled connection and row locks while a third party is slow.

**8. Uniqueness is a database constraint; map Prisma's `P2002` to `ConflictException`.** A "does it
exist?" query first lets two concurrent requests both pass.

**9. No query per item in a loop.** Use `include`, `select` or `where: { id: { in: ids } }`. A list
endpoint that can grow is paginated.

## HTTP

**10. Errors are Nest exceptions, never a success body.** Why: a `200 { message }` is read as data by
the frontend and by API clients.

```ts
// Bad:  if (!article) return { message: 'Not found' }
// Good: if (!article) throw new NotFoundException('Article not found')
```

**11. A `@Post()` that creates nothing declares `@HttpCode(200)`.** The default is 201.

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
rule 5). Reuse the dispatcher's `jobId` mechanism to avoid duplicate enqueues.

**18. Every outbound `fetch` has a timeout** (`signal: AbortSignal.timeout(ms)`). A URL that a user
can influence goes through `assertPublicOutboundUrl` / the helpers in `utils/outbound-url.ts` (SSRF).

**19. Read numbers and booleans from the environment with `utils/read-int-env.ts` and
`utils/read-bool-env.ts`**, not `parseInt(process.env.X)` or a truthiness test (`"false"` is truthy).

**20. Log with `logger` from `logger/logger.service.ts` (`category`, `details`) for events a company
must be able to see**; Nest's `Logger` for process-level messages. Never put a secret in the message.

## Tests

**21. A behaviour change comes with a colocated `*.spec.ts`.** For a tenant-scoped write, assert that
`companyId` is in the `where`. Mock Prisma at `@/prisma/prisma.service`
(`modules/articles/articles.service.spec.ts`); test concurrency and constraints against real Postgres.

Verify with `npm run build` (not `tsc --noEmit`); lint and tests run in CI.
