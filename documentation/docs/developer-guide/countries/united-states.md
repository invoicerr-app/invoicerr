---
title: "United States in Invoicerr"
description: "Invoicerr ships United States country data: policy, identifiers, sales-tax system and correction routes. What a company established in the United States can do today, and the API flow to invoice an EU consumer."
sidebar_label: "United States (supported)"
keywords: [United States invoicing, US company EU VAT, non-Union OSS, sales tax invoice]
---

# United States in Invoicerr

:::tip[Invoicerr supports the United States]
The United States has a data file, `backend/src/modules/documents/countries/data/us.json`, so the
application runs for a company established there. Support is per mechanism, not a single yes or no:
the [United States in the country compliance matrix](../country-support/us.md) is regenerated from
that file on every docs build and is the only page that can say which mechanism is covered.
:::

There is no federal e-invoicing mandate and no federal invoice-content statute in the United States.
An invoice between two private parties is a commercial document, so the data file holds what an
invoicing application needs to issue one, and leaves out what no source established.

## What the data file declares

| Section | What it says |
|---|---|
| `policy` | Every document action is allowed, with the number formats used when nothing else is configured. |
| `identifiers` | Four optional schemes: the EIN (`LEGAL_ID`), a state sales-tax permit number (`STATE_TAX_ID`), the identification number an EU Member State allocates under the non-Union One-Stop-Shop (`OSS_ID`), and a client's sales tax exemption or resale certificate number (`SALES_TAX_EXEMPTION`). None is required, because no federal rule requires one on an invoice. |
| `taxSystem` | `SALES_TAX`. Sales tax is levied by the states, not the federal government, and is not a VAT. `stateRates` holds each state's base rate and `scheduledStateRates` the enacted changes to it; see [Sales tax](#sales-tax). |
| `correctionRoutes` | All eleven canonical routes, each `unverified`: there is no federal rule on how an issued invoice is corrected. A local cancel is therefore refused. |
| `companyLookup` | The register search used by the onboarding wizard. |
| `mentions` | No mention: the list is empty on purpose, with the statutes read quoted in its notes. It also declares the `remitTo` block. See [What a US document prints](#what-a-us-document-prints). |
| `addressFormat` | The ZIP code pattern and the state codes the API accepts for a client. |

Nothing else is declared: no B2G routing, no channel mandate, no retention rule and no reporting
obligation. Each of those is absent because no source gave it content, not because it was
forgotten. See [Adding a country](../adding-a-country.md) for what each section would have to prove.

## Selling to EU consumers

A company established in the United States that supplies services to consumers in the European Union
owes the VAT of each consumer's Member State. The non-Union One-Stop-Shop lets it register in one
Member State and declare that VAT there. Invoicerr handles that case through a company declaration,
described on [Non-Union One-Stop-Shop](./non-union-oss.md). Without the declaration, a sale to an EU
consumer keeps the out-of-scope treatment (0%, the customer self-assesses).

Sales tax on a sale inside the United States is described under [Sales tax](#sales-tax).

## Company and client fields

| Field | Rule for the United States | Where it is declared |
| --- | --- | --- |
| Currency | USD, preselected when the company is created or its country is changed to the United States. | `currency` in `frontend/src/lib/reference/countries.json` |
| Number and date format (`Company.documentLocale`) | `en-US`, preselected the same way: amounts print as `1,234.56 USD` and dates as `12/31/2026`. | `documentLocale` in `frontend/src/lib/reference/countries.json` |
| State | A picker of the 50 states, DC and the territories. Required in the company settings; the PDF prints the locality as `City, ST ZIP`. The API also refuses an unknown state for a client, not for the company. | `frontend/src/lib/reference/subdivisions.json` for the picker, `addressFormat` in `backend/src/modules/documents/countries/data/us.json` for the API |
| ZIP code | Five digits or ZIP+4 (`94105`, `94105-1234`), for the company and its clients. Checked by the forms; the API also checks a client's ZIP code, not the company's. On an edit, the API checks only what changes, or both values when the country changes. | `postalCode` in `frontend/src/lib/reference/countries.json` for the forms, `addressFormat` in `backend/src/modules/documents/countries/data/us.json` for the API |
| EIN (`LEGAL_ID`) | Optional. Nine digits written `XX-XXXXXXX`, the hyphen optional on input (26 CFR 301.6109-1(a)(1)(i)). The API refuses any other shape for a company or a client. | `identifiers` in `backend/src/modules/documents/countries/data/us.json` |

## Sales tax

The United States has no VAT. Sales tax is set by each state, and by counties, cities and special
districts on top of it. It is destination-based: the buyer's state picks the rate.

### What Invoicerr computes

For a domestic invoice (seller and buyer both in the United States), each line is resolved in this
order (`tax/tax-engine.ts`, `salesTax`, and `tax/resolve-invoice-tax.ts`, `applyDomesticSalesTax`):

1. **Exempt customer.** The client has a `SALES_TAX_EXEMPTION` identifier (the number on the
   exemption or resale certificate it gave the seller): 0%, category E, and the invoice prints
   "Exempt from sales tax: exemption certificate" followed by the number.
2. **Rate typed on the line.** The seller types the combined state and local rate for the
   customer's address, or 0 for a non-taxable item (category E). A typed rate always wins.
3. **No rate typed.** When the seller has nexus in the buyer's state, the combined state and local
   rate for the sale's address applies if the imported rate files cover it (see
   [Local rates](#local-rates) below), otherwise the state base rate. The seller's own state
   (`Company.state`) always counts as nexus. The invoice screen warns with the rate it applied, and
   says when local taxes are not included.

The engine picks the rate from the invoice's issue date. South Dakota's state rate goes from 4.2% to
4.5% for invoices issued from July 1, 2027. A rate typed on a line is never changed. For an invoice
issued from that date, type the rate on the line, with 4.2% as its state part plus any local tax, when:

- it bills a service period that starts before July 1, 2027 and ends after it (the new rate applies to
  the first billing period starting on or after that date);
- it bills construction materials under a contract signed, or a bid submitted, on or before July 1, 2027;
- the seller reports on a cash basis and was paid before July 1, 2027.

For any other one-off sale made before July 1, 2027 and invoiced from that date, the State's sources do
not settle which rate applies.

A client with no state and no typed rate gets no tax and a warning asking for the state. A rate that
is not a percentage between 0 and 100 blocks the send with a named error.

### Sources

| Fact | Source | Checked |
|---|---|---|
| State base rates, 50 states and DC, as of July 1, 2026 | [Tax Foundation, State Sales Tax Rates, midyear 2026](https://taxfoundation.org/data/all/state/2026-sales-tax-rates-midyear/) | 2026-12-10 |
| California (1.25%), Utah (1.25%) and Virginia (1%) rates include the mandatory statewide local add-on | Same table, footnotes | 2026-12-10 |
| South Dakota: 4.5% from July 1, 2027 | [SDCL 10-45-2](https://sdlegislature.gov/api/Statutes/Statute/10-45-2), [SDCL 10-45-4](https://sdlegislature.gov/api/Statutes/Statute/10-45-4) | 2026-12-22 |
| South Dakota: service periods that straddle a rate change | [ARSD 64:01:01:52](https://sdlegislature.gov/Rules/Administrative/64:01:01:52) | 2026-12-28 |
| South Dakota: construction materials under an earlier bid or contract | [SDCL 10-45-2.2](https://sdlegislature.gov/Statutes/10-45-2.2) | 2026-12-28 |
| South Dakota: cash-basis sellers, as stated for the 2023 rate change | [DOR, 2023 legislative updates](https://dor.sd.gov/businesses/taxes/sales-use-tax/2023-legislative-updates/) | 2026-12-28 |
| DC stays at 6% through September 30, 2027 (increase to 7% postponed) | [DC Office of Tax and Revenue](https://otr.cfo.dc.gov/page/sales-tax-information-tax-law-and-guidance) | 2026-12-10 |
| Economic nexus: a state may tax a remote seller with no physical presence | *South Dakota v. Wayfair, Inc.*, 585 U.S. 162 (2018); for example California's $500,000 threshold, [CDTFA](https://www.cdtfa.ca.gov/industry/wayfair.htm) | 2026-12-10 |
| Exemption and resale certificates | [Streamlined Sales Tax Certificate of Exemption (F0003)](https://www.streamlinedsalestax.org/for-businesses/exemptions), [MTC Uniform Sales & Use Tax Resale Certificate](https://www.mtc.gov/uniform-sales-use-tax-exemption-resale-certificate-multijurisdiction/) | 2026-12-10 |

The rates are not sourced to law: the table is a secondary source, not each state's statute, and
the `taxSystem` notes in `us.json` say so. The section's `legal` provenance covers the `SALES_TAX`
kind and the Wayfair nexus rule only.

### Local rates

County, city and special district rates come from the Streamlined Sales Tax (SST) rate and boundary
files, which the instance operator downloads and imports. `us.json` maps each covered state to its
FIPS code (`taxSystem.localRates`).

| Source considered | Licence and cost | Freshness | Offline | Coverage | Kept |
|---|---|---|---|---|---|
| [SST rate and boundary files](https://www.streamlinedsalestax.org/quick-links/r-b-files) | Free: SSUTA section 307 requires the databases to be "provided at no cost to the user" | Quarterly, posted a month before each quarter | Yes, CSV | The 24 SST states | Yes |
| State-run rate APIs (California CDTFA, Washington DOR, and others) | Free | Current | No, one call per invoice | One state each, each with its own format | No |
| Commercial APIs (Avalara AvaTax, TaxJar) | Paid subscription and an API key | Current | No | All states | No |

How a rate is found (`tax/local-rates/`):

- **Address used.** The buyer's postal code, except an in-state sale in an origin-sourced state
  (`originSourcedIntrastate`), which uses the seller's (`Company.postalCode`).
- **Lookup.** The ZIP+4 boundary record first, then the five-digit ZIP record, both dated so the
  invoice's issue date falls inside them. Several matching ZIP records take the lowest combined rate,
  as the SST Technology Guide (SST160.3, chapter 5) requires. Address-level records are not used: an
  invoice address is free text, not the normalised street they need.
- **Rate.** The state, county, place and special district rates the boundary names, summed. An
  in-state sale reads the intrastate column, any other the interstate one. Food and drug rates are
  not used.
- **Fallback.** A state outside the files, an address they do not cover, or an instance that never
  imported them keeps the state base rate and its warning.

To load or refresh the files, download each state's rate (`R`) and boundary (`B`) files from the SST
page, unzip them into one directory and run, from `backend/`:

```bash
npm run sales-tax:import-sst -- /path/to/sst-files
```

Each state's rows are replaced in one transaction; a state with only one of its two files is refused.
The import reads local files only and makes no network call.

:::info[Twenty-four states only]
The SST files cover Arkansas, Georgia, Indiana, Iowa, Kansas, Kentucky, Michigan, Minnesota,
Nebraska, Nevada, New Jersey, North Carolina, North Dakota, Ohio, Oklahoma, Rhode Island, South
Dakota, Tennessee, Utah, Vermont, Washington, West Virginia, Wisconsin and Wyoming. Every other state
(California, Texas, New York, Florida, Illinois among them) keeps the state base rate: type the
combined rate on the line there. Re-import the files every quarter, before January 1, April 1, July 1
and October 1.
:::

The covered-state list and the origin-sourced list are `unverified` in `us.json`: the first comes
from the Wisconsin Department of Revenue SSTP page, the second from secondary sources (Stripe,
TaxJar). California is not in the origin list because its district taxes follow the buyer.

### What it does not do

- **Economic nexus is not computed.** It depends on the seller's own sales volume per state, which
  Invoicerr cannot see. `nexusSubdivisions` stays empty; a seller with nexus in another state types
  that state's rate on the line.
- **Product taxability is not modelled.** Groceries, clothing or software are taxed differently from
  state to state. The seller types 0 for a non-taxable item.
- **Rates must be re-checked every quarter.** States change rates on January 1, April 1, July 1 and
  October 1.

## Customer in the United Arab Emirates

The invoice says the buyer self-assesses VAT on import. That fits a VAT-registered business, which
accounts for the tax itself ([VAT Decree-Law art. 48(1)](https://mof.gov.ae/wp-content/uploads/2025/12/Federal-Decree-Law-No.-8-of-2017-and-amendments-en-3.12.25.pdf)).
It is wrong for other customers. On goods imported by a person who is not registered, the tax is paid
before customs release them
([Executive Regulation art. 50](https://mof.gov.ae/wp-content/uploads/2026/10/Cabinet-Decision-No.-52-of-2017-of-the-Executive-Regulation-of-Federal-Decree-Law-No-8-of-2017-and-its-amendments_En.pdf)).
For a service to such a customer, a seller with no residence in the implementing states may have to
register and charge the UAE VAT (Decree-Law art. 13(2)).

## What a US document prints

No federal statute prescribes the content of an invoice, and no state statute read so far does
either (26 U.S.C. sections 6001, 6041, 6041A, 6109 and 6501 set recordkeeping and information-return
duties, not invoice content; the Uniform Commercial Code governs the sale, not the document). Each
line below is therefore either a value the seller entered or a convention, never an invented legal
claim. Every one of them comes from `us.json`, none from code.

| Printed | Where it comes from | Source | Documents |
|---|---|---|---|
| "Invoice" as the document title, no VAT wording anywhere | The tax kind `SALES_TAX` in `taxSystem` | `taxSystem` provenance: sales tax is levied by the states, not a VAT | Invoice, quote, credit memo |
| `Sales tax 6.25% on 100.00 USD` in the totals, `Sales tax rate` as the line column | `taxSystem.kind`, the rate from [Sales tax](#sales-tax) | Same table as the rates | Invoice, quote, credit memo |
| `EIN: 12-3456789` under the seller | `identifiers`, scheme `LEGAL_ID`, optional | [IRS, Employer identification number](https://www.irs.gov/businesses/small-businesses-self-employed/employer-identification-number), checked 2026-11-01 | Every document, when the seller entered it |
| `Payment terms: Net 30`, or `Due on receipt` | The calendar days between the issue date and the due date | No federal cap on payment terms, so no `paymentTerms` section | Invoice only |
| A "Remit to" block: the seller's name and address | `mentions.remitTo` | Commercial practice, not a statute (stated as such in the file), checked 2026-12-20 | Invoice only |
| No legal-mention block | `mentions.invoiceNotes` is empty | The statutes above | Invoice |

:::info[Late-payment fee]
A late fee exists in the United States only if the contract or the terms of sale stipulate it, and
state usury and late-charge statutes may cap it (not surveyed yet). No federal text sets one, so
Invoicerr never prints a late-fee note on the seller's behalf: a seller that charges one writes its
own term, for example "1.5% per month on balances past due", in the invoice notes.
:::

A quote prints neither the payment terms nor the remit-to block (the due date is a proposal there),
and a credit memo asks for no payment. Both still use the sales-tax wording and the EIN.
`rendering/render-instance-pdf.us-seller.spec.ts` renders the three documents for a Texas seller and
fails on any EU wording (VAT, TVA, reverse charge, intra-Community, IBAN, SEPA, SIREN, OSS).

### Numbering

No federal statute requires an invoice number, and no state statute read constrains its shape or
requires a gap-free series (see `policy.numberFormats` in `us.json`, each format with its own
`unconstrained` note). Invoicerr numbers each type on its own continuous counter:
`INVOICE-{year}-{number:4}`, `QUOTE-{year}-{number:4}`, `CN-{year}-{number:4}` for credit memos, never
reset. A company moving from another tool keeps its own prefix by declaring the last number it issued
(`POST /api/company/number-formats/declare-last-number`), and the series continues
from there. A new company cannot pick a prefix: number formats are set per country, not per company.

## The API flow: create, send, fetch the PDF

Every request carries an API key (`Authorization: Bearer <api-key>`, see
[Authentication](../authentication.md#api-key-authentication)). The base URL is your instance's, with
`/api` in front of each path.

**1. Declare the company once.** `nonUnionOssMemberState` is the Member State of identification of
the OSS registration. A code outside the European Union is refused with a 400.

```bash
curl -X POST "$INVOICERR/api/company/info" \
  -H "Authorization: Bearer $API_KEY" -H "Content-Type: application/json" \
  -d '{"name":"Acme Software Inc","country":"United States","countryCode":"US","currency":"EUR",
       "invoiceTransportId":"email","nonUnionOssMemberState":"IE"}'
```

**2. Create the consumer.** A private person with no VAT number is a consumer.

```bash
curl -X POST "$INVOICERR/api/clients" \
  -H "Authorization: Bearer $API_KEY" -H "Content-Type: application/json" \
  -d '{"type":"INDIVIDUAL","contactFirstname":"Lena","contactLastname":"Verbraucher",
       "address":"Alexanderplatz 1","postalCode":"10178","city":"Berlin","country":"Germany",
       "countryCode":"DE","currency":"EUR","isActive":true,
       "contacts":[{"firstName":"Lena","lastName":"Verbraucher","email":"lena@example.com","isPrimary":true}]}'
```

**3. Save the draft.** Each line carries the VAT rate of the consumer's Member State, as a percentage
or as a rate id of that country's catalog. The response holds `document.id` and `document.data`.

```bash
curl -X POST "$INVOICERR/api/documents/types/invoice/actions/save-draft" \
  -H "Authorization: Bearer $API_KEY" -H "Content-Type: application/json" \
  -d '{"data":{"client":"<client-id>","issueDate":"2026-12-01","dueDate":"2026-12-31","currency":"EUR",
       "lines":[{"description":"Software subscription","quantity":1,"unit":"unit","unitPrice":100,
                 "vatRate":"19","supplyType":"SERVICES"}]}}'
```

**4. Send it.** Sending numbers the invoice, resolves its tax and emails the PDF to the client's
primary contact. It runs through the queue: the response says `sending`, and the document reaches
`sent` shortly after.

```bash
curl -X POST "$INVOICERR/api/documents/types/invoice/actions/send" \
  -H "Authorization: Bearer $API_KEY" -H "Content-Type: application/json" \
  -d '{"documentId":"<document-id>","data":<document.data from step 3>}'

curl "$INVOICERR/api/documents/<document-id>?typeId=invoice" -H "Authorization: Bearer $API_KEY"
```

**5. Fetch the PDF.**

```bash
curl -o invoice.pdf "$INVOICERR/api/documents/<document-id>/pdf?typeId=invoice" \
  -H "Authorization: Bearer $API_KEY"
```

`e2e/cypress/e2e/131-us-non-union-oss-api.cy.ts` runs this exact flow against a real stack.
