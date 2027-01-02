---
sidebar_position: 6.7
---

# Operators and channels

A **legal channel** (`pdp`, `sdi`, `ksef`, `chorus-pro`, `pt-at`, …) is a small, closed idea: which
transmission model a country's law recognises. Which **company** a user can actually connect to for
that channel is a different, open-ended question - ten French "plateformes agréées" are not ten
channels, they are ten **operators** all implementing the same `pdp` channel, told apart only by
their own `baseUrl` and credentials. Neither `transports/channel-policy/` (does a country mandate a
channel) nor `transports/transport-registry.ts` (which channel this codebase actually talks to)
answers "which operator" - the **operator catalogue**
(`backend/src/modules/documents/operators/`) is that missing layer.

This page covers two things added together (issue #526): the operator catalogue itself, and a
transport's own declaration of the credential fields its connect form needs. That second part is a
related but separate scope addition folded into the same change, replacing a second, hand-maintained
copy of the same shape that used to live only in the frontend.

## The operator catalogue

One file per **operator**, `operators/data/<id>.json`, discovered the same auto-discovery way
`channel-policy/` and `b2g-routing/` discover per-country files, but keyed on operator id instead,
since an operator is not naturally one country's own. Each entry:

```ts
interface OperatorFact {
  id: string;                    // unique, lowercase, kebab-case: must match the file's own name
  name: string;                  // display name
  provenance: PolicyProvenance;  // "this named entity exists, at this domain, as described"
  offerings: OperatorOffering[]; // never empty, see below
  notes?: string;
}

interface OperatorOffering {
  legalChannel: string;      // "pdp" | "sdi" | "ksef" | "chorus-pro" | "pt-at" | "peppol" | ... (not a closed enum)
  countries: string[];       // ISO 3166-1 alpha-2: where THIS offering is registered/relevant
  transportId?: string;      // a transport-registry.ts id, only once this codebase has actually wired one
  baseUrl?: { sandbox?: string; production?: string }; // only for a multi-operator transport, see below
  capabilities: { emit: boolean; receive: boolean; lifecycleStatuses: boolean; eReporting: boolean };
  sandbox: { available: boolean; notes?: string };
  provenance: PolicyProvenance;  // this OFFERING's own claim, independent of the entity's
  notes?: string;
}
```

**One operator, many offerings.** An operator is a single business entity that can implement more
than one legal channel, in more than one country, at once: A-Cube is an Italian SdI intermediary
*and* a Peppol access point; Billit is a French PDP operator *and* a Belgian Peppol access point.
Each offering carries its own `countries`, `transportId`, `capabilities` and, importantly, its own
`provenance`: the same operator can be `legal` (sourced, checked) on one offering and `unverified`
on another, since each claim was researched independently. The entity's own top-level `provenance`
is a narrower claim than either, "this named operator exists, as described", never a summary of its
offerings.

`capabilities.emit: false` means the offering cannot deliver: it is not listed on the Channels screen,
and a connection relying on it does not satisfy a mandate. Billit's French offering is in that case.
Its transport deposits through `/v1/peppol/sendxml`, which
[Billit documents](https://docs.billit.be/docs/apis-supported-for-pa-france) as unusable for the
French network. Its Belgian Peppol offering emits, and a French company that already connected Billit
sees a warning on the Channels screen and is refused at send time for mandated invoices.

**Provenance is mandatory**, the same discipline every sibling catalogue enforces at load time
(`assertValidOperatorFact` in `operators/schema.ts`): `kind: 'legal'` needs a verbatim `sourceText`
and a `sourceCheckedAt` date; `kind: 'unverified'` needs a `resolutionNote` saying what would settle
it. There is no third option, and a fact with none fails to load.

### Adding an operator

1. Pick a lowercase, kebab-case `id`. It must match the file's own name, `data/<id>.json`.
2. Write the entity's own `provenance`: does this named operator genuinely exist, at the domain
   you're about to cite.
3. Add one `OperatorOffering` per legal channel it implements, each sourced on its own: read the
   operator's own site or docs (or, when this codebase has actually proven an integration live,
   that proof) rather than assuming a claim researched for one channel carries over to another.
4. Set `transportId` only once `transports/transport-registry.ts` actually has a transport wired
   for that offering. An offering this codebase does not talk to yet is still worth cataloguing,
   with `transportId` simply omitted.
5. Set `baseUrl` only when the offering is reached through a **generic, multi-operator** transport
   (today: only `pdp`, see the disambiguation rule below). An offering with its own dedicated
   transport id (`acube`, `billit`, `iopole`, `invopop`, `chorus-pro`, `ksef`, `sdi`) needs none.
6. Restart the backend (or the test suite). There is no array to register the new file in.

### Resolving a company's connection back to an operator

`OperatorCatalog.resolveForTransportConfig` (`operators/registry.ts`) answers "which operator did
this company actually connect to", server-side, for `GET /api/company/channels`'s own
`operatorId` field:

- A transport with exactly **one** catalogued offering resolves unconditionally, without ever
  reading the company's own `config`. The common case costs nothing extra.
- A transport with **more than one** offering (only ever `pdp` today, since every other credentialed
  operator has its own dedicated transport id) matches the connected `baseUrl` against each
  candidate's own `sandbox`/`production` host. No match resolves to `null`, never a guess.
- Multiple offerings of the **same** operator sharing one transport id are deduped rather than
  treated as ambiguous: connecting once grants every one of that operator's capabilities on that
  transport at once. Real disambiguation-by-`baseUrl` is reserved for genuinely **distinct**
  operators sharing a transport id.

### The API

- `GET /api/documents/operators` (optional `?channel=<legalChannel>`) - every operator, or narrowed
  to one legal channel; a channel-filtered entry's own `offerings` are trimmed to just that channel.
- `GET /api/documents/transports` - each transport's shape, now also carrying its
  `credentialFields` (below).
- `GET /api/company/channels` - each connected channel's row now also carries `operatorId: string |
  null`, resolved as described above. A `GET` never decrypts more of `config` than resolving that id
  genuinely requires.

## A transport's own credential fields

Before this, the exact form fields a channel's connect screen collects were hard-coded,
independently, in the frontend's own `PROVIDER_FIELDS` map (`channels.settings.tsx`): a second copy
of the same shape each transport's own credential parser already encoded, free to drift from it
silently. `DocumentTransport` (`transports/transport-registry.ts`) now carries that declaration
itself:

```ts
interface CredentialFieldDescriptor {
  key: string;                          // the key this field is stored under in the encrypted config blob
  kind: 'text' | 'secret';              // UI masking only: "secret" never echoes the stored value back
  valueType: 'string' | 'number' | 'boolean';
  required: boolean;                    // mirrors the parser's own refusal on a missing value
  placeholder?: string;
  labelKey: string;                     // an i18n key, never a hardcoded label
  learnedByBackend?: boolean;           // see below
}
```

A transport declares `credentialFields` alongside `parseCredentials`, the **same** function its own
`preflight()`/`send()` already calls to turn a resolved config into typed credentials, wired onto the
registry entry only so it can be checked, never called from anywhere else.

**Checked at boot, not just at review time.** `validateTransportCredentialFields`
(`transport-registry.ts`), run right after `buildTransportRegistry` assembles the real registry
(`documents-core.module.ts`), builds a synthetic, fully-populated dummy config from each transport's
own declared fields and runs the real parser against it. It throws, crashing boot, the same
discipline `descriptors/lifecycle.ts#validateLifecycle` already holds, if the parser reads a key
`credentialFields` never declared (too narrow), or the declaration lists a key the parser never
reads (too wide). A declaration and its parser can never drift apart silently again.

**`learnedByBackend: true`** marks a field the parser reads from `config` but that a human never
types: populated by the backend itself after the platform's own reply (for example `sdi-pec`'s
`sdiReplyAddress`, learned from SdI's first response). It still has to be declared, so the boot
check can confirm the parser's read of it is accounted for, but a connect form should never render
an input for it.

**Building a connect form**: read `credentialFields` from `GET /api/documents/transports` per
provider id, build that provider's form fields from it, skip any field carrying `learnedByBackend`,
and never hard-code a second copy. The backend is the single source of truth for what a connect
form collects.

## Declarative reporting (`eReporting`)

`capabilities.eReporting` says an offering can discharge a country's post-send declaration duty on
the seller's behalf, not that it can deliver an invoice. The two are independent: a French operator
can emit invoices and also declare B2C data, while an email transport emits but declares nothing.

The country file names the LEGAL channel, never the operator (format, catalog API and the
`DeclarationProvider` contract: [Declarations](./declarations.md)). France's two provider `reporting`
facts carry `providerId: "fr-pa"`, registered by `reporting/providers/fr-pa-declaration-provider.ts`. That
provider:

1. reads the company's active channel rows (`ChannelCredentialsService.listCompanyChannels`);
2. keeps the first one whose operator offering has `capabilities.eReporting` for the company's own
   country;
3. resolves that transport id in `EReportingAdapterRegistry` and delegates.

One adapter per platform API, not one declaration provider per vendor. An adapter implements
(`reporting/ereporting-adapter.ts`):

```ts
interface EReportingAdapter {
  readonly transportId: string;
  readonly unsupportedReason?: string;
  declareTransaction(companyId: string, invoice: DeclaredInvoice): Promise<DeclarationResult>;
  declarePayment(companyId: string, payment: DeclaredPayment): Promise<DeclarationResult>;
  syncCompanyProfile?(companyId: string, profile: { vatRegime: string; vatOnDebits: boolean }): Promise<void>;
}
```

`syncCompanyProfile` is optional: it tells the platform the VAT facts its own declaration schedule
depends on. A declaration provider exposes the same operation as an optional
`syncCompanyProfile(companyId)` (`reporting/declaration-provider.ts`), so a change to the company's
answers is pushed as soon as the settings are saved (`reporting/profile-sync.ts`) instead of waiting
for the next declaration; the provider also syncs before each declaration as a safety net. A
connected offering that declares e-reporting but has no registered adapter is a named
`ChannelNotConnectedError`, journaled `report:blocked`; it is never silently skipped, and it never
falls back to a different operator the company did not connect. Adding a platform is one catalogue
flag plus one adapter.

An adapter registered with `unsupportedReason` (`reporting/providers/unsupported-ereporting-adapter.ts`)
stands for a platform whose e-reporting API cannot be confirmed from its public documentation. Its
catalogue flag stays `false`; when it is the only connected candidate, the provider journals
`report:blocked` with that reason instead of the generic "no connected operator" one. If another
connected operator can declare, that one is used.

The first adapter is `reporting/providers/superpdp-ereporting-adapter.ts`, built on the published
SuperPDP OpenAPI routes `POST /v1.beta/b2c_transactions`, `POST /v1.beta/b2c_payments` and
`PATCH /v1.beta/companies`. A SuperPDP declaration returns the platform's own record id, so its
`DeclarationResult.referenceKind` is `platform`, never `authority`. Its live round-trip is gated by `SUPERPDP_LIVE` (see
[Live testing](./live-testing.md)); the unit spec checks the published wire shapes only.

A retried declaration is not recorded twice. Every declaration carries a stable `external_id` (the
document id plus `TLB1` or `TPS1` for a sale, the document id for an international invoice, the payment
id for a payment). The platform leaves a known key out of its answer, so the record is read back from
the list route and journaled; a record not found, or in `error`, is not journaled. A payment status
(`POST /v1.beta/invoice_events`) has no such key: the invoice's events are read before every send. An
event that is certainly this payment's is journaled without sending again. In case of doubt (an
identical payment not yet journaled, two matching events, an event with no received amount, or with one
lacking its amount, rate or date) nothing is sent, and the declaration ends `report:failed` with a reason
starting with "To check". One duplicate stays possible: the platform records the event only after the
request timed out and after the retry has read the list.

