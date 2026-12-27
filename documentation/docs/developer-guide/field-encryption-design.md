---
sidebar_position: 20
---

# Field Encryption: Design and Migration Plan

This page is the engineering design behind [Database Field Encryption](../user-guide/field-encryption.md).
The user guide describes what an operator configures. This page describes which columns are encrypted, how
the persistence layer applies the cipher, how an existing instance is migrated one group of columns at a
time, and how the hosted deployment wires OVHcloud KMS (OKMS).

:::info[Current state]
The cipher, the OKMS client, the configuration contract and the boot refusal rules are shipped in
`backend/src/lib/field-encryption/`. Group 1 (`Company.iban`, `Company.bic`) is shipped: codec in
`backend/src/modules/company/company-codec.ts`, backfill and data key rotation in
`company-bank-backfill.ts`. Group 2 (client contacts) is shipped: `client-contact-codec.ts` and
`client-contact-backfill.ts` in `backend/src/modules/clients/contacts/`. Groups 3 to 6 are the plan, not
shipped behaviour.
:::

## Threat model

| Threat | In scope | Why |
| --- | --- | --- |
| A database dump, backup, read replica or leaked `DATABASE_URL` | Yes | The dump holds ciphertext only. The keys live in OKMS and in the memory of the running process. |
| A log archive | Yes, by redaction | Log redaction strips emails, tokens and payloads from every sink, and ciphertext in a log is unreadable. |
| A compromised running server or an administrator holding the keys | No | The process decrypts to serve requests, render PDFs and send e-invoices. |
| Uploaded documents and generated PDFs | No | Object storage, protected by the storage provider's encryption at rest and by the backup encryption key. |
| Data already sent by email or e-invoicing | No | It has left the instance. |

## Building blocks already shipped

- **Envelope.** AES-256-GCM per value, fresh 96-bit IV, additional authenticated data `Model.column.id`.
  Stored as `v1.<keyId>.<iv>.<ct>.<tag>` in base64url. `needsRotation` and `reEncrypt` move a value to the
  current key.
- **Keys.** Data keys and the blind index key are OKMS data keys of 256 bits, stored wrapped in the
  configuration and unwrapped once at boot over mutual TLS. No KMS call per request.
- **Blind index.** HMAC-SHA256 of the normalised value (NFKC, trimmed, inner whitespace collapsed, lower
  case) under its own key, scoped `companyId:Model.column`. `User.email` alone uses the instance-wide scope
  `global:User.email`.
- **Refusal rules.** Enabled with an incomplete configuration or an unreachable KMS refuses to start.
  Disabled while ciphertext is stored refuses to start unless `FIELD_ENCRYPTION_FORCE_PLAINTEXT=true`.

## Column inventory

Columns are migrated in groups. A group ships in one release with its schema change, its persistence
mapping, its backfill and its tests. The order puts the most sensitive and least queried data first.

| Group | Model and columns | Lookup needs | Blind index |
| --- | --- | --- | --- |
| 1. Bank details | `Company.iban`, `Company.bic` | None: read and written as a whole | No |
| 2. Client contacts | `ClientContact.firstName`, `lastName`, `email`, `phone` | Exact email match when a document is sent to a known contact | `ClientContact.email`, company scope |
| 3. Client identity | `Client.name`, `description`, `address`, `addressLine2`, `postalCode`, `city`, `state` | Client list sorted and filtered by name | No; sorting and partial search move to memory, see below |
| 4. Company identity | `Company.email`, `phone`, `address`, `addressLine2`, `state` | None beyond reading the company | No |
| 5. Document content | Personal keys inside `DocumentInstance.data` (client snapshot, free text lines, notes) | Search inside documents | No; see "Documents" |
| 6. User identity | `User.firstname`, `lastname`, `name`, `email` | Sign-in by email, unique email per instance | `User.email`, global scope, unique |

Kept in clear on purpose: country codes, currencies, amounts, dates, statuses, document numbers, every
foreign key, and every identifier a JSON path filter reads (`clientId`, `origin.entity`, `origin.id`).
Encrypting them would remove no personal data and would break the queries that drive lists and
reconciliation.

`Client.country` and `Company.country` stay in clear: per-country rules are resolved from them on every
document action.

## Persistence integration

### One codec layer, no Prisma middleware

The cipher is applied in one place per model: a codec that maps a stored row to a domain value and back.

- **Write.** `encrypt(value, { model, column, id })`. The row id must be known before the write, so creates
  generate the `cuid` in the application instead of relying on the database default.
- **Read.** `decrypt(stored, location)`. A value that is not ciphertext is accepted only while
  `isPlaintextReadAllowed()` is true, otherwise it is an error: plaintext must never be served silently once
  a group is migrated.
- **Blind index.** Written in the same statement as the encrypted value, in a companion column
  `<column>Idx`.

Prisma's `$extends` query extensions are not used: they are removed in favour of codecs in the next Prisma
major version, and an extension applies to every query, including raw SQL paths it cannot see. Until the
codec API is stable, each group's codec is a plain module (`<model>-codec.ts`) called by that model's
repository functions. When Prisma codecs are available, the same module becomes the codec with no change to
the cipher.

### Queries that change

