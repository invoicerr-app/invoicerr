---
title: "Belgium e-invoicing in Invoicerr"
description: "Invoicerr ships Belgium country data: identifiers, VAT, invoice mentions, retention and a default payment term. Peppol sending goes through Billit and no channel obligation is declared."
sidebar_label: "Belgium (supported)"
keywords: [Belgium e-invoicing, Peppol Belgium, BCE KBO, BOSA, SPF Finances]
---

# Belgium e-invoicing in Invoicerr

:::warning[Peppol goes through Billit, with limits]
Belgian law requires a structured invoice over the Peppol network between VAT-registered businesses
since 1 January 2026. Invoicerr sends over Peppol through [Billit](https://billit.be), once you
connect that channel in your company settings. Without it, getting the invoice to the buyer over
Peppol stays with you: the country file declares **no channel obligation**, so Validate and Send work
for a domestic business invoice either way.

Two limits apply. Invoicerr does not track delivery: it records that Billit accepted the document, not
that the buyer received it. And the Billit API key Invoicerr uses is only allowed for non-commercial
integrations, so it does not cover commercial production.

The file declares no B2G routing rule, so an invoice to a client marked as a government body is
refused by name.
:::

## What is sourced

- **B2B obligation** (recorded in the file's notes, not enforced): Peppol, for a domestic invoice to
  a business, from 1 January 2026. Code de la TVA art. 53, § 2bis, and Royal Decree n° 1, art. 13ter.
- **Identifiers**: the seller's enterprise number (BCE/KBO, 10 digits, Peppol scheme `0208`) must be
  on the invoice (Code de droit économique, art. III.25). The company and client forms ask a business
  for it; Validate does not require the buyer's.
- **VAT numbers** (Royal Decree n° 1, art. 5): Validate requires the seller's under the standard
  regime, and the buyer's for a VAT-registered business in Belgium or another member state. A seller
  under the small-business franchise must state its number too; Invoicerr does not enforce that.
- **Mentions** (same article): the small-business franchise and reverse charge wordings are printed in
  French and Dutch.
- **Retention**: 7 years from the end of the year the invoice was issued.
- **Payment term**: 30 days when none is agreed (law of 2 August 2002, art. 4).

## What is unverified or missing

- The VAT rates: 21% standard, 12% and 6% reduced come from the European Commission's rate table, and
  the Belgian text (Royal Decree n° 20) was not read.
- The 0% rate, most document-action rules and every correction route except the credit note.
- Other mandatory invoice mentions, content requirements and reporting: no section.
- The total VAT of an invoice in a foreign currency must also be stated in euros. Invoicerr does not
  do this for Belgium.
- The 60-day cap on an agreed payment term is not modelled.
- The exception for a recipient that cannot technically receive a structured invoice is not
  modelled.
- The check digits of the enterprise number are not validated.
- **Goods or services.** Set the supply type on each line of a sale abroad. A line that declares
  nothing is treated as a service.
- The customer's country stands for where the goods go: goods sold to a customer abroad but delivered
  in Belgium are still invoiced as a sale abroad.
- An EU business whose VAT number is not validated is invoiced as a consumer.
- A distance sale taxed in the customer's country is charged that country's standard rate, even for
  goods it taxes at a reduced rate. If Invoicerr has no data file for that country, the invoice is refused.
- Goods and services sold abroad at 0% on the same invoice fail Peppol validation: issue two
  invoices.
- A franchise seller's sale to a customer outside the EU prints the generic English export or
  outside-the-scope mention, which names VAT, instead of the franchise one.
- The intra-Community supply and export mentions are generic English ones, not French and Dutch.

## Invoicing the Belgian government

Public bodies have had to receive structured e-invoices since April 2019 (Directive 2014/55/EU, law
of 7 April 2019). The Royal Decree of 9 March 2022 phases in the supplier obligation by contract
value: contracts at or above the EU publication threshold published from 1 November 2022, at or above
30,000 EUR from 1 May 2023, and other public contracts from 1 March 2024, except those below 3,000 EUR
excluding VAT. The public buyer is addressed over Peppol by its enterprise number (scheme `0208`),
and Peppol BIS is the format
([SPF BOSA](https://bosa.belgium.be/fr/themes/marches-publics/la-facturation-electronique), read on
2026-11-01; the page could not be re-read on 2026-12-22, and the Royal Decree itself was not read).

No routing rule models this yet.

## Where this lives

- [Belgium in the country compliance matrix](../country-support/be.md), regenerated from the data
  files on every docs build.
- `backend/src/modules/documents/countries/data/be.json`, which quotes each source.

To widen that coverage, see [Adding a country](../adding-a-country.md).
