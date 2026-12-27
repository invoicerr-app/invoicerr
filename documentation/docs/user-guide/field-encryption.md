---
sidebar_position: 0.75
---

# Database Field Encryption

Invoicerr can encrypt personal and commercial fields inside the database, so that a stolen database dump,
backup or read replica is unusable on its own. The key that protects those fields is held by OVHcloud KMS
(OKMS) and never leaves it.

:::warning[What it protects, and what it does not]
It protects a stolen database dump or backup. It does not protect a compromised server, an administrator
who holds the key, or data already sent by email or e-invoicing.
:::

The running server decrypts fields to serve requests, render PDFs and send e-invoices, so anyone who
controls the running process can read the data through it. What this feature removes is the readable copy
sitting in every dump, backup, replica and leaked `DATABASE_URL`.

:::info[Current state]
Two groups of fields are encrypted when you enable the switch: the **company bank details** (IBAN and BIC)
and the **client contacts** (first name, last name, email and phone). The other groups (client names and
addresses, company contact details, document content, user identity) are still stored in clear text and
will be migrated in later releases.

Copies of these values outside their own columns are not covered: an IBAN or a contact written inside a
document's content, a generated PDF or XML file, or the payload of a webhook you configured.

There is no command that decrypts the database again. Read [Disabling](#disabling) before you enable.
:::

## Encryption is never forced

With none of the variables below set, Invoicerr runs exactly as before: data in clear text, no KMS call,
no error. `FIELD_ENCRYPTION_ENABLED` is the only switch. Setting the KMS variables without it does nothing.

## How it works

- Each field is encrypted with AES-256-GCM and a fresh random IV. The ciphertext is bound to its table,
  column and row (`Model.column.id` as additional authenticated data): a value copied to another row or
  column fails to decrypt instead of showing someone else's data.
- Stored values look like `v1.<keyId>.<iv>.<ciphertext>.<tag>`. The key id makes rotation possible without
  touching every row at once.
- Envelope encryption: the data keys are stored in your configuration, wrapped (encrypted) by a service key
  in OKMS. At boot, Invoicerr asks OKMS to unwrap them over mutual TLS and keeps them in memory only. There
  is no KMS call per request, and the keys are wiped from memory on shutdown.
- Fields that must be found by exact value (an email at sign-in, for example) also get a blind index: an
  HMAC-SHA256 of the normalised value (trimmed, lower case, inner spaces collapsed), computed with a
  separate key. The index is scoped by company, so two companies can hold the same customer email. The
  exception is a user's sign-in email: one account can belong to several companies, so its index is shared
  by the whole instance and stays unique.
- Encrypted fields cannot be sorted or searched by partial text in SQL. Once a field that lists sort on is
  migrated, they sort it in memory. Bank details are neither sorted nor searched. Searching clients by part
  of a contact value decrypts that company's contacts in memory, so it slows down as the contact list grows.

## Variables

| Variable | Required when enabled | Description |
| --- | --- | --- |
| `FIELD_ENCRYPTION_ENABLED` | | `true` to enable. Default `false`. Any value other than `true` or `false` refuses to start. |
| `OKMS_ENDPOINT` | Yes | Your OKMS REST base URL including the KMS id, for example `https://eu-west-rbx.okms.ovh.net/api/<okms-id>`. Must be `https://`. |
| `OKMS_SERVICE_KEY_ID` | Yes | Id of the OKMS service key that wraps the data keys. |
| `OKMS_CERT_PATH` | Yes | Path to the client certificate (PEM) used for mutual TLS with OKMS. |
| `OKMS_KEY_PATH` | Yes | Path to that certificate's private key (PEM). |
| `OKMS_TIMEOUT_MS` | No | Timeout of each OKMS request, in milliseconds. Default `5000`. Each unwrap is tried 3 times. |
| `FIELD_KEYS` | Yes | Comma-separated list of `keyId:wrappedKey`, for example `k2:<wrapped>,k1:<wrapped>`. Key ids use letters, digits, `_` and `-`, at most 32 characters. Keep old keys listed until every row is re-encrypted. |
| `FIELD_KEY_CURRENT` | Yes | Key id used for new writes. Must appear in `FIELD_KEYS`, otherwise the application refuses to start. |
| `BLIND_INDEX_KEY` | Yes | Wrapped key for the blind indexes. Independent from the data keys, so rotating a data key never forces a reindex. |
| `ALLOW_PLAINTEXT_READ` | No | `true` only during the migration window of an existing instance: plaintext values are still accepted on read while the backfill runs. Logged as a warning at every boot. |
| `FIELD_ENCRYPTION_FORCE_PLAINTEXT` | No | `true` lets the application start with encryption disabled even though encrypted values are stored. See [Disabling](#disabling). |

Keep the certificate and key files out of the image and out of version control, for example as Docker or
Kubernetes secrets mounted read-only.

## Refusal rules

| Situation | Result |
| --- | --- |
| Nothing set | Starts in clear text, no KMS call. |
| Enabled, a variable missing or invalid | Refuses to start and lists every problem at once. |
| Enabled, OKMS unreachable or refusing the certificate | Refuses to start after the retries, naming the key that failed. |
| Enabled, OKMS unreachable after boot | No effect: the keys are already in memory. |
| Enabled, stored values use a key id missing from `FIELD_KEYS` | Refuses to start and names the missing key ids. |
| Enabled without `ALLOW_PLAINTEXT_READ` while clear text is stored in an encrypted column | Refuses to start and gives the number of values per table. |
| Disabled while encrypted values are stored | Refuses to start, unless `FIELD_ENCRYPTION_FORCE_PLAINTEXT=true`. |

Writing plaintext while encryption is configured is the one outcome the application never accepts: a
service that does not start is noticed and fixed in minutes, a silent plaintext write is found months
later.

## Enabling

1. In the OVHcloud Control Panel, create an OKMS in the region of your choice, a service key of type
   symmetric, and an access certificate for Invoicerr. Grant that certificate the right to use the service
   key.
2. Generate the data keys and the blind index key as OKMS data keys of 256 bits under that service key
   (`POST /v1/servicekey/<id>/datakey` with `{"name": "...", "size": 256}`), and keep only the wrapped
   `key` value of each answer. Discard the plaintext part.
3. Store the wrapped values in `FIELD_KEYS` and `BLIND_INDEX_KEY`, keep a copy somewhere other than the
   server, set the variables above, and restart. The boot log says how many data keys were loaded and
   which one is current.

### On an existing instance

:::warning[Upgrading with encryption already enabled]
A release that encrypts a new group finds that group's values still in clear text, and refuses to start
on them. Stop every API and worker process before you upgrade: a process of the previous version still
running would read the newly encrypted values as plain text. Then set `ALLOW_PLAINTEXT_READ=true`, start
the new version, and remove the variable once the backfill has finished.
:::

When a group of fields is migrated in a later release, the path is the same for each group:

1. Deploy the new version with encryption still disabled. Nothing changes.
2. Take a backup and keep the wrapped keys somewhere other than the server.
3. Stop every API and worker process, then start them all with encryption enabled and
   `ALLOW_PLAINTEXT_READ=true`. Do not use a rolling update: a process still running without encryption
   cannot read the values the others encrypt, and fails on them. Existing plaintext is still readable, every
   new write is encrypted.
4. The backfill starts by itself, in the API and in the worker, and runs while the application serves. An
   interrupted run resumes at the next restart.
5. Once the log says `No plaintext bank detail is left` and `No plaintext client contact is left`, remove `ALLOW_PLAINTEXT_READ` and restart. If it
   reports skipped or failed rows instead, keep the variable and restart to run it again.

Dumps and backups taken before step 4 still contain clear text. Delete or protect them accordingly.

## Rotating keys

**Data key.** Two restarts, so that no running process meets a key it does not have.

1. Generate a new wrapped data key, add it to `FIELD_KEYS` (for example `k3:<wrapped>,k2:...`), keep
   `FIELD_KEY_CURRENT` as it is, and restart every API and worker process.
2. Once they all run with the new list, point `FIELD_KEY_CURRENT` at the new key and restart them all
   again. New writes use the new key, existing rows stay readable with the old one, and the background
   re-encryption started at boot moves them to the new key while the application serves.

**Removing the old key.** When that second restart has finished, restart once more and read the boot log.
`No stored value uses data key(s) k2` means no row needs it. `Data key(s) k2 still encrypt stored values`
means keep it. Keep an old key for as long as you keep backups written with it: a restored backup cannot be
read without it. The application refuses to start, and names the key, when a stored value uses a key id
that `FIELD_KEYS` does not list.

**Service key (KEK) in OKMS.** Rotating the service key in OKMS re-wraps nothing by itself. Unwrap each
data key with the old service key and wrap it again with the new one through the OKMS API, replace the
values in `FIELD_KEYS` and `BLIND_INDEX_KEY`, update `OKMS_SERVICE_KEY_ID` and restart. Stored rows are not
touched, since the data keys themselves do not change.

**Blind index key.** This one is not an online operation. Every index value depends on it, so changing it
without reindexing makes every exact lookup return nothing: sign-in by email stops finding accounts, and
nothing errors. It needs a planned window with old and new indexes side by side and a full reindex. Do not
change `BLIND_INDEX_KEY` on its own.

**Access certificate.** OKMS certificates expire. Create the new certificate in OKMS before the old one
expires, grant it the same rights, replace the files at `OKMS_CERT_PATH` and `OKMS_KEY_PATH`, and restart.
A running instance keeps working with an expired certificate, since it only talks to OKMS at boot, but its
next restart will fail. Monitor the expiry date.

## Backup and restore

- **With encryption enabled**, a backup contains ciphertext. Restoring it needs the same wrapped keys and
  access to the OKMS service key. Test a restore into a throwaway instance with your real KMS setup before
  you rely on it.
- **Without KMS access**, encrypted data cannot be read, by anyone, including you. This is key custody, not
  a defect: losing both the wrapped keys and the OKMS service key means the encrypted fields are gone.
  Keep a copy of the wrapped keys outside the server, and make sure more than one person can reach the OKMS
  account.
- **With encryption disabled**, backups are clear text, so protect the backup files themselves, for example
  with the encryption described in [Instance File Backup](./backups.md) and your database backup tool.

## Disabling

Setting `FIELD_ENCRYPTION_ENABLED=false` on a database that holds encrypted values would serve ciphertext
as if it were data. The application therefore refuses to start in that case. To leave encryption for good,
decrypt every value first, then set `FIELD_ENCRYPTION_FORCE_PLAINTEXT=true` together with
`FIELD_ENCRYPTION_ENABLED=false`. That switch skips the check entirely: use it only once you are certain no
encrypted value is left.

Since no command decrypts the database yet, leaving encryption also empties client contacts, which have to
be typed again. For the bank details it means setting
`FIELD_ENCRYPTION_FORCE_PLAINTEXT=true` and typing each company's IBAN and BIC again straight away: until
then they read as empty, and documents issued meanwhile carry no bank details. Saving the company settings
in that state overwrites the encrypted value with what the form holds.

## For developers

The layer lives in `backend/src/lib/field-encryption/` and imports nothing from Prisma, so the persistence
integration can change without touching the cryptography.

- `config.ts` parses and validates the variables above.
- `okms-client.ts` unwraps data keys over mutual TLS, with a per-request timeout and retries on network
  errors and 5xx answers only.
- `field-cipher.ts` is the envelope (`encrypt`, `decrypt`, `needsRotation`, `reEncrypt`) and the blind index
  (`blindIndex` with `companyIndexScope` or `globalIndexScope`).
- `boot.ts` applies the refusal rules from `main.ts` and `worker.ts`, holds the cipher returned by
  `getFieldCipher()`, and lists the encrypted columns in `ENCRYPTED_COLUMNS`. Add each migrated column
  there so that disabling encryption is refused while it holds ciphertext.
