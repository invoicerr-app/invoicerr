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
| `taxSystem` | `SALES_TAX`. Sales tax is levied by the states, not the federal government, and is not a VAT. `stateRates` holds each state's base rate; see [Sales tax](#sales-tax). |
| `correctionRoutes` | All eleven canonical routes, each `unverified`: there is no federal rule on how an issued invoice is corrected. A local cancel is therefore refused. |
| `companyLookup` | The register search used by the onboarding wizard. |

Nothing else is declared: no B2G routing, no channel mandate, no retention rule, no mentions and no
reporting obligation. Each of those is absent because no source gave it content, not because it was
forgotten. See [Adding a country](../adding-a-country.md) for what each section would have to prove.

## Selling to EU consumers

A company established in the United States that supplies services to consumers in the European Union
owes the VAT of each consumer's Member State. The non-Union One-Stop-Shop lets it register in one
Member State and declare that VAT there. Invoicerr handles that case through a company declaration,
described on [Non-Union One-Stop-Shop](./non-union-oss.md). Without the declaration, a sale to an EU
consumer keeps the out-of-scope treatment (0%, the customer self-assesses).

The US address, currency and identifier fields of the screens are not part of this page. Sales tax
on a sale inside the United States is described under [Sales tax](#sales-tax).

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

A client with no state and no typed rate gets no tax and a warning asking for the state. A rate that
is not a percentage between 0 and 100 blocks the send with a named error.

### Sources

| Fact | Source | Checked |
|---|---|---|
| State base rates, 50 states and DC, as of July 1, 2026 | [Tax Foundation, State Sales Tax Rates, midyear 2026](https://taxfoundation.org/data/all/state/2026-sales-tax-rates-midyear/) | 2026-12-10 |
| California (1.25%), Utah (1.25%) and Virginia (1%) rates include the mandatory statewide local add-on | Same table, footnotes | 2026-12-10 |
| DC stays at 6% through September 30, 2027 (increase to 7% postponed) | [DC Office of Tax and Revenue](https://otr.cfo.dc.gov/page/sales-tax-information-tax-law-and-guidance) | 2026-12-10 |
| Economic nexus: a state may tax a remote seller with no physical presence | *South Dakota v. Wayfair, Inc.*, 585 U.S. 162 (2018); for example California's $500,000 threshold, [CDTFA](https://www.cdtfa.ca.gov/industry/wayfair.htm) | 2026-12-10 |
| Exemption and resale certificates | [Streamlined Sales Tax Certificate of Exemption (F0003)](https://www.streamlinedsalestax.org/Certificate-of-Exemption), [MTC Uniform Sales & Use Tax Resale Certificate](https://www.mtc.gov/uniform-sales-use-tax-exemption-resale-certificate-multijurisdiction/) | 2026-12-10 |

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