A B2C transaction is declared as `TLB1` (goods) or `TPS1` (services). There is no category for a mixed
invoice (`TMA1` is the VAT margin scheme, DGFiP rule G1.68), so it is sent as two declarations in one
request, each with its own amounts per VAT rate, and the journaled reference lists both record ids. A
category amounting to zero (a free delivery line) is not sent, and an invoice whose services amount to
zero has no payment to declare. A B2C payment declares the services part only, as `TPS1`. No official
rule splits a partial payment of a mixed invoice: the amount received at each rate is prorated by the
services share of that rate.

Billit has no dedicated e-reporting route: it reports what it stores.
`reporting/providers/billit-ereporting-adapter.ts` saves a B2C income order (`POST /v1/orders`, the
customer a private person who is not VAT liable), resolves the order of a payment by its number
(`GET /v1/orders?$filter=OrderNumber eq '...'`) and records it (`POST /v1/orders/{orderID}/payments`).
The journaled reference is Billit's order id (and, for a payment, that id plus the payment id), with
`referenceKind` `platform`. The reporting cycle is set in the Billit interface, so the adapter has no
`syncCompanyProfile`, and a credit note is blocked because no order shape for it is documented. Its
live round-trip is gated by `BILLIT_LIVE` and needs a sandbox company with France e-reporting
activated.

