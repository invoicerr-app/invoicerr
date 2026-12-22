---
title: "Netherlands e-invoicing in Invoicerr"
description: "Invoicerr ships Netherlands country data: document policy, KVK and btw-id identifiers, VAT, corrections, retention and B2G routing, and what is not implemented."
sidebar_label: "Netherlands (supported)"
keywords: [Netherlands e-invoicing, KVK, btw-id, NLCIUS, Peppol Netherlands]
---

# Netherlands e-invoicing in Invoicerr

:::tip[Invoicerr supports the Netherlands]
The Netherlands has a data file, `countries/data/nl.json`, so the application runs for a company
established there. Support is per mechanism, not a single yes or no.
:::

## What the file covers

- **Identifiers:** the KVK number is required of a company (ISO 6523 scheme `0106`); the btw-id is
  required of a seller under the standard VAT scheme and of a VAT-registered business buyer in
  another member state.
- **VAT:** 21, 9 and 0 percent, the standard and small-business (KOR) schemes, VAT stated in euro,
  the `btw verlegd` mention and the domestic reverse-charge categories.
- **Corrections:** credit notes and corrective invoices. The other routes are `unverified`.
- **Retention:** seven years, counted from the issue date.
- **Payment terms:** the 60-day ceiling and the 30-day fallback of an invoice with no agreed date.

## What is not implemented

- **Government clients:** the Rijksoverheid requires an electronic invoice, preferably over Peppol,
  addressed with its OIN. Invoicerr has no Peppol or Digipoort transport, so such a send is refused
  by name instead of falling back to email. The format is the generic Peppol BIS: there is no
  NLCIUS-specific format.
- **Opgaaf intracommunautaire prestaties:** the duty is listed in
  [Declarations](../declarations.md), and you file it yourself. Invoicerr builds and sends nothing.
- **Business to business e-invoicing:** no mandate is in force, so none is modelled. The government
  has announced one from 2030, which is not law.

## Sources

Every rule in the file carries its provenance. The statutes are cited from the official repository
behind wetten.overheid.nl.

- [Netherlands in the country compliance matrix](../country-support/nl.md): every mechanism,
  regenerated from the file on every documentation build.
- [Adding a country](../adding-a-country.md): the contract each section satisfies.
