---
title: "Switzerland in Invoicerr"
description: "Invoicerr ships Switzerland country data: policy, identifiers, VAT rates, correction routes, retention and company lookup. No Swiss QR-bill, eBill or transmission channel yet."
sidebar_label: "Switzerland (supported)"
keywords: [Switzerland invoicing, Swiss VAT, MWST number, UID, QR-bill, eBill]
---

# Switzerland in Invoicerr

:::tip[Invoicerr supports Switzerland]
Switzerland has a data file, `backend/src/modules/documents/countries/data/ch.json`, so the
application runs for a company established there. Support is per mechanism, not a single yes or no:
the [Switzerland in the country compliance matrix](../country-support/ch.md) is regenerated from
that file on every docs build and is the only page that can say which mechanism is covered.
:::

:::warning[No QR-bill payment part]
Invoicerr does not print the Swiss QR-bill payment part, and has no eBill or other Swiss
transmission channel or syntax. A Swiss seller has to add the payment part with another tool.
:::

## What the data file declares

| Section | What it says |
|---|---|
| `policy` | Every document action is allowed, with number formats. Only sending an invoice and a credit note rest on the VAT Act; the other rules are `unverified`. |
| `identifiers` | The UID (`CHE-123.456.789`) and the VAT number (the UID followed by MWST, TVA or IVA). The VAT number is required on the invoice of a registered seller. |
| `vatRates` | 8.1% standard, 2.6% reduced, 3.8% for accommodation. |
| `taxSystem` | `VAT`; the rates are those of `vatRates`. |
| `correctionRoutes` | Credit note and corrective invoice rest on art. 27 al. 4 MWSTG: a document that refers to the original invoice and revokes it. Partial credits are not addressed. Cancelling an issued invoice locally is refused. |
| `vatCurrency` | CHF, no conversion requirement declared (`unverified`). |
| `channelPolicy` | No mandate. |
| `retention` | Ten years, under both the VAT Act and the Code of Obligations. |
| `domesticReverseCharge` | Transfer of emission rights and energy certificates. |
| `companyLookup` | Zefix. The instance needs `ZEFIX_USER` and `ZEFIX_PASSWORD`. |

Each rule names its source, or the question that would settle it, in the data file.

## What it does not do

- **Federal suppliers.** The federal administration requires electronic invoices. Invoicerr only
  sends a PDF by email and implements no service provider route or Swiss syntax.
- **Not verified.** The accommodation rate after 2031, the conversion rules for foreign currency
  invoices, the evidentiary value of the product's signature on quotes, and whether practice
  requires an invoice number.

See [Adding a country](../adding-a-country.md) for what each section has to prove.
