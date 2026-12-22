---
title: "Netherlands e-invoicing in Invoicerr"
description: "Invoicerr ships Netherlands country data: document policy, KVK and btw-id identifiers, VAT, corrections and retention, and what is not implemented."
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
- **Retention:** seven years, counted from one calendar year after the issue date, because the legal
  starting point can fall later than the issue date and cannot be resolved here.
- **Payment terms:** the 60-day ceiling and the 30-day fallback of an invoice with no agreed date.

## What is not implemented

- **Government clients:** the file declares no B2G routing rule, so an invoice to a client marked as
  a government body is refused by name instead of falling back to email. The rule itself is described
  below.
- **Opgaaf intracommunautaire prestaties:** the duty is listed in
  [Declarations](../declarations.md), and you file it yourself. Invoicerr builds and sends nothing.
- **Business to business e-invoicing:** no mandate is in force, so none is modelled. The government
  has announced one from 2030, which is not law.

## Invoicing the Dutch government

A supplier to the Rijksoverheid must invoice electronically
([Logius, E-factureren](https://www.logius.nl/onze-dienstverlening/gegevensuitwisseling/e-factureren)).
The government prefers to receive over Peppol, and a direct Digipoort connection also exists
([Logius, sending through Digipoort](https://www.logius.nl/onze-dienstverlening/gegevensuitwisseling/e-factureren/e-factuur-via-logius)).
The Ministry of Justice and Security states that a PDF by email is not an e-invoice and is returned,
and that an e-invoice cannot be sent without the buyer's OIN
([ministry page](https://www.rijksoverheid.nl/ministeries/ministerie-van-justitie-en-veiligheid/contact/e-factureren-bij-het-ministerie-van-justitie-en-veiligheid)).
These pages were read on 2026-12-22.

Modelling this as a routing rule needs a Peppol or Digipoort transport first.

## Sources

Every rule in the file carries its provenance. The statutes are cited from the official repository
behind wetten.overheid.nl.

- [Netherlands in the country compliance matrix](../country-support/nl.md): every mechanism,
  regenerated from the file on every documentation build.
- [Adding a country](../adding-a-country.md): the contract each section satisfies.