| Today | After migration |
| --- | --- |
| `where: { email }` on a contact | `where: { companyId, emailIdx: blindIndex(email, companyIndexScope(...)) }` |
| `orderBy: { name }` on clients | The company's clients are read, decrypted and sorted in memory, then paged. Sorting one database page alone would give a wrong order across pages. The cost grows with the size of one company's client book, never with the instance. |
| `contains` on client names | Filtering in memory over the company's clients. A company with a very large client book keeps working, more slowly; no partial-text index is planned. |
| Sign-in by `User.email` | The authentication adapter looks up `emailIdx` with the global scope. This needs the adapter's user lookup to go through the codec, which is the reason user identity is the last group. |

### Unique constraints

- `User.email @unique` is replaced by `@@unique([emailIdx])` on the global index.
- Company scoped uniqueness uses `@@unique([companyId, <column>Idx])`. Two companies can then hold the same
  customer email, each under its own scope.

### Documents

`DocumentInstance.data` is a JSON document whose shape depends on the document type. It is never encrypted
as a whole: lists filter on its structural keys. Each document type declares which of its keys hold personal
data. Those keys are encrypted as individual values inside the JSON, with the AAD
`DocumentInstance.data.<key>.<id>`. Full text search inside documents (`string_contains` on `data`) then only
matches clear keys such as the document number; searching by client name goes through the client, not the
document.

A validated invoice is immutable for legal reasons. Encrypting it changes the stored bytes, not its content:
the legal archive keeps the rendered artifacts and their hashes, which are computed from the decrypted
content and are not affected.

## Migration of an existing instance

Each group follows the same five steps. The operator side is in the user guide; this is the engineering
side.

1. **Expand.** A Prisma migration adds the blind index columns, nullable, and no constraint yet. Existing
   columns are kept as they are: ciphertext is stored in the same `String` column, so no data copy is needed.
2. **Dual read.** The release reads ciphertext and, with `ALLOW_PLAINTEXT_READ=true`, plaintext. Every write
   from this release on is encrypted when encryption is enabled.
3. **Backfill.** A resumable background job walks the group in batches of a few hundred rows by id, encrypts
   each plaintext value, writes its index, and records its progress in a job row so a restart resumes where
   it stopped. It is idempotent: a value that is already ciphertext is skipped.
4. **Contract.** Once the backfill reports zero plaintext rows, a later migration adds the unique
   constraints on the index columns, and the group is added to `ENCRYPTED_COLUMNS` so that disabling
   encryption is refused while it holds ciphertext.
5. **Close the window.** The operator removes `ALLOW_PLAINTEXT_READ`. From then on a plaintext value is a
   read error.

Group 1 is simpler than these steps, because it needs no blind index and no constraint: it has no schema
migration, joins `ENCRYPTED_COLUMNS` in the release that starts encrypting it, and its backfill keeps no job
row. It walks the `Company` table, which is small, at every boot and skips what is already current.

Group 2 adds its `ClientContact.emailIdx` column and no unique constraint: two contacts may share an email.
Its backfill also keeps no job row and rescans at each boot. It joins `ENCRYPTED_COLUMNS` in the release
that starts encrypting it, so there is no separate contract step. Searching clients by a part of a contact
value decrypts that company's contacts and filters them in memory.

The same background job handles data key rotation: it selects rows whose `ciphertextKeyId` differs from
`FIELD_KEY_CURRENT` and calls `reEncrypt`. Rotation therefore ships with group 1, not later.

An instance that never enables encryption runs steps 1 and 2 as no-ops: the companion columns stay empty and
the backfill never starts.

## Hosted deployment: OVHcloud KMS

The infrastructure repository already declares one OKMS per environment with two symmetric service keys
(`credentials` and `backup`), both protected against deletion, and not yet used by the application. The
wiring for field encryption:

- **A dedicated service key, `fields`.** Field data keys are wrapped by their own service key, so revoking
  or rotating the key that protects backups or credentials never touches the database fields, and an access
  certificate can be granted one key and nothing else.
- **An access certificate per environment**, granted encrypt and decrypt on `fields` only, mounted read only
  into the API and worker pods from a SOPS encrypted secret. Its expiry is monitored, since the next restart
  after expiry refuses to start.
- **Wrapped keys** (`FIELD_KEYS`, `BLIND_INDEX_KEY`) are generated once through the OKMS data key endpoint
  and stored in the same SOPS secret. The plaintext half of each answer is discarded.
- **Beta and demo** keep encryption disabled until group 1 ships, so the first enabled environment is the
  one where the backfill is exercised end to end.

## Testing strategy

- Unit tests per codec: a round trip, AAD rejection when a value is moved to another row or column, and the
  plaintext window on and off.
- One integration test per group against a real Postgres: after the backfill, `SELECT` on the group's
  columns returns only values starting with `v1.`, and every existing read path returns the same domain
  values as before.
- Sign-in test with group 6: the same email in two companies' contacts, and a user signing in with it.
- Restore test: a dump restored with the keys reads back; the same dump without OKMS access refuses to
  start with encryption enabled.

## Acceptance criteria and where each is met

| Criterion | Met by |
| --- | --- |
| Disabled behaves exactly as today, no KMS call | Shipped: boot rules |
| A dump shows no readable personal data | Each group's integration test, all six groups |
| The same customer email in two companies, sign-in still works | Groups 2 and 6 |
| Ciphertext moved to another row or column is rejected | Shipped in the cipher; repeated per codec |
| Data key rotation re-encrypts in the background without downtime | Background job, shipped with group 1 |
| A restore without KMS access fails loudly and is documented | Shipped: boot rules and the user guide |