Every Billit write (the Peppol deposit, the B2C order, the payment) carries an `Idempotency-Key`
derived from the document or the payment, with `Idempotency-Version: 2`
([Billit](https://docs.billit.be/docs/idempotency-v2.md)). A `409` is not read as a success, since
Billit also answers it while a request is still being processed:

- a B2C order is searched by number before every attempt and again after a `409`; found once, its id
  is adopted;
- a Peppol deposit or a payment ends "to verify" and is not retried.

A Peppol deposit or a payment also ends "to verify", unretried, when Billit may have received it: a
connection cut after sending, an unreadable answer, a redirect or a `5xx`. A `4xx` other than `409`,
and a request that never left (connection or TLS failure), are retried as before. Billit documents
that a key is stored only after a success, so a refused request can be sent again once corrected.

Billit announces it will keep keys for two days. A payment sent again by hand after that is not
protected, because no route reads the payments of an order back. Billit's documentation does not say
that the key applies to `/v1/peppol/sendxml` or to the payment route, and no sandbox run has confirmed
it: on those two routes the key is unverified, and the protection rests on not retrying.

Iopole (Invoicerr does not support Iopole e-reporting yet) and Invopop (e-reporting runs through a per-company
reporting workflow and GOBL documents carrying the Flow 10 add-on, which this build does not
configure) are registered with an `unsupportedReason`: a company connected to either gets a
`report:blocked` naming it, never a guessed endpoint.

`reporting/providers/ereporting-contract.spec.ts` replays one document against every adapter and
asserts the same journal shape: a non-empty `platform` reference for those that deliver, a blocked
declaration with a reason for those that cannot.



- [Adding a country](./adding-a-country.md) - the same per-file, provenance-first discipline, one
  axis over (country, not operator).
- [E-Invoicing Credentials Guide](./credentials-guide.md) - how to actually obtain the values a
  transport's `credentialFields` ask for, platform by platform.
