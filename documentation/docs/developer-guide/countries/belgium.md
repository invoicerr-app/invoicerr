---
title: "Belgium e-invoicing in Invoicerr"
description: "Invoicerr ships Belgium country data: identifiers, VAT, the Peppol mandate, B2G routing, retention and a default payment term. The Peppol transport is not implemented."
sidebar_label: "Belgium (supported)"
keywords: [Belgium e-invoicing, Peppol Belgium, BCE KBO, BOSA, SPF Finances]
---

# Belgium e-invoicing in Invoicerr

:::warning[No Peppol transport: domestic business invoices cannot leave from Invoicerr]
Belgian law requires a structured invoice over the Peppol network between VAT-registered businesses
since 1 January 2026, and the country file declares that mandate. Invoicerr has no `peppol`
transport, so **Validate and Send refuse such an invoice**, naming the missing channel. Invoices to
private or foreign clients are outside the mandate.
:::

## What is sourced

- **B2B mandate**: Peppol, for a domestic invoice to a business, from 1 January 2026. Code de la TVA
  art. 53, § 2bis, and Royal Decree n° 1, art. 13ter.
- **B2G**: Peppol BIS to a Belgian public buyer, as published by SPF BOSA.
- **Identifiers**: the enterprise number (BCE/KBO, 10 digits, Peppol scheme `0208`) is required for a
  business; the VAT number is optional.
- **VAT**: 21% standard, 12% and 6% reduced, quoted from the European Commission's rate table rather
  than from the Belgian text.
- **Retention**: 7 years from the end of the year the invoice was issued.
- **Payment term**: 30 days when none is agreed (law of 2 August 2002, art. 4).

## What is unverified or missing

- The 0% rate, most document-action rules and every correction route except the credit note.
- Mandatory invoice mentions, content requirements and reporting: no section.
- The 60-day cap on an agreed payment term is not modelled.
- The exception for a recipient that cannot technically receive a structured invoice is not
  modelled.
- The check digits of the enterprise number are not validated.

## Where this lives

- [Belgium in the country compliance matrix](../country-support/be.md), regenerated from the data
  files on every docs build.
- `backend/src/modules/documents/countries/data/be.json`, which quotes each source.

To widen that coverage, see [Adding a country](../adding-a-country.md).
