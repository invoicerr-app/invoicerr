---
sidebar_position: 6.8
sidebar_label: Declarations
---

# Declarations: developer guide

A declaration is what a seller owes a tax authority about its own operations, independently of how
an invoice reached its buyer: Portugal's invoice communication to the AT, France's e-reporting of
B2C and payment data, an EC sales list, a VAT return. Delivery to the buyer is covered by
[Operators and channels](./operators-and-channels.md); this page covers the declaration side.

This page describes the reporting **obligation format**, the catalog API that reads it, the
contracts a declaration adapter implements, and the document events that fire it. Every country's
`reporting` section is written in this format and every consumer reads it through one catalog
(`reporting/obligation-catalog.ts`). A section without an `obligations` list is refused when the country
file loads.

## When a declaration is enqueued

One hook, `reporting/on-document-event.ts`, is called by every document event that can make a
declaration due. It never throws: the event has already happened.

| Event | Called from | Fires obligations whose trigger is |
| --- | --- | --- |
| `issued` | the invoice "validate" action, once the invoice is numbered and locked without being sent | `issued` |
| `sent` | `actions/async-send.ts`, after delivery and the "sent" write | `issued`, `sent` |
| `payment` | the invoice "record-payment" action, after the payment row is written | `payment` |

A `period-end` obligation is never fired by a document event.

For each event the hook takes the seller country's provider-discharged obligations with a matching
trigger, classifies each against the operation (`classify.ts`), and enqueues the first one that
covers it. When none covers it but one could not be decided (no client type, no company size
category), it journals `report:blocked` with the reason instead of declaring on a guess.

At boot, each `report:blocked` entry on a document issued before the obligation starts gets a
`report:not-required` entry beside it (`mark-pre-obligation-blocked.ts`). The journal is append-only:
the blocked entry stays.

A `sent` event also fires `issued` obligations, because a document sent straight from draft is
issued by that send. A document validated first and sent later therefore fires the same obligation
twice. The runner (`reporting-runner.ts`) declares it once: before declaring, it looks for an
authority result already journaled for that document and provider, and skips the job if one exists.
That check does not apply to a provider that also has a `payment` obligation on the same document
type, because its invoice and payment results share status codes; such a provider's document
obligations are triggered by `sent` only.

## Retrying or marking a declaration as done

A declaration is one journal subject: document, provider and, for a payment, the payment id.
`reporting/subject-state.ts` says which row a person can still act on: the newest `report:blocked`,
`report:failed` or `report:retried` of a subject that has no provider answer, `report:not-required`
or `report:marked-done`.

`reporting/declaration-actions.service.ts` serves both actions (owners and admins):

| Endpoint | Journals | Then |
| --- | --- | --- |
| `POST /api/documents/declarations/:id/retry` | `report:retried` | queues the job again |
| `POST /api/documents/declarations/:id/mark-done` | `report:marked-done` | sends nothing |

Both rows keep the person in `rawPayload.actor`. Nothing is rewritten.

- Each retry has a number, stored in the `attempt` column and part of the unique key, so a second
  failure adds its own row with its own reason. Two concurrent requests take the same number and only
  one is accepted.
- A retry replaces the finished job BullMQ keeps under the same job id. Both actions are refused while
  a job is waiting, delayed or running.
- Retry is refused for a cancelled payment, and both actions for a settled subject.
- For an imported invoice the server requires `alreadyDeclared` in the retry body, and otherwise
  answers 400 `DECLARATION_ANSWER_REQUIRED`. With `true`, the subject is marked done.
- The runner sends nothing for a subject marked done.

## Vocabulary

