---
title: "United Arab Emirates in Invoicerr"
description: "Invoicerr ships United Arab Emirates country data: policy, identifiers, VAT rates, correction routes and retention. It does not transmit e-invoices to an accredited service provider."
sidebar_label: "United Arab Emirates (supported)"
keywords: [United Arab Emirates invoicing, UAE VAT invoice, TRN, UAE e-invoicing, PINT AE]
---

# United Arab Emirates in Invoicerr

:::tip[Invoicerr supports the United Arab Emirates]
The United Arab Emirates has a data file, `backend/src/modules/documents/countries/data/ae.json`, so
the application runs for a company established there. Support is per mechanism, not a single yes or
no: the [United Arab Emirates in the country compliance matrix](../country-support/ae.md) is
regenerated from that file on every docs build.
:::

:::warning[No e-invoice transmission]
Invoicerr has no connection to an Accredited Service Provider and does not build the PINT AE format.
It cannot meet the electronic invoicing obligation of Ministerial Decision No. 243 of 2025, as
scheduled by Ministerial Decision No. 244 of 2025 and its amendment. A business in scope needs
another tool for that transmission.
:::

## What the data file declares

| Section | What it says |
|---|---|
| `policy` | Which document actions are allowed, and the number formats used when nothing else is configured. |
| `identifiers` | The trade licence number (`LEGAL_ID`), the Tax Identification Number (10 digits) and the Tax Registration Number (15 digits). The TRN is required on an invoice from a seller under the standard VAT regime. |
| `taxSystem` and `vatRates` | VAT: 5% standard, 0% zero-rated, and exempt. |
| `localizedMentions` | The reverse charge wording printed on an invoice. |
| `domesticReverseCharge` | Electronic devices, precious metals and stones, oil, gas and hydrocarbons, and metal scrap. |
| `correctionRoutes` | All eleven canonical routes. The tax credit note is sourced to law; the others are `unverified`. |
| `retention` | Five years, counted from the end of the year of issue. |
| `channelPolicy` | No channel mandate is declared. The legal dates are recorded in the section notes. |

Every rule carries its source in the file's `provenance`, or is marked `unverified` with what is
missing.

## Not covered

- **Electronic invoicing.** Declaring a mandate for a channel that does not exist would refuse every
  invoice a UAE company sends, so the file declares none. There is no reporting obligation either.
- **Document titles.** The PDF prints "Invoice" and "Credit Note", not "Tax Invoice" and
  "Tax Credit Note".
- **VAT in dirhams.** An invoice in a foreign currency does not convert the tax amount to AED at the
  Central Bank rate.
- **Scope exclusions.** The exclusions of the electronic invoicing decision are not modelled.
