---
title: "United States e-invoicing"
description: "The United States' e-invoicing landscape and what adding it to Invoicerr would involve. Invoicerr does not support the United States today."
sidebar_label: "United States"
keywords: [United States e-invoicing, e-invoicing United States, Peppol USA, US invoice XML]
---

# United States e-invoicing

:::warning[Invoicerr does not support the United States yet]
`countries/data/us.json` carries only three sections today: `taxSystem` (sales tax state base
rates), `identifiers` (a client's exemption or resale certificate) and `companyLookup` (the register
note shown by the onboarding wizard). There is no country policy yet, so
every document action for a United States seller is still refused with a 403. See
[Sales tax](#sales-tax) for what the tax part does. The countries Invoicerr does cover are listed in
the [country directory](./index.md).
:::

No system, authority, or platform is documented for the United States in this repository's own
research; the only fact on record is that a United States e-invoicing path would route through the
Peppol network.

## What supporting United States would involve

| | |
|---|---|
| **System** | Not established here. |
| **Authority** | Not established here. |
| **Format** | EN 16931 (Peppol BIS). This repository already builds and validates it (`formats/peppol-bis-provider.ts`, `formats/ubl-provider.ts`), so the format would not have to be written from scratch. |
| **Transmission** | Peppol Access Point. The Peppol transport was removed from this repository on 2026-09-15 for want of a real Access Point account, so one would have to be built. |

## Which catalogues a contributor would add

Adding a country is data, not code. [Adding a country](../adding-a-country.md) is the procedure and
the contract each section has to satisfy; this is only the shopping list of sections United States would need in
`countries/data/us.json`.

- `policy` - which document actions United States allows. Start here: without this
  section every action is refused with a 403, naming the country.
- `identifiers` - which national identifier a party must carry.
- `taxSystem` and `vatRates` - the tax kind, and the rate ladder
  offered on an invoice line.
- `correctionRoutes` - all eleven canonical correction routes, `unverified` where
  unresearched, never omitted.
- `b2gRouting` - the channel and format a public buyer in the United States requires.
- `channelPolicy` - whether a channel is legally required of a seller
  established in United States, and from what date.
- `retention` - how long an archived document is kept, and what the duration is
  counted from.

Add `mentions`, `contentRequirements`, `countryFields`, `reporting` and
`domesticReverseCharge` sections only where the law actually gives them content.

Data alone will not finish the job here: a Peppol Access Point is a transmission channel this
repository does not implement, which is code, not a JSON file — see [When a country needs more than
a file](../adding-a-country.md).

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
3. **No rate typed.** The buyer state's base rate applies when the seller has nexus there. The
   seller's own state (`Company.state`) always counts as nexus. The invoice screen warns that local
   taxes are not included.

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

Every rate carries `unverified` provenance: the table is a secondary source, not each state's
statute.

### What it does not do

:::info[Local rates are not modelled]
County, city and district rates (thousands of jurisdictions, changing every quarter) are not in the
data. A line with no typed rate gets the state base rate only, which under-charges wherever a local
tax applies. Until local rates exist (issue #1165), the seller types the combined rate on each line.
:::

- **Economic nexus is not computed.** It depends on the seller's own sales volume per state, which
  Invoicerr cannot see. `nexusSubdivisions` stays empty; a seller with nexus in another state types
  that state's rate on the line.
- **Product taxability is not modelled.** Groceries, clothing or software are taxed differently from
  state to state. The seller types 0 for a non-taxable item.
- **Rates must be re-checked every quarter.** States change rates on January 1, April 1, July 1 and
  October 1.

## Want United States supported?

Check the [open compliance
issues](https://github.com/invoicerr-app/invoicerr/issues?q=is%3Aissue+label%3Acompliance) first. If
there is no issue for United States, [open
one](https://github.com/invoicerr-app/invoicerr/issues/new?template=country_rule.yml) and name which of the files above
you need — a request that names one mechanism is far more actionable than "please add United
States".
