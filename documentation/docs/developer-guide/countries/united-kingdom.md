---
title: "United Kingdom in Invoicerr"
description: "Invoicerr ships United Kingdom country data: policy, identifiers, VAT rates, correction routes and record retention. What it declares, and what it leaves out."
sidebar_label: "United Kingdom (supported)"
keywords: [United Kingdom invoicing, UK VAT invoice, HMRC, credit note, domestic reverse charge]
---

# United Kingdom in Invoicerr

:::tip[Invoicerr supports the United Kingdom]
The United Kingdom has a data file, `backend/src/modules/documents/countries/data/gb.json`, so the
application runs for a company established there. Support is per mechanism, not a single yes or no:
the [United Kingdom in the country compliance matrix](../country-support/gb.md) is regenerated from
that file on every docs build and is the only page that can say which mechanism is covered.
:::

The file covers England, Scotland and Wales. The separate VAT arrangements of Northern Ireland for
goods, and its `XI` prefix, are not modelled.

## What the data file declares

| Section | What it says |
|---|---|
| `policy` | Every document action is allowed. VAT invoices and credit notes are numbered sequentially. |
| `identifiers` | The VAT registration number, required of a VAT-registered seller on an invoice, and an optional company number. |
| `correctionRoutes` | A credit note for a price decrease and a debit note for a price increase (VAT Regulations 1995, regulation 15C). The other routes are `unverified`. |
| `vatRates` and `taxSystem` | VAT at 20%, 5% and 0%. |
| `retention` | Six years, for VAT records and for company accounting records. |
| `localizedMentions` | "Reverse charge". |
| `domesticReverseCharge` | Construction services. |
| `companyLookup` | Companies House. |
| `paymentTerms` | 30 days, used to prefill a due date when none is agreed. |

## What it leaves out

- **VAT in sterling.** An invoice in another currency must state its VAT in sterling. HMRC exchange
  rates are not a rate source Invoicerr implements, so no `vatCurrency` section is declared.
- **E-invoicing.** The government has announced mandatory e-invoicing over Peppol from 1 April 2029
  ([roadmap](https://www.gov.uk/government/publications/e-invoicing-implementation-roadmap/roadmap-for-e-invoicing-implementation)).
  The legislation is not made yet and Invoicerr has no Peppol transport, so no `channelPolicy`
  section is declared.
- **Making Tax Digital.** VAT returns are not submitted by Invoicerr.
