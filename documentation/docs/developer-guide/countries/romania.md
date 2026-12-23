---
title: "Romania invoicing in Invoicerr"
description: "Invoicerr ships Romania country data: policy, identifiers, VAT, corrections, retention and company registry. RO e-Factura transmission is not implemented."
sidebar_label: "Romania (supported)"
keywords: [Romania invoicing, CUI, TVA, RON, RO e-Factura, ANAF]
---

# Romania invoicing in Invoicerr

:::tip[Invoicerr supports Romania]
Romania has a data file in the per-country catalogue, so the application runs for a company
established there. Support is per mechanism: see the
[compliance matrix](../country-support/ro.md).
:::

:::warning[Invoicerr does not send to RO e-Factura]
Romanian law requires invoices between taxable persons established in Romania to go through the
national RO e-Factura system. Invoicerr has no ANAF transport and no CIUS-RO format, so it
**cannot meet that obligation**. You have to file those invoices with ANAF through another tool.
Sending a PDF by email from Invoicerr does not replace it.
:::

## What is covered

- **VAT**: 21% standard rate and 11% reduced rate, with invoicing in a foreign currency allowed as long
  as the VAT amount is also expressed in RON.
- **Numbering**: invoices carry a number from one or more series that identifies them uniquely.
- **Identifiers**: the CUI is required for a company, the VAT number is optional. Neither is checked
  against a format. An invoice cannot be issued without the seller's CUI, nor, for a business client
  in Romania, without the client's.
- **Corrections**: a credit note is the route backed by the law. Debit note, corrective invoice and
  cancel and replace are allowed. The other routes are unverified.
- **Retention**: five years, counted conservatively so that the archive is never purged too early. The
  period comes from [Law 36/2023](https://static.anaf.ro/static/10/Anaf/legislatie/L_36_2023.pdf), as
  published by ANAF. Later amendments were not checked against an official consolidated text.
- **Invoice wording**: the reverse charge mention, and the categories of the domestic reverse charge,
  several of which apply until 31 December 2030, as extended by
  Emergency Ordinance 52/2026.
- **Company data**: lookup through the ANAF register and VIES, and the legal forms, trade register
  number and share capital mentions of a Romanian company. These mentions are `unverified`: the wording of
  article 74 of Law 31/1990 was read only in a non-official copy. They are therefore optional: a line is
  printed when its values are filled in, and a missing value never blocks validation. A sole trader (PFA or individual
  enterprise) and any other form can be selected, and none of these mentions applies to them.

The exact source of each rule, and whether it is `legal` or `unverified`, is in
[`ro.json`](https://github.com/invoicerr-app/invoicerr/blob/dev/backend/src/modules/documents/countries/data/ro.json).

## What is not covered

- RO e-Factura transmission and reception through the SPV portal.
- The CIUS-RO format and the county subdivision it requires on party addresses.
- Payment terms limits, the cash accounting VAT mention, margin scheme and self-billing wording.
- Exchange rates from the National Bank of Romania. The European Central Bank rate is used.

Supporting RO e-Factura needs code, not only data: see
[When a country needs more than a file](../adding-a-country.md).
