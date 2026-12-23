---
title: "Canada in Invoicerr"
description: "Invoicerr ships Canada country data: policy, identifiers, GST and HST rates, retention and invoice content facts. What a company established in Canada can do today, and what is not modelled."
sidebar_label: "Canada (supported)"
keywords: [Canada invoicing, GST HST invoice, Canadian business number, e-invoicing Canada]
---

# Canada in Invoicerr

:::tip[Invoicerr supports Canada]
Canada has a data file, `backend/src/modules/documents/countries/data/ca.json`. Support is per
mechanism: the [Canada in the country compliance matrix](../country-support/ca.md) is regenerated
from that file on every docs build.
:::

No federal B2B e-invoicing mandate and no invoice clearance platform was found, so the file declares
no transmission channel.

## What the data file declares

| Section | What it says |
|---|---|
| `policy` | Every document action is allowed. Invoice send and record-payment and credit note send cite the Excise Tax Act; the other rules are `unverified`. |
| `identifiers` | The business number (`LEGAL_ID`) and the GST/HST number (`VAT`), both optional. |
| `taxSystem` and `vatRates` | GST 5%, HST 13% (Ontario), 14% (Nova Scotia, from April 1, 2025), 15% (New Brunswick, Newfoundland and Labrador, Prince Edward Island), zero-rated 0%. |
| `correctionRoutes` | Credit note and debit note are allowed (Excise Tax Act s. 232(3)); the nine other routes are `unverified`. |
| `vatCurrency` | CAD. No conversion requirement was found (`unverified`). |
| `retention` | Six years from the end of the year (Excise Tax Act s. 286(3)). |
| `contentRequirements` | The input tax credit information needed at any amount (SOR/91-45 s. 3(a)): supplier name, invoice date and total. |

## What is not modelled

:::warning[Two taxes on one line]
Quebec (QST), British Columbia and Saskatchewan (PST) and Manitoba (RST) charge a provincial tax on
top of the 5% GST. A document line carries one rate, so those provincial taxes are not offered. A
seller who has to charge them cannot show both taxes on an Invoicerr invoice today.
:::

- The rate is chosen by the seller on each line: the place of supply is not computed.
- SOR/91-45 s. 3 asks for more from 100 dollars (the supplier's registration number, the tax amount or a tax-included statement, the status of each supply) and from 500 dollars (the buyer's name, the terms of payment, a description of each supply). These are not declared or enforced.
- There is no company register lookup, and no statutory payment term or fixed invoice wording.
