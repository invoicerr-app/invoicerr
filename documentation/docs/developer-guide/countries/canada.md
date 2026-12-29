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
| `localizedMentions` | English and French wordings for a small supplier who is not registered and for an export of goods. No Canadian text read prescribes them; they are Invoicerr's. |
| `countryFields` | A "Goods / Services" choice on the lines of invoices, quotes, credit notes and received invoices. |
| `contentRequirements` | The input tax credit information needed at any amount (SOR/91-45 s. 3(a)): supplier name, invoice date and total. |

## What is not modelled

:::warning[Two taxes on one line]
Quebec (QST), British Columbia and Saskatchewan (PST) and Manitoba (RST) charge a provincial tax on
top of the 5% GST. A document line carries one rate, so those provincial taxes are not offered. A
seller who has to charge them cannot show both taxes on an Invoicerr invoice today.
:::

- The rate is chosen by the seller on each line: the place of supply is not computed.
- SOR/91-45 s. 3 asks for more from 100 dollars (the supplier's registration number, the tax amount or a tax-included statement, the status of each supply) and from 500 dollars (the buyer's name, the terms of payment, a description of each supply). These are not enforced: an invoice can be sent without your GST/HST number, so enter it in the company settings if you are registered.
- There is no company register lookup and no statutory payment term.

## Small supplier who is not registered

A small supplier (taxable supplies of 30,000 dollars or less over the last four calendar quarters) who
is not registered charges no GST/HST ([Excise Tax Act ss. 148(1) and 166](https://raw.githubusercontent.com/justicecanada/laws-lois-xml/main/eng/acts/E-15.xml)).
Tick the VAT exemption in the company settings.

- The invoice still prints a rate of 0%.
- A sale abroad does not print the small supplier wording: goods get the export wording and services
  the one below.
- Sales of real property are taxable even for a small supplier, and a taxi business must register
  whatever its size (s. 240(1.1)). Do not tick the box for these.

## Selling to a customer abroad

Invoicerr treats a customer with a foreign address as a non-resident and always charges 0%. Set the
supply type on each line: a line that declares nothing is treated as a service.

**Goods.** Zero rating applies when you ship, mail or hand the goods to a carrier for a destination
outside Canada, or when a business customer exports them on the conditions of Schedule VI, Part V,
section 1. The export wording is printed even when the goods are delivered in Canada: that sale is
taxable and must be invoiced as a domestic one.

**Services.** Under Schedule VI, Part V, sections 7 and 23:

- **Business customer:** usually right. It is wrong, for example, for services related to real property
  or goods situated in Canada, for agency services, for some transport and telecommunication services,
  and for a service rendered to an individual while in Canada.
- **Consumer:** right for a non-resident who stays outside Canada, with the same exceptions. It is
  also wrong when the consumer is in Canada at any time while in contact with you about the service.
  Advisory, consulting and professional services are not subject to that last condition.

The printed mention says "outside the scope of EU VAT", which is not the Canadian wording: these sales
are zero-rated supplies. Other zero-rating provisions of Schedule VI were not reviewed.

See [Excise Tax Act, Schedule VI, Part V](https://raw.githubusercontent.com/justicecanada/laws-lois-xml/main/eng/acts/E-15.xml).

If your company declares a non-Union One-Stop-Shop registration, see
[Non-Union One-Stop-Shop](./non-union-oss.md): a line with no rate, for a consumer in a country
Invoicerr has no data file for, is refused.

## Sending an invoice

Send the PDF by email. A Peppol invoice from a Canadian seller that charges GST or HST fails
validation: a GST/HST number has no country prefix, which rule
[BR-CO-09](https://docs.peppol.eu/poacc/billing/3.0/rules/ubl-tc434/BR-CO-09/) requires, and without a
number rule [BR-S-02](https://docs.peppol.eu/poacc/billing/3.0/rules/ubl-tc434/BR-S-02/) refuses the
invoice. The same applies to zero-rated exports and to an unregistered small supplier, whose categories
also require a seller number. An invoice for services
alone to a customer abroad, sent without a GST/HST number, was not checked. Goods and services sold abroad on the same invoice also fail: issue two
invoices.