| Term | Meaning |
| --- | --- |
| Obligation | One legal duty to tell an authority something. Identified by its `id`, unique within its country file. |
| Kind | `data` (per-document data, such as Portugal's invoice communication), `summary` (a recapitulative statement, such as an EC sales list) or `return` (a tax return). |
| Trigger | What makes it due: a document event (`issued`, `sent`, `payment`) or the end of a period (`period-end`). |
| Scope | The document types it covers and, optionally, the transaction slices (B2B domestic, B2C, international, payments) with their buyer conditions. |
| Seller conditions | Answers from the company profile the seller must match for the obligation to bind at all. |
| Applicability window | A dated window (`from` inclusive, `until` exclusive), optionally conditioned on the company profile. France's e-reporting starts on different dates for different company sizes. |
| Legal basis | Where the duty comes from, with its own provenance and the validity dates of the cited text. |
| Timing | Either a deadline in days after the trigger, or the period a declaration covers (`month`, `quarter`, `year`). |
| Channel | One way to discharge the obligation. An obligation may list several equivalent channels. |

## Channels

Each channel says who discharges it and what one discharge covers.

| `dischargedBy` | Meaning |
| --- | --- |
| `transport` | The delivery channel carries the data to the authority as a legal side effect of sending the document (France's accredited platform for a B2B-domestic invoice, CGI art. 289 E). Nothing is enqueued for it. |
| `provider` | A declaration provider the app calls itself (`reporting/declaration-provider.ts`), such as Portugal's `pt-at`. |
| `export` | The app produces a file that the user files with the authority. |
| `manual` | The user files it themselves; the app only records that it is owed. |

`unit` is `document` (one discharge per document) or `period` (one discharge covers a whole period).

## Format

```json
{
  "id": "pt-at:invoice",
  "authority": { "countryCode": "PT" },
  "kind": "data",
  "trigger": "sent",
  "scope": { "documentTypes": ["invoice"] },
  "legalBasis": {
    "provenance": { "kind": "legal", "sourceText": "...", "sourceCheckedAt": "2026-11-13" }
  },
  "channels": [{ "dischargedBy": "provider", "id": "pt-at", "unit": "document" }]
}
```

Optional fields: `authority.name`, `scope.transactions`, `sellerConditions`, `applicability`,
`legalBasis.validFrom` and `validUntil`, `timing`, `timingNote` (free text, never parsed) and `notes`.

`timing` is exactly one of `deadline` or `period`. A per-document deadline is either
`{ "daysAfterTrigger": 8 }` or a day of a later month, `{ "monthsAfterTrigger": 1, "dayOfMonth": 7 }`
for "by the 7th of the following month". `dayOfMonth` runs from 1 to 28 so every month has that day.
`reporting/periods.ts#declarationDueDate` turns a deadline and the trigger date into the due date, in
UTC calendar days, and answers nothing for a period obligation. Portugal's two obligations carry the
7th-of-next-month deadline.

A `deadline` may carry `timing.exceptions`, other deadlines for the operations they name:

```json
{
  "deadline": { "daysAfterTrigger": 12 },
  "exceptions": [
    {
      "when": { "buyerTaxUnion": "EU" },
      "deadline": { "monthsAfterTrigger": 1, "dayOfMonth": 15 },
      "provenance": { "kind": "legal", "sourceText": "...", "sourceCheckedAt": "2026-12-22" }
    }
  ]
}
```

`when` names `buyerTaxUnion` (`EU` or `GCC`), `onlyLineNature` (`goods` or `service`, holds only
when every line is of that nature), or both, and then both must hold. The first matching exception
wins. An unknown fact never matches, which leaves the default deadline. Each exception requires its
own `provenance`, and `exceptions` cannot be combined with `period`.

A channel may carry `platformId` when two channels are the same legal entity seen from two registries:
France's accredited platform (PA) is both the `pdp` transport, for a B2B-domestic invoice, and the
`fr-pa` declaration provider, for B2C, international and payment data. Both channels carry
`"platformId": "fr-pa"`, so the settings card shows one platform with all its moments. It is display
data only: nothing at send time reads it.

`reporting/obligation-v2.ts` validates every obligation at load. Each rule refuses with a named
error whose message names the file and the obligation:

- `id` present and unique in its file; `authority.countryCode` an uppercase ISO 3166-1 alpha-2 code;
- `kind`, `trigger`, every document type, transaction category, discharger, unit and period from its
  closed list;
- no empty list anywhere (document types, transactions, profile conditions, windows, channels), and
  no document type or channel listed twice; a `platformId`, when present, is not empty;
- every date a real `YYYY-MM-DD` date, and every end after its start;
- a provenance on the legal basis and on each window (`legal` with its source text and check date,
  or `unverified` with a resolution note);
- `timing` holds exactly one of `deadline` or `period`, and a deadline has one of the two forms above;
- `timing.exceptions`, when present, is a non-empty list, goes with a `deadline` and never with a
  `period`, and each entry has a known `when` condition, a valid `deadline` and a `provenance`;
- a `period` channel needs `timing.period`, and a `period-end` trigger accepts only `period` channels.

## Catalog API

`reporting/obligation-catalog.ts` exposes `ReportingObligationCatalogV2`, built once from the composed
country catalog (`defaultReportingObligationCatalogV2`). Every section is validated at that
moment, so a malformed file fails at boot with a named error, never at the first send. A country is
declared at most once. Lookups never fall back: a country with no file, or no country code, has no
obligation.

| Query | Answers | Read by |
| --- | --- | --- |
| `countries()` | The countries that have a reporting section, in load order | `list-declarations.ts` |
| `obligationsFor(country)` | Every obligation of a country, in file order | `list-declarations.ts`, `profile-sync.ts`, `channels.service.ts` (settings Declarations card) |
| `providerObligationsFor(country, type)` | Obligations covering a document type with a `provider` channel, scoped or not | `on-document-event.ts` |
| `providerChannelId(obligation)` | The id of an obligation's `provider` channel, the id a report job is enqueued under | `on-document-event.ts` |
| `obligation(country, id)` | One obligation by its id | specs only for now |
| `obligationsForProvider(provider, type)` | Every obligation, across countries, a provider discharges for a type | `reporting-runner.ts` |
| `unscopedProviderObligationFor(country, type)` | The first provider obligation with no transaction scope | specs only for now |

`obligation-catalog.spec.ts` pins each query against the shipped country files, and
`channels.service.spec.ts` pins the rows of the settings Declarations card.

## Adapter contracts

A `provider` channel names a `DeclarationProvider` registered in `DeclarationProviderRegistry`
(`reporting/declaration-provider.ts`, wired in `reporting/providers/build-registry.ts`). One provider
per national obligation (`pt-at`, `fr-pa`), never one per vendor:

```ts
interface DeclarationProvider {
  readonly providerId: string;
  declare(companyId: string, invoice: DeclaredInvoice): Promise<DeclarationResult>;
  declarePayment?(companyId: string, payment: DeclaredPayment): Promise<DeclarationResult>;
  syncCompanyProfile?(companyId: string): Promise<void>;
}
```

- `DeclaredInvoice` and `DeclaredPayment` are built once (`build-declared-invoice.ts`,
  `reporting-runner.ts`) from the computed totals. A provider never recomputes a figure.
- `declarePayment` is optional. When a country asks for payment data and the provider cannot declare
  it, the runner journals `report:blocked`; it never treats the payment as declared.
- `ChannelNotConnectedError` means no usable credentials: journaled `report:blocked`, never retried.
  Any other error propagates, so the queue retries it before `report:failed` is journaled.
- The registry wraps every method with the demo-mode guard, optional ones included.

A declaration returns a `DeclarationResult`: the authority event, plus a required, non-empty
`authorityId` and its `referenceKind`. The runner refuses an empty `authorityId` or an unknown kind
before journaling anything (`reporting-runner.ts`).

| `referenceKind` | Who minted `authorityId` |
| --- | --- |
| `authority` (default when absent) | The tax administration itself (NAV, myDATA). |
| `platform` | An intermediary's own record id; the platform transmits to the administration later. |
| `synthesized` | This code, because the authority returns none. Portugal's AT reports `synthesized`: never show it as the administration's confirmation number. |

When several operators can carry the same legal channel, the provider resolves the company's connected
operator and delegates to an `EReportingAdapter` (`reporting/ereporting-adapter.ts`), one per platform
API, keyed by transport id. See
[Operators and channels](./operators-and-channels.md#declarative-reporting-ereporting) for that
resolution and the SuperPDP adapter.

## Buyer establishment

`BuyerEstablishment` (`country-identifiers/schema.ts`) is where the buyer is established, seen from the
seller: `DOMESTIC`, `OTHER_UNION_MEMBER` (another member of the seller's tax union, such as the EU) or
`NON_UNION` (a known foreign buyer outside it, such as an export buyer). Country identifier rules use it
to say which identifiers a document must print. Before `NON_UNION` existed, an export buyer had no
establishment at all and no rule could name it. A buyer with no country still has none, and a rule
that names an establishment never matches it.

The reporting scope keeps its own, coarser `buyerEstablishment` (`domestic` or `foreign`,
`reporting/schema.ts`): a declaration slice only needs to know whether the buyer is in the seller's
country.

## Period declarations

A `summary` obligation with a channel `{ "dischargedBy": "export", "unit": "period" }` and a `period`
timing may carry an `aggregation` block. It is data: the code reads it and applies no country rule.

```json
"aggregation": {
  "groupBy": ["buyerVatId", "buyerCountryCode", "supplyKind"],
  "amountField": "net",
  "currency": "EUR",
  "rounding": { "to": "major", "method": "half-up" },
  "due": { "monthsAfterPeriodEnd": 1, "dayOfMonth": 25 }
}
```

`reporting/obligation-v2.ts` refuses, with a named error, an `aggregation` on a non-summary obligation
or without a period export channel, an empty, unknown or repeated `groupBy` key, an unknown
`amountField`, a currency that is not three uppercase letters, an unknown rounding, a negative or
fractional `monthsAfterPeriodEnd` and a `dayOfMonth` outside 1 to 28.

The code lives in `reporting/period/`:

| File | Role |
| --- | --- |
| `period-calendar.ts` | Period keys (`YYYY-MM`, `YYYY-Qn`, `YYYY`), bounds and due date, in UTC |
| `aggregate.ts` | Groups the documents of a period by the declared keys and sums the declared amount, credit notes negative, rounding once per row |
| `export-format.ts` | The `PeriodExportFormat` seam and its registry, keyed by export channel id |
| `generic-csv-format.ts` | The `generic-csv` format |
| `period-status.ts` | The status, computed from the calendar and the stored export |
| `period-declarations.ts` | List, export and mark filed, against an injected store and loaders |
| `load-period-sources.ts`, `period-declarations.persistence.ts`, `period-declarations.service.ts` | Prisma loading and storage, and the wiring |

A document counts in the period of its issue date. A document whose currency differs from the
aggregation currency is `undetermined` with its reason, unless a converted amount was frozen at
issue; the export is refused while any document is undetermined.

### Status

Only `exported` and `filed` are stored, one `PeriodDeclaration` row per export version
(`companyId`, `obligationId`, `periodKey`, `version`), with a `sourceHash`. Everything else is
computed when listing: `due` and `overdue` from the due date, and `changed` when the hash of the
documents now in the period differs from the latest version's. There is no scheduled job.

### Adding an export format

Implement `PeriodExportFormat` (`id`, `build(input)`), where `input` carries the aggregated rows, the
period, the obligation metadata and the declaring company (name, legal identifier, profile values), and return `{ filename, mimeType, content }` or throw
`PeriodExportRefusedError` with the reason. Register it in `period-export-formats.ts` under the
channel id that obligations name. An obligation whose channel id has no registered format is refused
with `UnknownPeriodExportFormatError`.

### API

| Route | Role |
| --- | --- |
| `GET /api/documents/declarations/periods` | Recent periods with status, version and undetermined documents |
| `POST /api/documents/declarations/periods/export` | Records a new version and returns the file; the version is in `X-Period-Version` |
| `POST /api/documents/declarations/periods/filed` | Marks the latest version as filed |

Export and mark filed are for owners and admins.

## Payments on imported invoices

An imported invoice's payment may already have been declared elsewhere. The invoice's
`record-payment` handler, which every way of recording a payment goes through, asks
`wouldDeclarePayment` before writing anything: when an obligation covers the payment and
`params.alreadyDeclared` is absent, it answers 400 `DECLARATION_ANSWER_REQUIRED` and records nothing.
With `true`, the hook journals `report:not-required` under the payment and enqueues nothing. With
`false`, the payment is declared as usual. The parameter is ignored on any other invoice. It is not in
the action's declared `params`, so the generic dialog does not show it: the frontend asks only after
the refusal (`lib/declaration-question.ts`).

A payment checkout cannot reach this case: it is only offered on a `sent` invoice.

