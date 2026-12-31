---
sidebar_position: 6
---

# Adding a country

The `documents` module (`backend/src/modules/documents/`) never asks "what country is this?" in
business code — no `if (country === 'FR')` anywhere in a controller, a service, or an action
handler. Instead, about ten small, independent mechanisms each answer one narrow question about a
country, as **data**: ONE JSON file per country (`countries/data/<cc>.json`), one optional section
per mechanism, discovered and loaded automatically at boot. Adding a country means adding a file,
almost never a line of code.

This page has the same two-part shape as every [country's own page](./country-support/index.md):
**Part 1** is for anyone who has never opened this codebase before — read it if you just want to
understand what "a country is data" actually means. **Part 2** is the step-by-step reference for
actually writing the file — read it when you're the one adding France's neighbour. For the
generated *result* — what each of the five covered countries currently gets, read live from these
same files — see the [country compliance matrix](./country-support/index.md); that page is rebuilt
from the files this guide tells you how to write, every time the docs are built, so it can never
say something these files don't.

If you already know which country you want and would rather start from it than from the mechanism,
the [country directory](./countries/index.md) has a page per country — what its e-invoicing system
is called, who runs it, which format family it uses, and which of the files below that country
would need. Around a hundred of those countries have no file here at all; their page says so on
the first line.

If you know a rule is missing or wrong but are not going to write the file yourself, open the
[country rule form](https://github.com/invoicerr-app/invoicerr/issues/new?template=country_rule.yml)
instead. It asks for the country, the section of its file, the rule in plain words, and the source
in the shape `provenance` expects (legal reference, quoted text in the original language, URL, date
read, date in force), so the request can become a JSON entry without a second round of research.

For adding a new *kind of document* (an invoice, a quote, something else entirely) rather than a
new country, see [Adding a document type](./adding-a-document-type.md) instead — the two are
deliberately independent axes; see the [overview](./extending-invoicerr.md) for how they fit
together.

## Part 1 — In plain words

**A country, in this app, is one text file - not a piece of code.** If you open
`backend/src/modules/documents/countries/data/`, you'll find files named `fr.json`, `de.json`,
`it.json`, and so on - one per country, nothing more. Each one is a plain list of facts about that
one country, grouped into named sections: "can a French company send an invoice by email? yes."
"Does Poland require a specific numbered format? yes, and here's the rule." Nobody writes a
special case in the actual program for France or Poland - the program is *identical* for every
country; only these fact-files differ. Adding a new country means writing one more file like the
others, in the same folder, and - for almost all of what it needs - nothing else at all: no line
of code, no table to edit, no button to press. The app itself notices the new file the next time
it starts (an "auto-discovery" list, not a maintained one).

**Every fact carries proof, or admits it has none.** Next to almost every fact in these files there
is a little note saying where it comes from: either an exact quote from an actual law, with the
date someone checked it — or, just as honestly, a note that says "nobody has checked this against
the real law yet, and here is exactly what would need to be checked." The app is built so that a
fact can *never* silently be neither — you cannot write a rule that just says "yes" with no
explanation of where "yes" comes from. A country whose file is almost entirely "not yet checked" is
not a bad or embarrassing file; it is an honest one, and it is exactly as valid and exactly as
usable as a fully-researched one.

**When you try to do something the app doesn't allow, it always tells you exactly why — one of
four different reasons, never a vague "no".** Depending on what's wrong, you'll be told: "your
country's law doesn't allow this at all" (a genuine legal block), "not right now — this document
isn't in the right state for that action yet" (e.g. you can't re-edit an invoice as a draft once
it's been sent), "this app hasn't actually built that feature yet for your case" (an honest gap,
not a bug), or "something you typed doesn't fit what's expected" (a plain data-entry problem).
These four reasons are checked in a fixed order, every single time, whether you clicked a button
on the screen or a robot sent the same request directly — so the screen never promises something
the server actually refuses.

**You never have to remember to "update the database" by hand.** For most of these fact-files, the
database is just a live mirror of them — every time the app (or its background worker) starts up,
it quietly checks whether its own database still matches what the files say, and corrects it if it
doesn't. You edit a file, you restart the app, and it's in sync. There is no separate manual step to
forget.

## Part 2 — The details

### Provenance is mandatory, not decoration

Every fact — a rule, a route, a rate, a mention — carries a `provenance` field that is either:

- `{ "kind": "legal", "sourceText": "...", "sourceCheckedAt": "yyyy-mm-dd" }` — an exact quote
  from a primary (or clearly official) source, and the date it was checked against that source;
  or
- `{ "kind": "unverified", "resolutionNote": "..." }` — a plain statement of what would have to
  be checked, and against which text/authority, to turn this into a `legal` entry.

There is no third option, and no silent default. Every section's own schema enforces this at
**load time** (`assertValidProvenance` and its per-section siblings, all called from ONE place -
`countries/data/all.ts`, the single composed loader every country's merged file goes through): a
JSON file with no `provenance`, or a `legal` claim with no `sourceText`, fails to load - which for
the `policy`/`b2gRouting`/etc. sections means **the whole backend fails to boot**, and for tests
it means every vitest run fails immediately. This is deliberate: a rule without a citation must
never be one accidental commit away from looking exactly like a rule that has one.

`unverified` is an honest, first-class state — not a lesser one. A country file made entirely of
well-written `unverified` entries, each naming exactly what research would settle it, is a *good*
file: it tells the next person precisely where to start. Compare Portugal's own `policy` section
in `countries/data/pt.json` (3 of its 23 rules sourced to a real legal citation today, the rest
honestly `unverified`, each with a specific resolution note) to France's `correctionRoutes`
section's `CREDIT_NOTE` route (a `legal` entry quoting BOFiP directly). Both are equally valid
shapes for this format; they just represent different amounts of finished research.

Absence is a *refusal*, never a default. A country with no `policy` section in its
`countries/data/xx.json` file doesn't get "reasonable defaults" - every document action is
blocked for it, loudly, naming the missing section (`country-policy.ts`'s own "no permissive
fallback, no silent gap" rule). A country with no `b2gRouting` section gets an honest "no B2G rule
declared for XX", never a silent fallback to a generic B2B channel. If you ship a `correctionRoutes`
section (whose schema requires all eleven routes to be present, most of them `unverified`) that is
*sparse* rather than *absent*, that sparseness must be spelled out fact-by-fact, never implied by a
missing key.

### The mechanisms — a map

Each is independent: none of them read each other's files, and a country can have some without
having others. Of the five countries this product covers today (FR, DE, IT, PL, PT), none has a
file in every single mechanism — see the [country compliance matrix](./country-support/index.md) for exactly which ones
are still open per country, and each country's own "Not yet configured" callouts for why that's an
honest gap rather than a guess.

Every mechanism below is one optional top-level key in `countries/data/<cc>.json` - there is no
separate directory or file to open any more; the "Section" column names the exact key.

| Mechanism | Section | Answers | Mirrored to a DB table? |
| --- | --- | --- | --- |
| Document-action policy | `policy` | Which document **actions** (send, save-draft, …) a company of this country may run, and under what status restriction. | Yes - auto-corrected on **every boot**, in every environment (see "Boot-time self-correction" below), plus `prisma/seed.ts` on an explicit migrate/seed. |
| B2G routing | `b2gRouting` | When this country is the **government client's** country: which transport + format, which client identifiers/document fields it needs. | Yes - `boot-upsert.ts`, unconditionally re-upserted on **every** backend boot (`OnModuleInit`). |
| Correction routes | `correctionRoutes` | For each of the 11 canonical correction routes (credit note, corrective invoice, cancel-and-replace, …), is it `required`/`allowed`/`forbidden`/`unverified` for this country. | No - read live from the file. |
| Local cancel | `correctionRoutes` (`locallyImplementable` / `restrictedToStatuses` on the `CANCEL_AND_REPLACE` route) | Whether *this app* can actually realize `CANCEL_AND_REPLACE` locally for this country, and from which invoice statuses. Read by `correction-routes/cancel-policy.ts`. | No - read live from the file. |
| Channel policy | `channelPolicy` | For a company **established** in this country: is a given transmission channel merely usual (`suggested`) or legally required from a date (`mandated`)? A `mandated` fact may narrow itself with `scope`: `"parties": "domestic"` binds only an invoice whose buyer is established in the same country, which is what both national mandates shipped today actually say; `"buyerType": ["COMPANY"]` binds only an invoice to a business client, so an invoice to a private client (client type Individual) is outside it; `"seller": { "sizeCategory": ["SME"] }` binds only a seller whose company profile carries one of the listed values. An absent key binds every invoice; an unknown key or value is refused at load. A buyer whose type cannot be read, and a seller that has not declared the attribute, are treated as bound; the seller profile a fact is matched against is the one the settings screen shows, derived values included, so an answer whose `askedWhen` no longer holds is never part of it. | No - read live from the file. |
| Company profile | `companyProfile` | The facts about a seller this country's rules depend on and only the company can declare (France: its size category, whether it is a member of a VAT group, whether it opted for VAT on debits). Each attribute has a `key`, an English `label`, an optional `help`, the `values` it may take and a `provenance`. An attribute is asked only when the company's own values satisfy its `askedWhen`; one whose value follows from a setting the company already made declares `derived` instead of being asked. The company settings show one row per attribute the country declares; the API refuses an attribute or a value the country does not declare, and refuses a value for a derived attribute. | No - read live from the file; the company's values are stored in `Company.reportingProfile`. |
| Tax system | `taxSystem` | What the cross-border tax engine assumes about this country's rate structure (VAT/GST/SALES_TAX/NONE, standard rate). Does **not** cover EU/GCC union membership or a Peppol EAS code - see the maintainer note below, "EU/GCC membership and Peppol EAS live in a reference table, not a country file". | No - read live from the file. |
| Country identifiers | `identifiers` | Which national identifier schemes (SIRET, EIN, VAT number, …) a party of this country must supply, and how a legal identifier is written into an e-invoice (see the maintainer note below, "how a legal identifier is written into an e-invoice"). A scheme with `required: true` must be filled in to save a party of this country, for the party types `requiredFor` names (every type in `appliesTo` when absent). What an issued invoice must carry is `invoiceRequirements`, read from the seller's country. | Yes - auto-corrected on **every boot**, same mechanism as document-action policy (see below), plus `prisma/seed.ts`. |
| Country field overlay | `countryFields` | Adds/modifies/removes a **field** on an existing document type's shape for this country. | No - read live from the file. |
| Localized tax mentions | `localizedMentions` | The exact wording this country's statute prescribes for the invoice mention of a tax situation (`franchise`, `reverseCharge`, `exportGoods`, `intraComm`), each with its `code`, `text` and the quoted `source`. A situation with no entry prints the generic Directive-citing mention. Where the law forbids any reference to the tax, `franchise` alone may declare `omit: true` with its `source`. | No - read live from the file by `tax/tax-engine.ts`. |
| Mandatory mentions | `mentions` | Free-text legal mentions (BG-1) this country requires on invoices, temporal. A mention applies to every invoice unless it sets `sellerMustDeclare` (printed only when the seller's company profile declares one of the listed values for every attribute named; an undeclared attribute does not match) or `deferredFor` (`seller` and `until`: held back, for issue dates before `until`, from a seller whose profile declares a listed value for every attribute of `seller`; an undeclared attribute does not defer). It can also depend on the document: `documentFlag` (a boolean field that must be ticked), `exceptWhenEveryLineCategory` (left off when every line has one of these VAT categories) and `lineValue` (`field`, `vatRates`: one mention per distinct value of that line field at those rates, written `{lineValue}` in the text). `key` names the declaration for a format that writes it as a flag. | No - read live from the file. |
| Content requirements | `contentRequirements` | Whether a specific EN 16931 field (e.g. BT-23) must carry a country-derived value from a date. | No - read live from the file. |
| VAT rate catalog | `vatRates` | The rate **ladder** a user picks from on one invoice line (presentation data, not a tax computation). | No - read live from the file. |
| Archive retention | `retention` | How long a document archived for this country must be kept, and - just as important - **what that duration is counted from** (`origin`: the archiving instant, the issue date, the end of its calendar year, or a safe reading of a financial-year close). A country may declare SEVERAL rules: they are simultaneous obligations, and the effective floor is their maximum, never a choice between them. | No - read live from the file; written onto `DocumentArchive.retentionUntil`/`retentionBasis` when an archive is created. |
| Reporting obligation | `reporting` | The country's declaration duties, as a list of `obligations` in the format described in [Declarations](./declarations.md) (id, authority, kind, trigger, scope, timing, channels). Whether this country requires an invoice's data to reach its tax authority after issuance, independently of how the invoice was delivered - distinct from channel policy, which is about delivery. Each channel says WHO discharges it (`dischargedBy: "provider"`, the app on the seller's behalf; `"transport"`, when the delivery channel already carries the data as a legal side effect - France's accredited platform (PA) for a B2B-domestic invoice; `"export"` or `"manual"`, the user) and the obligation says, optionally, WHICH transactions it covers (`scope.transactions`, e.g. `"b2c"`/`"international"`/`"payments"` - absent means "every transaction", the shape Portugal's own file uses). A `"transport"` channel is never enqueued; a scoped obligation is declared only after the operation is classified against it. | No - read live from the file. |
| VAT national currency | `vatCurrency` | Whether this country's VAT must additionally appear converted into its own national currency when the invoice is issued in another one, and whether the taxable amount must too. | No - read live from the file. |
| Domestic reverse charge | `domesticReverseCharge` | The statutory categories in which the buyer, not the seller, owes the VAT on a purely domestic supply. | No - read live from the file. A line reaches it only where the country field overlay offers `domesticReverseChargeCategory` (Portugal today). |
| Company lookup | `companyLookup` | Which company registry providers autofill a company or client form for this country, in the order they are tried before the worldwide directories, and the i18n key of the note shown with it. See "Company lookup" below. | No - read live from the file by `company-lookup/coverage/registry.ts`. |
| Payment term cap | `paymentTerms` | The longest payment term two businesses may agree on in this country, in days after the issue date: `maxNetDays`, and `maxEndOfMonthDays` for a term counted to the end of the month. Provenance is mandatory. Read by the payment-terms setting (`GET /api/company/payment-terms`) to show a non-blocking warning; a country without the section gets no warning. | No - read live from the file. |
| National e-invoice codes | `einvoiceCodes` | The codes a national format needs where EN 16931 has none: the exemption code of an untaxed line and the rule that selects it (`exemptionCodes`), the code of the seller's tax scheme (`taxRegimeCodes`), and the recipient codes used when the buyer has no delivery code (`recipientCodes`). Provenance is mandatory on every code. Read by the FatturaPA builder; Italy is the only country with the section. | No - read live from the file. |
| Company-law mentions | `companyLaw` | The seller's company-law identity this country requires on its documents: the legal forms a company picks from, the values each form must give (share capital, register court or city, managing directors, …), and the template printed for each mention, in every language a document renders in. See the maintainer note below, "company-law mentions". | No - read live from the file. |
| Client address format | `addressFormat` | What a client's postal code and state have to look like in this country: an anchored `postalCode.pattern`, an `example` and the `subdivisions` codes a state may take. Checked for clients only, never for the company. A country the forms also check needs the same values there: `address-format.spec.ts` in the frontend holds them equal. | No - read live from the file. |
| Address suggestions | `addressSuggestion` | `cityDistrictSuffix`: a pattern, anchored at the end, for what a geocoder appends to a city's name for one of its districts. It is removed from the suggested city. | No - read live from the file. |

A country whose tax territory includes another country lists it in `taxSystem.domesticTerritories`, with its `provenance`: a sale to it is taxed as a domestic sale.

You will rarely need all of these for a new country. A country whose only need is "let the OSS tax
engine compute a destination rate for it" needs *only* the `taxSystem` section - see
`tax/tax-systems/data/all.ts`'s own header for the EU member states added purely for that reason.

### The composed per-country view: how the single file actually works

Issue #603 (owner decision, 2026-10-01) was a six-step migration from one JSON file PER MECHANISM
to **one JSON file per country**: France's own facts used to be spread across all fourteen
catalogs' own `data/fr.json`. They now live in one place, `countries/data/fr.json`, one top-level
key per mechanism (the "Section" column in the table above). The six steps below are kept as the
historical record of how that migration stayed safe at every point - each one shipped with its own
proof that behaviour did not change - not a set of future steps still to do.

**Step 1** added `backend/src/modules/documents/countries/compose.ts` and
`registry.ts`, a read-only view that groups every one of the 14 existing catalogs' already-loaded,
already-validated files by country code into one `ComposedCountryView` object per country, with one
optional field per mechanism: `policy`, `identifiers`, `correctionRoutes`, `vatRates`, `taxSystem`,
`vatCurrency`, `channelPolicy`, `retention`, `mentions`, `localizedMentions`, `reporting`, `domesticReverseCharge`,
`countryFields`, `contentRequirements`, `b2gRouting`, `paymentTerms`.

:::info[Nothing moved yet]
Step 1 reads the existing files through the existing loaders and validators. It does not move a
single `data/<cc>.json`. A section is present on the composed object if and only if that mechanism
already has a file for that country; `compose.spec.ts` proves this with a deep-equality test against
every existing loader, country by country and section by section, plus a pinned coverage matrix so a
mechanism silently gaining or losing a country is a visible, named test failure rather than a silent
diff.
:::

**Step 2** moves `vat-rates/registry.ts`'s default catalog content onto the composed view:
`VatRateCatalog`'s no-argument constructor now reads every country's `vatRates` section from
`defaultComposedCountryCatalog` instead of its own `data/all.ts` directly. The constructor still takes
a plain `CountryVatRatesFile[]` (unchanged signature, so every existing caller and test that passes an
explicit array keeps working exactly as before); only what the DEFAULT argument reads changed. No
import cycle results: `compose.ts` reads the RAW `vat-rates/data/all.ts` loader, never
`vat-rates/registry.ts`, so the dependency stays one-way (`vat-rates/registry.ts` reads
`countries/registry.ts`, which reads `countries/compose.ts`, which reads `vat-rates/data/all.ts`).
`vat-rates/data/all.ts` and its own `data/<cc>.json` files are untouched; this step changes only where
the registry reads from, never the files themselves or any observable behaviour.

**Step 3** repeats the exact same move for `country-fields/registry.ts`: `CountryFieldOverlayCatalog`'s
no-argument constructor now reads every country's `countryFields` section from
`defaultComposedCountryCatalog` instead of its own `data/all.ts` directly. Same unchanged constructor
signature (`CountryFieldOverlayFile[]`), same one-way dependency chain
(`country-fields/registry.ts` reads `countries/registry.ts`, which reads `countries/compose.ts`, which
reads `country-fields/data/all.ts`, never the other way), same "nothing moved, only where the default
reads from changed" scope.

**Step 4** repeats the exact same move for every remaining mechanism WITHOUT a DB mirror, batched
into one pull request (the owner's own call, so the identical change lands in one review instead of
nine): `correction-routes`, `transports/channel-policy`, `tax/tax-systems`, `vat-currency`,
`content-requirements`, `mentions`, `archive/retention`, `reporting`, `domestic-reverse-charge`. Each
catalog's own `registry.ts` gets the same three-line change step 2 and step 3 already proved: a
`<section>FromComposedCatalog()` helper reads `defaultComposedCountryCatalog.get(cc)?.<section>` for
every country the composed view knows, and only the no-argument constructor default is repointed at
it. Same unchanged constructor signature for all nine catalogs (each still takes its own plain
`CountryXFile[]`), same one-way dependency chain (`<catalog>/registry.ts` reads
`countries/registry.ts`, which reads `countries/compose.ts`, which reads `<catalog>/data/all.ts`,
never the other way), same "nothing moved, only where the default reads from changed" scope.
`tax/tax-systems/registry.ts` is the one catalog here with a second constructor parameter
(`vatRateCatalog`, already defaulting to `defaultVatRateCatalog` since step 2); that parameter is
untouched, only the `files` parameter's own default changed. `correction-routes` has no dedicated
`registry.spec.ts`; its no-argument constructor is exercised instead by `correction-routes.spec.ts`
(`resolveCorrectionRoutesForCountry`, which reads `defaultCorrectionRoutesCatalog` directly) and by
`countries/compose.spec.ts`.

**Step 5** repeats the exact same move for the three remaining mechanisms, the ones WITH a DB
mirror: `country-policy`, `country-identifiers`, `b2g-routing`. Every catalog in this module now
reads through the composed view. Each one gets a `<section>FromComposedCatalog()` helper identical
in shape to steps 2-4's, and only the no-argument constructor default is repointed at it, same
unchanged constructor signature, same one-way dependency chain, same "nothing moved, only where the
default reads from changed" scope. The reseed/seed services were deliberately left untouched:
`country-policy/seed.ts`, `country-policy/boot-reseed.ts`, `country-identifiers/boot-reseed.ts`,
`b2g-routing/boot-upsert.ts` and `backend/scripts/release-catalogs.ts` all already read each
catalog's own `defaultXxxCatalog` export (never `data/all.ts` directly), so none of them needed a
change for this step to take effect. A dry run of `catalogs:release` against a fresh local database,
before and after this step, upserts the exact same row counts (204 document-action rules, 16
identifier requirements, 5 B2G routing rules) and an excluded-id, excluded-timestamp dump of all
three mirrored tables diffs empty.

**Step 6** physically relocated the per-country JSON files themselves: the 14 old
`<catalog>/data/<cc>.json` files are gone, replaced by one `countries/data/<cc>.json` per country
(one key per mechanism, exactly the "Section" column in the table above). `countries/data/all.ts`
is now the single loader - one `readdirSync` over `countries/data/`, one call per section to that
section's own, UNCHANGED validator (`assertValidProvenance`, `assertValidVatRateProvenance`, …) -
replacing the 14 independent per-mechanism loaders this page used to describe. Every one of the 14
mechanisms' own `registry.ts` is untouched (steps 2-5 already pointed every one of them at
`defaultComposedCountryCatalog`); each mechanism's own `data/all.ts` is also still there, still
exporting its own `ALL_XXX_FILES` array for the handful of callers that import it directly, but it
now DERIVES that array from `defaultComposedCountryCatalog` instead of reading any file itself -
the validation already happened once, centrally, in `countries/data/all.ts`. Proof this step moved
data and nothing else: the composed view dumped to JSON, before the move (reconstructed from the 14
old files) and after (read from the single new ones), diffs empty; the same `catalogs:release` dry
run step 5 ran, repeated against the post-move code, upserts the identical 204/16/5 row counts, and
the three mirrored tables diff empty again.

Writing a new country's file today means writing exactly ONE file,
`countries/data/<cc>.json`, with one key per mechanism it needs - see "Step by step" below.

### Maintainer note: `domesticInvoiceCurrency`, a currency-of-account rule, not a new mechanism

Issue #558 (Algeria) added one more OPTIONAL fact to `country-policy/schema.ts`'s
`CountryDocumentPolicyFile`, alongside `numberFormats`: `domesticInvoiceCurrency`, for a country whose
law requires an invoice to be issued in its OWN official currency whenever BOTH the seller and the
buyer are established there (a purely domestic operation). Algeria's own Banque d'Algérie règlement
n° 07-01, art. 5, *"Toute facturation ou vente de biens et services sur le territoire douanier
national s'effectue en dinars algériens sauf cas prévus par la réglementation en vigueur,"* is the
first sourced example (the `policy` section of `countries/data/dz.json`).

It is deliberately NOT its own catalog directory: it is one more field on the SAME file every other
document-action rule already lives in, file-only like `numberFormats` (no DB mirror, read at request
time from `registry.ts#domesticInvoiceCurrencyFor`), with the same mandatory provenance every other
fact here carries (`assertValidDomesticInvoiceCurrencyFact`, called at load time, `countries/data/all.ts`).
Absence means "no domestic-currency rule found for this country", never "foreign currency forbidden
by omission", the same "no permissive fallback, no invented block" discipline every fact in this file
already holds; DE/FR/IT/PL/PT simply omit it.

Two consumers read it, both under `country-policy/domestic-currency-issuance.ts`:

- The invoice create form (frontend) calls `GET /api/documents/domestic-invoice-currency?countryCode=`
  to PRESELECT the required currency once the company's own country and the chosen client's country
  turn out to match, a convenience only, never itself a block.
- The "send" preflight (`actions/invoice-actions.ts`) calls `runDomesticInvoiceCurrencyPreflight`,
  which BLOCKS the send outright when the operation is domestic and the invoice's own currency does
  not match. "Domestic" is decided the same way `transports/channel-policy/mandate.ts`'s own
  `isDomestic` already decides it for a channel mandate (an unresolved buyer country is treated as
  domestic, fail-closed), not a second, independently-drifting definition.

The thrown `BadRequestException` carries a stable `code`
(`DOMESTIC_INVOICE_CURRENCY_MISMATCH_CODE`) plus structured `params` (`countryCode`,
`requiredCurrency`, `invoiceCurrency`), never the raw catalog quote: two already-decided product
rules (issues #554, #563) say user-facing text lives in `frontend/src/locales/en/translation.json`,
translated, never a developer-facing message pasted straight into a toast. The frontend
(`use-document-action-runner.ts`) branches on that code and renders its own short, translated message,
resolving the country's DISPLAY name from `countryCode` via `Intl.DisplayNames` (the same convention
`channel-banner.tsx`'s own `countryName` already uses), never the bare ISO code. The exception's own
`message` field stays as a plain, quote-free, date-free English fallback for a non-UI API consumer
only (a script reading the JSON body directly) - it is never shown to a user. A new country adding
this fact needs no frontend change at all: the message is generic over `countryCode`/
`requiredCurrency`.

### Maintainer note: `invoiceValidation`, whether Validate also transmits

Issue #581's owner decision (2026-10-01, revised after the pull request's own review) added another
OPTIONAL fact to `country-policy/schema.ts`'s `CountryDocumentPolicyFile`: `invoiceValidation`, for a
country whose law treats an invoice as not genuinely issued until it has gone through a mandated
channel - so Invoicerr's **Validate** action (which otherwise only assigns the legal number and
locks the record, no transmission) must perform the real send as part of validating, rather than
leaving the invoice numbered-and-locked but not yet lawfully issued.

```json
"invoiceValidation": {
  "transmitsThroughMandatedChannel": true,
  "channelLabel": "the accredited platform (PDP)",
  "provenance": { "kind": "legal", "sourceText": "...", "sourceCheckedAt": "2026-09-24" },
  "notes": "optional free text"
}
```

`transmitsThroughMandatedChannel` is always the literal `true` when present - there is no `false`
shape, the same "presence is the fact, absence is a refusal" discipline `domesticInvoiceCurrency`
above already follows. `channelLabel` is the plain-English name shown verbatim in the Validate
confirmation dialog's alert ("the accredited platform (PDP)", "SdI") - never the bare internal
channel id. `provenance` is mandatory like every other fact here, validated BOTH at load time
(`countries/data/all.ts`) and at seed time (`seed.ts`) even though this fact is file-only and never
mirrored to a DB row - the same belt-and-braces validation `numbering`/`numberFormats` already
have, deliberately stricter than `domesticInvoiceCurrency`'s own load-time-only check above.
Declared today for France (CGI art. 289 bis I) and Italy (D.Lgs. 127/2015 art. 1 comma 6, SdI);
DE/PL/PT/DZ omit it, so Validate stays a plain number-and-lock there.

**This fact alone is not enough to transmit.** `country-policy/invoice-validation-transmission.ts#resolveInvoiceValidationTransmission`
is the single resolver every caller goes through, and it requires BOTH conditions: this fact present
for the invoice's own seller country, AND the operation currently bound by an active channel mandate
(`transports/channel-policy/mandate.ts#activeChannelMandateForOperation` - today's issue date, this
seller, this buyer). A country can plausibly declare one without the other eventually; today's two
declarations happen to also carry an active mandate, which is what makes them transmit in practice.

Two callers share that one resolver, deliberately never a second copy of the decision:

- `actions/invoice-actions.ts`'s own `"validate"` handler - when it resolves `transmits: true`, it
  calls the exact same `performInvoiceSend` function `"send"` itself uses, never a parallel
  implementation that could silently drift from it.
- The same handler's `registerTransmissionPreview('invoice', 'validate', ...)` registration
  (`actions/action-registry.ts`'s own `registerTransmissionPreview`/`resolveTransmissionPreview`,
  mirroring `registerParamsDefaults` exactly) - read by `GET
  /api/documents/:id/actions/:actionId/transmission-preview` (`documents.controller.ts`,
  `documents.service.ts#getActionTransmissionPreview`), which the frontend's lock-confirmation dialog
  (`document-lock-confirm-dialog.tsx`, shared by the list, the detail page and the create dialog, via
  `use-document-types.ts#useActionTransmissionPreview`) fetches the moment it opens, BEFORE the user
  confirms. When it resolves `transmits: true`, the dialog renders a dedicated alert
  (`frontend/src/locales/en/translation.json`'s `documents.form.lockConfirmation.transmits`) naming
  the channel and stating the action cannot be undone - a separate block from the generic "numbering
  and locking are final" warning every locking action already shows. A country or operation that does
  not transmit shows only that generic warning, never the extra alert.
  Until the preview answers, Confirm is disabled and a "checking" line holds the alert's place. The
  preview is asked again on every opening, never served from cache. If it fails, the dialog says it
  could not check, offers a retry, and still lets the user confirm. The preview reads the saved
  record, not unsaved form edits.

A new document type wanting the same "does my own locking action transmit, and should the dialog say
so" behavior registers its own transmission-preview resolver the same way - the mechanism is generic
over any action an `ActionRegistry` declares `actionLocksDocument` for, not invoice- or
validate-specific; only the registration body choosing WHEN to answer `transmits: true` differs per
type.

### Maintainer note: `documentValidationCode`, a company-level validation-code scheme

Issue #603 (audit section 1, row 3 / section 5, row B) replaced four independent `=== 'PT'` /
`!== 'PT'` literals - two in the backend (`actions/atcud-issuance.ts`, `company/company.service.ts`),
two in the frontend (the settings tab, the ATCUD settings screen) - with one more OPTIONAL fact on
`country-policy/schema.ts`'s `CountryDocumentPolicyFile`: `documentValidationCode`.

```json
"documentValidationCode": {
  "scheme": "ATCUD",
  "provenance": { "kind": "legal", "sourceText": "...", "sourceCheckedAt": "2026-09-28" },
  "notes": "optional free text"
}
```

`scheme` is a plain, generic name, never a boolean "requiresAtcud": Portugal's own scheme is the
ATCUD (Decreto-Lei n.º 28/2019, art. 7.º n.º 3; Portaria n.º 195/2020), but the fact names the scheme
rather than assuming it is the only one that will ever exist - another country may one day require
its own code under its own name, and would declare it here with a different `scheme` string, never
by adding a second boolean flag. `provenance` is mandatory like every other fact in this file,
validated both at load time (`countries/data/all.ts`) and at seed time (`seed.ts`) even though this
fact is file-only and never mirrored to a DB row - the same belt-and-braces validation
`invoiceValidation` above already has. Absence means "no validation-code scheme for this country",
the same "no permissive fallback" discipline every fact here holds; every shipped country but
Portugal omits it.

This is deliberately separate from the PER-DOCUMENT-TYPE `numbering` facts the same file already
declares (`requirement: 'atcud-required'`, on "invoice" and "credit-note" for Portugal): those say
WHICH document types carry the code once numbered; `documentValidationCode` only answers whether the
company's country has such a scheme AT ALL - the single, company-level question the four replaced
literals actually asked, read once from `registry.ts#documentValidationCodeFor` instead of four
independent copies of the same country-code comparison:

- `actions/atcud-issuance.ts`'s `ensureAtcudIssuable` (preflight) and `attachAtcudToNumberedDocument`
  (post-numbering) both no-op unless the company's resolved country's fact has `scheme === 'ATCUD'`.
- `company/company.service.ts#declareLastNumberIssued` routes to the Portugal-specific
  `declarePortugalNewSeries` under the same condition, instead of the generic pattern-declaration
  path every other country uses.
- `GET /api/company/info` (`CompanyService#getCompanyInfo`) now returns a computed
  `documentValidationCode` field (`{ scheme: string } | null`) alongside the raw company row, so the
  frontend never re-derives the fact from `country`/`countryCode` itself. Both frontend readers
  (`settings/-[tab].tsx`'s tab visibility, `settings/_components/atcud.settings.tsx`'s own screen
  gate) check `company.documentValidationCode?.scheme === "ATCUD"` against that same field.

A country adding its own validation-code scheme one day needs no frontend change for the PRESENCE
check above (it is generic over the field), but the ATCUD computation itself
(`numbering/atcud.ts`, `actions/atcud-issuance.ts`) stays Portugal-specific code: a second scheme
would still need its own implementation, this fact only lets the gate find it without a new literal.

### Maintainer note: `revenueBasisDefault`, the default revenue basis

A company that has not chosen a revenue basis (Settings > Company > Revenue basis) starts from its
country's `policy.revenueBasisDefault`:

```json
"revenueBasisDefault": {
  "basis": "cashed",
  "reason": "Shown verbatim on the settings screen next to the default.",
  "provenance": { "kind": "legal", "sourceText": "...", "sourceCheckedAt": "YYYY-MM-DD" },
  "notes": "optional free text"
}
```

`basis` is `invoiced` or `cashed`; `reason` must be non-blank; `provenance` goes through the same gate
as every other fact in this file, at load time (`countries/data/all.ts`). A country without the fact
defaults to `invoiced`, the product's behaviour everywhere else, so declare it only where one regime
is both clearly cash-based in law and the most common among the country's freelancers (France's
micro-entrepreneur, Italy's regime forfettario). The company has no regime field, so a default for a
less common regime would be wrong more often than right. Read by
`company/revenue-basis/resolve-revenue-basis.ts` through `registry.ts#revenueBasisDefaultFor`.

### Maintainer note: EU/GCC membership and Peppol EAS live in a reference table, not a country file

Issue #603 (audit section 1, row 1 / section 5, row A) replaced FOUR independent copies of the EU
member state list (`tax/classification.ts`'s `EU_MEMBERS`/`GCC_VAT`, `formats/semantic/build-
semantic-invoice.ts`'s `VAT_PREFIX_TO_PEPPOL_EAS`, `formats/national/fatturapa-provider.ts`'s
`EU_CC`, `ocr-service/local-client.ts`'s `EU_VAT_PREFIXES`) with ONE shared reference table,
`backend/src/modules/documents/tax/tax-unions/data/tax-unions.json`.

:::info[Why this is not a 15th section on the country file]
Every other mechanism in this guide answers a question about one of the countries this product
ships a seller file for (FR/DE/IT/PL/PT/DZ today). EU and GCC membership is different: a French
seller's invoice can name a BUYER established in any of the 27 EU member states, and this product
does not ship a `countries/data/<cc>.json` for the other 26. A per-seller-country section could
never cover that - the fact has to exist for every possible buyer country, independently of which
countries this product ships a seller file for, so it lives in its own standalone, country-blind
table instead.
:::

`tax/tax-unions/schema.ts` and `registry.ts` follow the same discipline as every section above:
load-time validation (`assertValidTaxUnionsFile`), mandatory `provenance` on each of the table's
four aspects (EU membership, GCC membership, Peppol EAS, the OCR upload-screen's own recognition
heuristic), and "no permissive fallback" (a country absent from the table is simply not a union
member and has no Peppol EAS code, never a guessed one). Unlike the per-country mechanisms, there
is one row per country in a SINGLE file, not one file per country - the table is read-only
reference data, not something a country PR adds to.

Three consumers now read `defaultTaxUnionRegistry` instead of keeping their own copy:

- `tax/classification.ts#taxUnionOf` - the cross-border tax engine's own EU/GCC classification.
- `formats/semantic/build-semantic-invoice.ts#peppolEasForVat` - the EN 16931 bridge's Peppol EAS
  lookup for a party's `cbc:EndpointID@schemeID`, keyed by VAT PREFIX (Greece resolves under `EL`,
  never the ISO code `GR` - see the table's own `vatPrefix` field).
- `formats/national/fatturapa-provider.ts#mapNatura` - whether a non-Italian EU buyer gets the
  reverse-charge `Natura` code N6.

`ocr-service/local-client.ts` (outside the `documents/` module entirely) reads
`defaultTaxUnionRegistry.ocrRecognizedPrefixes()` directly for its own VAT-id-shape heuristic - a
product decision, not a legal fact, which is why the table also carries three non-EU/GCC
neighbours (`CH`/`NO`/`GB`) and one non-ISO entry (`XI`, Northern Ireland's own post-Brexit VAT
prefix) purely for that one consumer; each carries a `notes` field explaining why it is there.

A new country being added to the SIX shipped sellers never needs to touch this table: its own
membership and VAT-prefix facts are either already present (every EU/GCC state is) or genuinely
absent (no union membership at all), exactly like every other reference-data fact in this product.
This table only changes when the EU or the GCC itself gains or loses a member, or Peppol publishes
a new EAS code - a rare, well-sourced event, never a per-country-PR concern.

### Maintainer note: how a legal identifier is written into an e-invoice

The EN 16931 builder (`formats/semantic/build-semantic-invoice.ts`) knows nothing about any country's
legal identifier. Three optional fields on an `identifiers` scheme entry tell it what to do with a
party's `LEGAL_ID`:

| Field | Applies to | Effect |
| --- | --- | --- |
| `iso6523Scheme` | The party's own country | The ISO 6523 ICD written as the `schemeID` of the party's legal registration identifier (BT-30, BT-47). France declares `0002` (SIRENE). |
| `electronicAddressScheme` | The seller's country, both parties | Both parties' legal identifiers become their electronic address (BT-34, BT-49) under this ICD, and the seller's is also its party identifier (BT-29). France declares `0225`. |
| `einvoiceReduction` | The seller's country, both parties | `{ "whenDigits": 14, "keepDigits": 9 }` writes a 14-digit value as its first 9 digits: a French SIRET becomes its SIREN. The Chorus Pro Factur-X instance skips it (`legalIdOverride: 'full'`). |

A country that declares none of them gets a bare `cbc:CompanyID` with no `schemeID`, never a guessed
register. `countries/data/all.ts` checks each field at load time (`assertValidEinvoiceFacts`).

A BUYER can be established in a country this product ships no file for. When such a country still
has a well-known ISO 6523 scheme for its legal identifier, it goes in
`country-identifiers/iso6523/legal-id-reference.json` instead: today only the Netherlands (`0106`,
KVK, sourced to the Peppol rule NL-R-003). That table refuses a country that has its own
`countries/data/<cc>.json`: once a country gets a file, its `iso6523Scheme` moves onto its own
`LEGAL_ID` entry.

`formats/country-data-equivalence.spec.ts` pins the bytes every format builds for a seller and a
buyer of each shipped country, the Netherlands and an unresolvable country. A change to these
fields that changes an output shows up there as a named snapshot failure.

:::info[National formats take their country from `b2gRouting`]
FatturaPA and FA(3) need a country of their own, for an address whose country cannot be resolved
and for FA(3)'s seller tax prefix. They read it from the one country whose `b2gRouting.formatSyntax`
names them (`formats/national/format-country.ts`), never from a literal.
:::

### Maintainer note: which identifiers an invoice must print

A scheme's `required` flag answers one question: must a party of this country fill the field in
before it can be saved (the company settings, onboarding, the client wizard and the client CSV
import). `appliesTo` says which party types are offered the field; `requiredFor`, optional, narrows
`required` to some of them, so the others see the field but may leave it empty:

```json
{ "scheme": "LEGAL_ID", "appliesTo": "BOTH", "label": "SIREN / SIRET", "required": true, "requiredFor": ["COMPANY"] }
```

A French or Portuguese private client is offered the SIREN or NIF field and is never required to fill
it in. `countries/data/all.ts` refuses, at load time, a `requiredFor` on a scheme that is not required,
an empty one, or one that names a party type outside `appliesTo` (`assertValidRequiredFor`). The
resolved list is stored in the `requiredFor` column of `CountryIdentifierRequirement`.

The flag cannot say what the invoice itself must show, because that depends on the transaction: a
French seller states its VAT
number unless it is under the franchise en base, and its client's VAT number only for an
intra-Community B2B sale to a VAT-registered buyer. Those rules live in the same `identifiers`
section, under
`invoiceRequirements`, and are always read from the SELLER's country:

```json
"invoiceRequirements": [
  {
    "party": "BUYER",
    "scheme": "VAT",
    "when": { "buyerVatRegistered": [true], "buyerEstablishment": ["OTHER_UNION_MEMBER"] },
    "provenance": { "kind": "legal", "sourceText": "...", "sourceCheckedAt": "2026-10-23" },
    "notes": "CGI ann. II art. 242 nonies A, I, 3° and 4°. ..."
  }
]
```

| Field | Meaning |
| --- | --- |
| `party` | `SELLER` or `BUYER`. |
| `scheme` | The cross-country scheme key (`LEGAL_ID`, `VAT`, or a national one such as `RC`). The value printed is the party's own, under the label its own country gives that scheme. |
| `when` | Optional. Every axis listed must match; an absent axis matches anything; no `when` means always. `sellerVatRegime`: `STANDARD` or `FRANCHISE_BASE` (the company's small-business exemption setting). `buyerType`: `COMPANY` or `INDIVIDUAL` (the client's type). `buyerEstablishment`: `DOMESTIC` (same country as the seller), `OTHER_UNION_MEMBER` (another member of the seller's tax union, from `tax/tax-unions/data/tax-unions.json`) or `NON_UNION` (a known foreign buyer outside that union; every foreign buyer of a seller in no union). A buyer whose country is missing matches none of the three. `buyerVatRegistered`: `true` or `false` (whether the client is a VAT-registered business, from the client's own flag; a private client is always `false`, so a buyer VAT rule keyed on `true` needs no `buyerType`). |
| `provenance`, `notes` | Same discipline as every other fact. Start `notes` with the short citation: the country pages show it. |

Several rules for the same party and scheme are alternatives: France has two seller `VAT` rules, one
for a VAT-registered seller and one for an intra-Community B2B sale, which applies even under the
franchise. `countries/data/all.ts` refuses an unknown party, axis or value at load time
(`assertValidInvoiceRequirement`), since a condition no code evaluates would silently never match.

The two must not drift apart: a party saved without a number every invoice asks of it would only be
refused at Validate. `countries/data/all.ts` therefore refuses, at load time, a file in which a rule
always binds a party type that the scheme's `required` / `requiredFor` leaves free
(`assertFormRequiresInvoiceIdentifiers`, `country-identifiers/schema.ts`). A rule always binds:

| Rule | Party type it binds | Form that must require the scheme |
| --- | --- | --- |
| `SELLER`, no `buyerType`, `buyerEstablishment` or `buyerVatRegistered` condition | `COMPANY` | Company settings and onboarding |
| `BUYER`, `buyerEstablishment` absent or listing `DOMESTIC`, and no `buyerVatRegistered` condition | each `buyerType` listed, both when absent | Client wizard and client CSV import |

A `sellerVatRegime` or `buyerType` condition listing every value counts as absent, and so does a
`buyerVatRegistered` condition listing both `true` and `false`; any other `sellerVatRegime`
condition makes the rule conditional, and so does a `BUYER` rule for another member
state only, or one keyed on `buyerVatRegistered` alone. A conditional rule is left to Validate. The refusal names every drift of the file at once,
for example:

```text
documents/countries/data/pl.json#identifiers: scheme "LEGAL_ID" is required of every BUYER of type
COMPANY by invoiceRequirements but is not required for COMPANY in schemes.
```

Fix the scheme, not the rule: set `required` (and `requiredFor` when only some party types are bound)
with the same legal source the rule quotes.

What the PDF does with them (`country-identifiers/printed-identifiers.ts`): each party block prints
every identifier the party has filled in, required or not. On a working copy of an invoice (a draft,
or any copy that still prints its status), every identifier these rules require that is still empty
is printed too, with a "missing" marker. The copy a client keeps never prints the marker.

What Validate and Send do with them (`actions/invoice-identifier-readiness.ts`): the invoice issuance
preflight refuses, before any number is taken, an invoice for which `missingInvoiceIdentifiers`
(same file as the PDF, same conditions) returns anything. The 400 carries the code
`INVOICE_IDENTIFIERS_MISSING` and, in `params.missing`, each identifier's party, scheme and label.
These rules are the only identifier check at issuance: the client gate that runs first
(`actions/client-issuance-readiness.ts`, code `CLIENT_INCOMPLETE`) refuses a client with no address
or city, and names the client identifiers these same rules require in the same message, so one edit
completes the client. A scheme's `required` flag is never read at issuance.
The frontend renders it from those params in the reader's language. Client type
stands in for "acts as a business": the app does not record whether a client is VAT-registered, and
each rule's `notes` says where that approximation matters.

### Maintainer note: company-law mentions

The `companyLaw` section carries what a country's company law asks a seller to print about itself:
legal form, share capital, trade register. It is distinct from `identifiers` (a template may quote an
identifier, it never redeclares one) and from `mentions` (notes about the transaction):

```json
"companyLaw": {
  "countryCode": "FR",
  "legalFormLabel": "Forme juridique",
  "legalForms": [
    { "code": "FR_SAS", "name": "Société par actions simplifiée (SAS, SASU)", "designation": "SAS" },
    { "code": "FR_EI", "name": "Entrepreneur individuel (EI, micro-entrepreneur)", "designation": "EI" }
  ],
  "fields": [
    { "key": "shareCapital", "kind": "money", "label": "Capital social" },
    { "key": "registerCity", "kind": "text", "label": "Ville du greffe (RCS)" }
  ],
  "mentions": [
    {
      "id": "fr-legal-form-and-capital",
      "documentTypes": ["invoice", "quote", "credit-note", "purchase-order"],
      "legalForms": ["FR_SAS"],
      "required": true,
      "template": { "en": "{legalForm} with a share capital of {shareCapital}", "fr": "{legalForm} au capital de {shareCapital}", "...": "..." },
      "provenance": { "kind": "legal", "sourceText": "...", "sourceCheckedAt": "2026-10-25" },
      "notes": "R. 123-238, 3° and 4°. ..."
    }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `legalFormLabel` | The country's own name for the legal form, shown above the select and in a missing marker. |
| `legalForms` | The forms a company of this country picks from. `code` is stored on the company and starts with the country code (`FR_SAS`), so a form kept across a change of country never reads as another country's form; `designation` is what `{legalForm}` prints, in the words the law accepts; `singleMember` records the sole-member question when it applies (Italy's `SU`/`SM`); `hasRegisterEntry` records that the form holds a trade-register entry even when no printed mention quotes one (every Italian form, art. 2188 c.c.); `notes` says why a form carries no mention, when it carries none. |
| `fields` | The values a company may be asked for. `kind` is `text` or `money` (an amount and its currency). `label` is the country's own name for it. The key `legalForm` is reserved. `asked: true` shows the field even when no printed mention quotes it, for a fact an electronic format needs (Italy's register-office province and liquidation status); it is asked for a legal form the section covers with at least one mention, and for one that declares `hasRegisterEntry`. |
| `mentions[].documentTypes` | The document type ids the mention is printed on. |
| `mentions[].legalForms` | The forms it binds. A form with no mention prints nothing, which is how a sole trader or a partnership gets no capital line. |
| `mentions[].required` | `true`: every value it quotes is required, the working copy flags a gap and Validate and Send refuse it. `false`: printed once every value is filled in, never asked for (an RCS city an individual entrepreneur may or may not have). |
| `mentions[].template` | One string per language a document renders in (`en`, `fr`, `it`, `pl`, `de`, `pt`), all quoting the same placeholders: `{legalForm}`, a field key such as `{shareCapital}`, or `{identifier:LEGAL_ID}` for a value of the company's identifiers. |
| `provenance`, `notes` | Same discipline as every other fact. |
| `demo` | Optional. What a demo company of this country is seeded with: `legalFormByNameSuffix` maps the suffix ending a demo company name to a legal form, and `values` fills its fields (`{city}` stands for the company's city, `{province}` the province `cityProvinces` gives for that city). The demo seed (`demo/seed-runtime/seed-company.ts`) reads it, so a demo invoice can be validated. |

`countries/data/all.ts` refuses, at load time, a template missing for one language, a placeholder
naming an undeclared field, templates of one mention quoting different placeholders, a mention naming
an undeclared legal form, a legal form code without the country prefix, a mention without provenance, and a `demo` naming an undeclared legal form or field (`assertValidCompanyLawSection`).

The settings screen reads `GET /api/documents/company-law?countryCode=XX`
(`company-law/company-law.ts#companyLawSettings`): each legal form and the fields its mentions quote,
each marked required when a required mention quotes it. The screen shows the legal form select and
the fields of the selected form, and never reads a country code. The values are stored in
`Company.companyLaw`, `{ "legalForm": "FR_SAS", "values": { ... } }`, and kept when the country changes;
a legal form of the previous country is not one of the new country's, so it is asked for again.

The PDF (`rendering/render-instance-pdf.ts`) prints the mentions of the document's type right under
the company name, in the document's language, an amount as `1000.00 EUR` like every other amount of
the page. On a working copy of an invoice a required mention with a gap is printed with a "missing"
marker in place of the value; the copy a client keeps leaves that mention out. Validate and Send add
the same gaps, party `SELLER` and the field key as `scheme`, to the `INVOICE_IDENTIFIERS_MISSING`
refusal described in the note above, so the same message and the same **Edit company** button cover
them. A company that has not picked a legal form is asked for it, under `legalFormLabel`, as soon as
a required mention covers the document type.

### Maintainer note: frontend country reference data

Two suggestions in the interface need a fact about every country in the world, not only the six
this product ships a seller file for: the currency filled in when a country is picked (client
creation, company settings) and the document language suggested for a new client. Both read
`frontend/src/lib/reference/countries.json`, keyed by ISO 3166-1 alpha-2 code, through
`frontend/src/lib/reference/countries.ts` (`currencyForCountry`, `documentLanguageForCountry`). The
lookup uses the `countryCode` the country picker sets, never the country name the picker displays,
so it works in every interface language.

`documentLanguage` is deliberately absent for a country with no single dominant language (Belgium,
Switzerland) and for one whose language documents cannot be rendered in: a suggestion there would be
a guess, or would fall back to English at render time anyway. The accessor also ignores any value
outside `DOCUMENT_LANGUAGE_CODES`.

Three more optional fields shape addresses and documents, all read through the same module:

- `documentLocale`: the BCP 47 locale (`en-US`) filled into the company's **Number and date format**
  when the country is picked (`documentLocaleForCountry`). The backend stores it on
  `Company.documentLocale` and formats PDF amounts and dates with it; `null` keeps the plain format.
- `postalCode`: `{ "pattern", "example" }`, an anchored regular expression every postal code of the
  country must match, and the codes shown in the error (`postalCodeRuleForCountry`). The client form,
  the company settings and the onboarding enforce it; a country without one keeps the loose check.
- `frontend/src/lib/reference/subdivisions.json`: the states or provinces of a country, as
  `{ "code", "name" }` with the code printed in an address (`subdivisionsForCountry`). A country listed
  there gets a picker instead of a free-text field, and the state becomes required for a company.

On the PDF, an address with a state prints its locality as `City, ST ZIP`; one without keeps
`ZIP City`.

`frontend/src/lib/reference/countries.spec.ts` keeps the file honest: every country the picker offers
has a currency the currency picker offers, and for every `countries/data/<cc>.json` the currency
equals that country's `domesticInvoiceCurrency`, or else its `vatCurrency` national currency. Adding
a country file whose currency disagrees with the reference fails that spec; fix whichever side is
wrong.

### Maintainer note: a mention whose value changes on a schedule

A mention's `noteValues` table is not always a one-time fact. France's late-payment penalty rate
(the `mentions` section of `countries/data/fr.json`, placeholder `{lateFeeRate}`) is set by the
ECB's Governing Council twice a
year (the rate in force from 1 January is decided mid-December, the one from 1 July mid-June, per
C. com. art. L441-10 II) and this app's table necessarily lags the real calendar by however long it
takes someone to add the new window after each decision.

Two things keep a send working while that catches up:

- `InvoiceNoteRule.fallbackText` (`mentions/schema.ts`): printed, quoted from the statute itself,
  whenever `at` has reached or passed the table's own last `validTo`. A send is never refused just
  because the table has not been updated yet; see `resolveNoteText` in `mentions/invoice-notes.ts`.
- `mentions/data/all.spec.ts`'s own canary: fails once more than 21 days have passed since
  `lateFeeRate`'s last window ended, via `isPastMaintenanceGracePeriod`. Not sooner: the real figure
  genuinely does not exist before the ECB meets, so a canary that fired the day the window closes
  would just teach everyone to ignore a red build. When it fires, add the new `noteValues` entry to
  the `mentions` section of `countries/data/fr.json` with the ECB's published rate and its own
  `sourceCheckedAt`.

## Step by step

### 1. Decide what this country actually needs

Read the request. "Can a French company send an invoice to a Belgian government client?" needs
the `b2gRouting` section of `countries/data/be.json`. "Can we let a Hungarian company use this app
at all?" needs the `policy` section of `countries/data/hu.json`. Don't ship every section because
the format allows every section - an absent section is an honest "not yet", a sparse or padded one
is not.

### 2. Research honestly, one mechanism at a time

For each fact, try to find the actual legal (or clearly official — an EU Commission factsheet,
a national tax authority's own portal) text. When you find it:

```json
{
  "kind": "legal",
  "sourceText": "the exact text, quoted — never paraphrased, never translated into a summary",
  "sourceCheckedAt": "2026-09-03"
}
```

When you don't (a paywalled register, a portal that blocks automated requests, a text you
genuinely couldn't reach in the time you had):

```json
{
  "kind": "unverified",
  "resolutionNote": "What, specifically, would settle this — which text, which authority, which register. Not 'needs research' — say what the research IS."
}
```

The `correctionRoutes` section's existing countries were originally transcribed from a dedicated
correction-routes legal research pass (2026-08-29, covering FR/IT/PL/DE/ES/MX/US) — each route's own
`provenance` already carries the primary citation that pass found, verbatim, so nothing further needs
citing from it today. A country added since has no such shared research to draw from: source it
directly from primary text instead, the way Portugal's own section does (see
`correction-routes/data/pt.spec.ts`'s own header).

### 3. Write `countries/data/<cc>.json`, one section at a time, each shaped exactly like `schema.ts` says

The file itself is trivial: `{ "countryCode": "HU", "policy": { ... }, "b2gRouting": { ... } }` -
a top-level `countryCode` matching the filename, and one key per mechanism you need, named exactly
as the "Section" column in the table above spells it. Each SECTION's own shape is still owned by
that mechanism's own `schema.ts` - read it before writing the section; it is usually a page of
comments explaining exactly why each field exists. A few shapes worth knowing up front:

- `policy` needs a non-empty `documentTypes` array (which document types show at all for this
  country) **and** a `rules` array. A rule can narrow to specific statuses (`"statuses": ["draft"]`)
 - see Poland's own `invoice.save-draft` rule, which uses this to reflect KSeF's real-world
  immutability (once a Polish invoice reaches KSeF, re-saving it as a draft is refused; only a
  corrective invoice can fix it).
- `b2gRouting` is the one section with NO top-level envelope of its own any more: it used to wrap
  its rule in `{ "countryCode": "...", "rule": { ... } }` back when it was its own file; as a
  section it IS the rule directly (`{ "countryCode": "...", "transportId": "...", ... }`), the same
  flat shape every sibling section already has.
- `correctionRoutes` must cover **all eleven** canonical route IDs (`CORRECTION_ROUTE_IDS` in
 `correction-routes/schema.ts`) - sparse is not allowed; an unresearched route gets an honest
  `"status": "unverified"` entry, never an omitted key. The vocabulary is closed: you may not
  invent a twelfth route. If your research genuinely surfaces a correction mechanism that doesn't
 fit any of the eleven, that is a change to the closed vocabulary - `CORRECTION_ROUTE_IDS` in
 `correction-routes/schema.ts` - first, never a silent extra value dropped into a country's
  section.
- Local cancellation of an issued invoice is declared on the `CANCEL_AND_REPLACE` route itself:
  `"locallyImplementable": true` when this app can realize it for the country, plus an optional
  `"restrictedToStatuses": ["send_failed"]` when the law only covers some post-issuance statuses
  (see Italy's route). Leave the flag out when the route exists in law but is realized through
  another mechanism (Poland's corrective invoices) or is not researched: the cancel is then refused
  with the route's own words. The loader rejects the flag on any other route, on a `forbidden` or
  `unverified` route, and `restrictedToStatuses` without the flag.
- `channelPolicy`'s `requirement: "mandated"` **requires** `legal` provenance and a `mandatedFrom`
 date - the schema throws at load if you mark something mandated on an `unverified` claim. If
  you're not yet confident the channel is genuinely *required* rather than merely usual, stay
 `suggested`.
  The mandate mechanism understands three narrowings, and no other. `scope: { "parties":
  "domestic" }` makes the fact bind only when the buyer is established in the same country.
  Declare it whenever the statute you quote restricts itself to operations between parties
  established there, as France's CGI art. 289 bis and Italy's D.Lgs. 127/2015 art. 1 comma 3 both do
  - without it the mandate would refuse a lawful cross-border invoice. `"buyerType"` lists the client
  types it binds. `"seller"` is a condition on the seller's company profile, `{ "<attribute>":
  ["<value>", ...] }`: every attribute it names must be declared by the same file's `companyProfile`
  section, with the listed values, or the file is refused at load. A mandate whose start date depends
  on the seller is written as one fact per start date, each with its own `seller` condition, as
  France does for its size categories; a seller that has not declared the attribute matches every
  such fact, so the earliest date binds it, which is also the fail-closed side of an unanswered
  question: France's `vatGroupMember` is declared in one fact from 2026-09-01 and in the deferred
  fact only as `NOT_MEMBER`, so an SME that never answered is bound from 2026-09-01. `scope` is a
  **closed** shape:
  any other key, or any other value, throws at load rather than being ignored, because a silently
  ignored narrowing is a legal block left armed (or disarmed) by accident. Every other kind of
  conditional or partial exception - a turnover threshold, a transaction type, a seller fact no
  `companyProfile` attribute declares - still has no way to be encoded, and a fact that would need one stays `suggested`.
  Narrowing the invoicing mandate does not discharge whatever DECLARATION the same law may still
  require for the cross-border operation (France's e-reporting, Italy's art. 1 comma 3-bis). That
  belongs to the `reporting` section, and neither is implemented today.
- `identifiers` schemes may carry a `demoGenerator`, which is how the demo seed
  (`backend/src/modules/demo/`) fills that identifier on its sample companies and clients. A scheme
  without one stays empty on demo parties, so a country that should appear in the demo gives one to
  every scheme its demo parties need (at least every `required` scheme that applies to companies).
  The value names an algorithm from `DEMO_IDENTIFIER_GENERATORS` in
  `backend/src/modules/demo/generators/identifiers.ts`, never a country:
  - a checksum algorithm with no parameters, written `{ "id": "pl-nip" }`: `siret`, `de-ust-idnr`,
    `it-partita-iva`, `pl-nip`, `pt-nif`;
  - a value derived from another scheme of the same party, generated earlier in the file:
    `{ "id": "fr-vat-from-siren", "source": "LEGAL_ID" }`, or
    `{ "id": "prefixed-copy", "prefix": "PT", "source": "LEGAL_ID" }`;
  - a `template` of literal text and tokens, for identifiers with no checksum: `{digits:N}` draws N
    random digits, `{name}` inserts a variable and `{name:lastN}` its last N characters. Variables are
    declared once on the section as `demoVariables` (`name`, integer `min` and `max`, optional
    `padTo`) and drawn once per party, so several schemes can share them. See Algeria's file.

  The demo module checks every country file when it loads: an unknown algorithm, a missing
  parameter, a `source` not generated before it, an undeclared template variable, a required scheme
  with no generator, or a generated sample that fails the scheme's own `pattern` all throw. A new
  checksum algorithm goes into the registry under a name that describes the algorithm.
- `identifiers`: what a form shows beside a field is translated text, so it never lives in this
  file. A scheme entry names it with `helpTextKey` (`settings.identifiers.help.<CC>.<SCHEME>`), and
  you add the English text under that key in `frontend/src/locales/en/translation.json`; Weblate
  translates it from there. `helpText` is a different, short English phrase naming the expected
  shape (`"9 digits (SIREN) or 14 digits (SIRET)"`), used only in the API's refusal of a value that
  fails `pattern`. A scheme with a `pattern` must declare both; research notes go in `notes`, never
  in either. `frontend/src/hooks/use-required-identifiers.spec.ts` fails on a `helpTextKey` with no
  English text, and on an English help text no country file points to.
- `contentRequirements` facts are **always** `legal` - there is no `unverified` escape hatch for a
  content requirement; if you can't source it yet, don't ship it.
- `taxSystem` may omit `standardRate` for a VAT/GST country **if** the same file's own `vatRates`
 section already has a `STANDARD`-category entry - it's derived from there rather than duplicated
  (see `tax/tax-systems/schema.ts`'s own "DELIBERATE NON-DUPLICATION").
- `reporting` holds an `obligations` list; any other shape is refused at load. Each
  obligation has one or more `channels`, and each channel says who discharges it. Pick
  `"transport"` only when a DELIVERY channel already carries the data to the authority as a legal
  side effect of sending the invoice (the channel `id` then names a `transports/transport-registry.ts`
  id, e.g. `"pdp"` - never validated against that registry here, the same "two independently
  maintained sources" risk every sibling id field already accepts); `"provider"` when the app
  declares it itself, and the channel `id` names a `reporting/declaration-provider.ts`
  `DeclarationProviderRegistry` id - it may legitimately name one nothing implements yet (an honest
  placeholder); `"export"` or `"manual"` when the user files it. Add `scope.transactions` only when
  the LAW ITSELF carves out specific transaction categories
  (`"b2b-domestic"`/`"b2c"`/`"international"`/`"payments"`) — omit it when the law draws no such
  distinction, never to "narrow" an obligation for convenience. A scoped obligation is declared only
  after the operation is classified against it, and a `"transport"` channel is never enqueued.
  When a `"transport"` channel and a `"provider"` channel are the same legal entity (France's `pdp`
  transport and `fr-pa` provider are one accredited platform), give both the same `platformId` so
  the settings card shows one platform. The load-time validator refuses a malformed obligation with
  a named error: see [Declarations](./declarations.md) for the format and the full list of rules.
  An obligation's `legalBasis.provenance` and `notes` are research provenance for maintainers and are never shown to
  users. The Declarations card of the Channels settings shows, behind each platform's `?`, the text
  written for users in `frontend/src/locales/en/translation.json` under
  `settings.channels.declarations.<platformId>` (`label` and `explanation`), translated through
  Weblate. A new `platformId` needs both keys; without an `explanation` the row has no `?`.

- `companyProfile` attributes answer only when they are relevant. `askedWhen` names another attribute of the same file and the values that make this one apply, `{ "vatRegime": ["NORMAL"] }`, and a condition naming an attribute or a value the file does not declare is refused at load. An attribute the company does not answer declares `derived` instead, `{ "source": "exemptVat", "whenTrue": "FRANCHISE", "whenFalse": "NORMAL" }`: the settings screen shows it read-only and the API refuses a declared value for it.
- `codeLists` is one array of lists, each with a camelCase `id`, an English `label`, a `provenance` and a non-empty `entries` array. An entry carries a `code`, a `label` and, when it answers only part of the input, a `when` object of input keys and the values they must take. A duplicate list id, a duplicate code inside one list and an empty list are refused at load. Read a list only through `code-lists/lookup.ts`: it answers the first entry whose conditions all hold and throws `UnmappedCodeError` when none does, so a code a declaration must send is never defaulted. Italy ships the two FatturaPA tables, `fatturaPaNatura` and `fatturaPaRegimeFiscale`, and Germany the Zusammenfassende Meldung `zmUmsatzart` and Poland the VAT-UE summary return parts `vatUePart`, selected by an `operation` input. Portugal ships `ptAtTaxCode`, selected by a `rateCategory` input (the `vatRates` category of the declared rate), and `ptAtTaxExemptionCode`, selected by a `category` and a `reason` input; they were the first lists a declaration reads: the `pt-at` provider takes each declared `TaxCode` and `TaxExemptionCode` from them.

- `companyLookup` lists provider ids (`"providers": ["fr-recherche-entreprises", "eu-vies"]`, each the
  `id` of a provider registered in `company-lookup/registry.ts#buildDefaultProviders`) and an
  optional `noteKey`. See "Company lookup" below.

#### Company lookup

The company lookup (autofill of a company or client form from a business register) reads one fact
per country: which providers serve it, and what note the user sees about it.

```json
"companyLookup": {
  "countryCode": "DE",
  "providers": ["eu-vies"],
  "noteKey": "companyLookup.notes.DE"
}
```

- `providers` are tried in the order listed, then the worldwide directories (GLEIF, Peppol
  Directory), which serve every country and are never listed. Put the national register first and
  `eu-vies` after it for an EU member state.
- `noteKey` is a key of `frontend/src/locales/en/translation.json`, under `companyLookup.notes`,
  holding the English text; the API returns keys, never text, so the note is translated like any
  other string. Add the English text in the same pull request.
- A provider declares only its `id`; it never names a country. Its `supports()` checks the
  identifier's format and asks the lookup data whether it serves the query's country.

Most countries the lookup covers have no file in `countries/data/`. Their facts live in
`backend/src/modules/company-lookup/data/coverage.json`, keyed by country code, with the same
`providers` and `noteKey` fields. A country with its own file declares its `companyLookup` section
there instead: the loader refuses a `coverage.json` entry for a country that has a file, so the fact
never exists twice. Moving a country into `countries/data/` therefore means moving its entry too.

### 4. Register the file — almost always a no-op

This step doesn't exist: `countries/data/all.ts` calls its own `discoverCountryCodes()`, which does
an `fs.readdirSync` on `countries/data/`, keeps whatever matches `/^[a-z]{2}\.json$/` (a lowercase
two-letter code plus `.json` - nothing else in that folder matches, including this `all.ts` file
itself and `all.spec.ts`), sorts the result for a deterministic load order, and loads every one of
them, section by section. Drop `countries/data/hu.json` in, restart the backend (or run the test
suite), and it is loaded — there is no array to add a line to, and no second file anywhere in the
codebase that also needs to know Hungary now exists. Removing a country is the same, in reverse:
delete the file and it stops loading, no dangling entry to clean up. Adding a SECOND section to an
already-shipped country's file needs no registration either - it is just one more key in a file
`countries/data/all.ts` already discovers.

### Boot-time self-correction — you don't reseed by hand

Two of the eleven mechanisms above also mirror their data into a Postgres table (read at request
time from the DB, not from the JSON files directly) — `DocumentCountryActionRule`
(`country-policy`) and `CountryIdentifierRequirement` (`country-identifiers`). Historically, that
mirror was only refreshed by `prisma/seed.ts`, which runs on `migrate dev`/`migrate reset`/an
explicit `db seed` — **not** on an ordinary restart of an already-migrated database, which is
exactly the gap that let a JSON-only edit silently 403 every document action until someone
remembered to reseed by hand — `resetAndSeed` does not reseed the country policy.

Both tables now also self-correct on **every single backend boot**, in every environment including
production (`country-policy/boot-reseed.service.ts` and `country-identifiers/boot-reseed.service.ts`,
both a plain `OnModuleInit`): a pure, DB-free comparison (`drift.ts` in each mechanism's own
directory) first checks whether the table already matches what the JSON files say; only if it
doesn't does the existing seed function actually run, so an already-in-sync boot costs one read
query, never a wasted write. This never throws — a transient DB hiccup at boot degrades to the
existing, already-loud 403 at request time, never a crashed boot. `B2gRoutingRule` has held the
equivalent guarantee for longer, in an even simpler shape (`b2g-routing/boot-upsert.service.ts`
always re-upserts unconditionally, with no separate drift-detection step — that table is small
enough that "upserted: 15" on every boot is cheap and not worth optimizing away).

Practically: edit any country's `policy` or `identifiers` section in `countries/data/<cc>.json`,
restart the backend (or a worker, which imports the same module and runs the same check), and the
database is already correct — you do not need to remember `prisma db seed`, though running it
still works too. Every OTHER mechanism in the table above has no DB mirror to go stale in the
first place; it is read straight from the file on every request.

### Bump the catalog revision when you edit a country file

A database records the catalog revision that last wrote these tables. A process carrying a lower
revision (an older image restarting during a rollout) writes nothing and logs a warning.

After any change under `countries/data/*.json`, add one file to
`modules/documents/catalog-release/revisions/`, named `<short-description>.md`, with one line
about the change. The revision is `BASE_REVISION` plus the number of those files. CI fails a pull request that changes
a country file without adding one, or that deletes one. To revert a change, add a new file.

On a development database that already holds a higher revision (after switching to an older branch),
run `npm run catalogs:release` to apply the files of the branch.

### The four gates — what happens when you actually try to run an action

Once a country's files are in place, `DocumentsService.runAction` (`documents.service.ts`) is the
**only** place an action ever actually runs — the same four checks, in the same order, whether a
click on the screen or a script hits the API directly, so "what the screen refuses, the API
refuses" is true by construction:

1. **403 — country policy.** `evaluateCountryPolicy` reads this company's resolved country and
   this action's own rule in that country's `policy` section (`countries/data/<cc>.json`). No
   `policy` section for this country at all, or a rule that exists but says `allowed: false`,
   throws `ForbiddenException`, naming the country and exactly what would unblock it.
2. **409 — status.** Two independent checks land on this same code, never a second 403: the
   descriptor's own `availableWhen` (is this action even offered for a document in its current
   state?), and the country policy's own PER-STATUS narrowing (`DocumentActionRuleFact.statuses`
   — e.g. Poland's `invoice.save-draft`, restricted to `draft`, reflecting KSeF's real immutability
   once an invoice has been cleared).
3. **501 — implementation.** The action is declared on the descriptor and allowed by every check
   above, but nobody has registered an `ActionHandler` for it in the `ActionRegistry` yet (e.g.
   "convert-to-invoice" until an invoicing pipeline existed to back it, or a channel a B2G rule
   names — e.g. `zre-ozgre` — before this repo's own transport for it is built; `chorus-pro` used to
   be this example too, until `transports/chorus-pro-transport.ts` registered it, proven live in
   qualification 2026-09-14, see `credentials-guide.md` §3).
   `NotImplementedException`, never a silent no-op: a declared-but-unimplemented action is a real,
   visible gap, not an oversight to hide.
4. **400 — validation.** The document's own field values (against the country-and-plugin-merged
   descriptor `applyCompanyFieldView` produces — never the bare trunk descriptor, so a scripted
   client can't bypass what a country overlay added or required) and the action's own `params`
   fail `validateAgainstDescriptor`. `BadRequestException`, per-field.

A single scripted export endpoint (`downloadDocumentFormat`, same file) runs the exact same four gates
by hand, in the exact same order, for exactly this reason — there is no second, looser code path
into an action's effect.

## What NOT to do

- **Do not guess a status to fill a gap.** `"status": "required"` with no real citation is worse
  than `"status": "unverified"` with an honest note — the schema gate technically allows neither
  (a non-`unverified` status *requires* `legal` provenance), but human review should catch a
  citation stretched to sound more confident than the source actually is.
- **Do not stretch a citation to cover more than it says.** If a source establishes a channel
  exists but not that it's mandatory, that's `suggested`, not `mandated`.
- **Do not promote an `unverified` entry to `legal` without actually re-reading the primary
  source.** Reusing another file's *already-verified* citation for the same fact (e.g. an EU
  regulation that applies identically to every member state — see `it.json`/`pl.json`'s own
  `quote.send`, both reusing the same eIDAS (EU 910/2014, art. 25 §1) citation `de.json` already
  read, since it is a REGULATION and needs no national transposition) is fine and should say so
  plainly; inventing a `sourceCheckedAt` for a text you didn't re-open is not.
- **Do not invent a new correction-route ID**, a new tax `kind`, or a new provenance `kind` — all
  three vocabularies are closed by their own schema, deliberately, so no business code ever has to
  special-case a spelling only one country's file uses.
- **Do not merge two different concerns into one file** because they happen to be about the same
  country — `country-policy` (which actions run) and `channel-policy` (which channel a seller's
  country requires) are read by different code for different questions and must stay that way,
  even for a country that has both.

## When a country needs more than a file

Some countries genuinely need code, not just data:

- **A national transmission channel this repo doesn't talk to yet** (a new `transportId`) needs a
  new transport under `transports/` implementing the actual protocol — the data files only ever
  *reference* a `transportId`/`formatSyntax`; they never validate that it resolves to something
  real (`b2g-routing/schema.ts`'s own comment on why `transportId` is deliberately not checked
  against the live registry at load time — sending refuses, loudly, naming exactly the missing
  channel, rather than the file failing to load).
- **A required national CIUS/format variant this repo doesn't vendor** needs that schema vendored
  under `formats/vendored/` and a real format provider built against it — never a generic Peppol
  BIS payload asserted to satisfy a CIUS it was never validated against. This is exactly why
  Poland's own `b2gRouting` section chose KSeF over the Peppol-based PEF platform whose
  Polish-specific extension this repo does not vendor; see that section's own `notes` for why.
- **A new document field only one country's law gives meaning to** needs a `countryFields`
  overlay (`add`/`modify`/`remove` on the trunk shape), not a change to the trunk descriptor
 itself - see France's own `countryFields` section's `supplyType` addition, which exists only to
  let France's own BT-23 content requirement derive a value. Every field an overlay adds names its
  own translation keys, `labelKey` and `helpTextKey`, next to the English `label` and `helpText`,
  and those keys exist in `frontend/src/locales/en/translation.json` under
  `documents.countryFields.<fieldKey>`. A field that is the same everywhere shares one label key
  (`supplyType.label`); a help text that differs by country gets a variant named after what it says
  (`supplyType.crossBorderTax.helpText`, `supplyType.billingFramework.helpText`), so two countries
  that explain a field the same way share one key. An overlay select's options each name their own
  `labelKey` next to `label`, under `documents.countryFields.<fieldKey>.options.<value>`
  (`supplyType.options.goods`, `supplyType.options.services`).
  `descriptors/descriptor-i18n-keys.spec.ts` fails on a missing key, or when the English text
  differs from the overlay's own `label`.

One part of a country stays in TypeScript on purpose: its demo seed pool. The sample content used
to populate the demo (country name and language, cities and postal codes, company, client and
contact names, streets, articles) lives in `backend/src/modules/demo/generators/data-pools.ts`.
It is fictional sample content, not a legal or behavioural rule, so it cannot drift from a country
JSON file. A new country that should appear in the demo adds its pool there.

## Two real files worth reading end to end

Every example below is now a SECTION inside one country's own `countries/data/<cc>.json`, not a
separate file - read the whole file, not just the section named, to see it alongside that
country's other mechanisms.

- **Poland's own `b2gRouting` section (`countries/data/pl.json`)** - a decision made by actually
  reading two official sources (the EU Commission's own Poland factsheet *and* the Polish Ministry
  of Finance's KSeF portal), which turned up **two** viable B2G channels (KSeF and PEF) and chose
 the one this repo can actually deliver - not the one that looked more "European". Read its
  `notes` field for the full reasoning: this is what "settled by reading the source, not by
  picking the obvious one" looks like in a real file.
- **Germany's own `b2gRouting` section (`countries/data/de.json`)** - the opposite journey on the
  SAME axis, and it went there and back: reading the actual German federal text (§ 4 ERechV)
  turned up a channel this repo did not implement at all (`zre-ozgre`), so sending was correctly
  BLOCKED, by name, rather than silently routed to email; a later, dated addendum then documented a
  second, independent reading (the ZRE/OZG-RE platforms' own FAQ) that found Peppol had become an
  accepted channel, wired it, and proved a real live send end to end; a further addendum, dated
  2026-09-15, records that the Peppol transport was removed from the product (no real Access Point
  account ever backed it) and the rule reverted to naming `zre-ozgre` again. The section's own
 history is the proof that "blocked, honestly" is a legitimate state at either end of that arc -
  resolving a gap, and un-resolving one when the thing that closed it turns out not to hold up, are
  both better than a guess.
- **Portugal's own `policy` section (`countries/data/pt.json`)** - 20 of its 23 rules are
  `unverified`, each with a specific, useful resolution note. This is not an unfinished section to
  be ashamed of; it is exactly what honest, partial research looks like in this format, and it is
  just as loadable and just as enforced as a fully-`legal` one.
- **France's own `reporting` section (`countries/data/fr.json`)** - the section that needs both
  a `"transport"` channel and a transaction `scope`. Reading CGI art. 289 E
  in brut text showed that a B2B-domestic French
  invoice's data-transmission duty falls on the PDP platform, never the company — a fact this
  catalog says with a `"transport"` channel - while
  art. 290/290 A impose a SEPARATE, periodic obligation on the seller, but only for B2C, export/
  intra-EU, and payment data. Three obligations, three different `scope`s, one `"transport"` channel
  and two `"provider"` channels, with size-tiered start dates in their `applicability` windows.

## Seeing the result

Once your file is in place, rebuild the docs (`npm run build` or `npm run start` in
`documentation/` — the [country matrix](./country-support/index.md) regenerates automatically as
a `prebuild`/`prestart` step, straight from the files you just wrote) to see exactly what the
matrix, your country's own page, and its "Not yet configured" callouts now say. If it doesn't say
what you expect, the data — not the generator — is almost certainly the thing to fix.
