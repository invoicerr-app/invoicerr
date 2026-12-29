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
seller who has to charge them cannot show both taxes on an Invoicerr invoice today. Do not issue these
invoices with Invoicerr.
:::

:::warning[Exempt supplies (Schedule V)]
There is no exempt rate, and zero-rated is not exempt. Do not issue these invoices with Invoicerr
([Excise Tax Act, Schedule V](https://raw.githubusercontent.com/justicecanada/laws-lois-xml/main/eng/acts/E-15.xml)).
:::

:::warning[Tax name]
The PDF names the tax "VAT" ("TVA" in French), not GST or HST. Add "VAT means GST/HST" ("TVA désigne
la TPS/TVH") to the invoice notes until this is fixed. The Excise Tax Act asks that the tax be clearly
indicated ([s. 223(1)](https://raw.githubusercontent.com/justicecanada/laws-lois-xml/main/eng/acts/E-15.xml)), and the CRA expects GST/HST to be identified from 100 dollars
([RC4022](https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/rc4022/general-information-gst-hst-registrants.html)).
:::

- The rate is chosen by the seller on each line: the place of supply is not computed.
- SOR/91-45 s. 3 asks for more from 100 dollars (the supplier's registration number, the tax amount or a tax-included statement, the status of each supply) and from 500 dollars (the buyer's name, the terms of payment, a description of each supply). These are not enforced: an invoice can be sent without your GST/HST number, so enter it in the company settings if you are registered.
- A credit note must show your GST/HST number whatever its amount
  ([SOR/91-44, s. 3(b)](https://raw.githubusercontent.com/justicecanada/laws-lois-xml/main/eng/regulations/SOR-91-44.xml)).
  Invoicerr does not check it.
- There is no company register lookup and no statutory payment term.

## Quebec: invoices in French

A business operating in Quebec must write its invoices in French, for consumers and businesses alike
(Charter of the French Language, s. 57, as amended by
[S.Q. 2022, c. 14, s. 47](https://www.publicationsduquebec.gouv.qc.ca/fileadmin/Fichiers_client/lois_et_reglements/LoisAnnuelles/fr/2022/2022C14F.PDF)).
Set **Default document language** to Français in Settings → Company, and write your line descriptions
in French. You may send another language only if the French version is available to the customer on
terms at least as favourable. The mention printed on services sold abroad exists in English only.

## Where records are kept

Records must be kept in Canada unless the CRA authorises another place in writing
([Excise Tax Act s. 286(1.2)](https://raw.githubusercontent.com/justicecanada/laws-lois-xml/main/eng/acts/E-15.xml)). Reading them from Canada on a server abroad is
[not enough](https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/keeping-records/where-keep-your-records-long-request-permission-destroy-them-early.html).
If your instance is hosted outside Canada, ask your tax services office for permission first.

## Small supplier who is not registered

A small supplier (taxable supplies of 30,000 dollars or less over the last four calendar quarters) who
is not registered charges no GST/HST ([Excise Tax Act ss. 148(1) and 166](https://raw.githubusercontent.com/justicecanada/laws-lois-xml/main/eng/acts/E-15.xml)).
Tick the VAT exemption in the company settings.

The limit counts worldwide taxable sales, including those of your associates. If you pass 30,000
dollars within a single quarter, you must charge GST/HST from the sale that crosses it
([s. 148(2)](https://raw.githubusercontent.com/justicecanada/laws-lois-xml/main/eng/acts/E-15.xml)).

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
section 1. The export wording is printed even when the goods are delivered in Canada to a foreign
customer. That sale is taxable, and Invoicerr cannot charge GST/HST on it while the customer has a
foreign address.

**Services.** Under Schedule VI, Part V, sections 7 and 23:

- **Business customer:** usually right. It is wrong, for example, for services related to real property
  or goods situated in Canada, for some agency services, for some transport and telecommunication services,
  and for a service rendered to an individual while in Canada.
- **Consumer:** right for a non-resident who stays outside Canada, with the same exceptions. It is
  also wrong when the consumer is in Canada at any time while in contact with you about the service.
  Advisory, consulting and professional services are not subject to that last condition.

Agency services are zero-rated when they concern exports or supplies made outside Canada (s. 5).
Advertising services and intellectual property are zero-rated only if the customer is not registered
for GST/HST (ss. 8 and 10). Services to an individual for litigation in Canada are taxable (s. 23(a)).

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
also require a seller number. An invoice for services to a customer abroad, sent without a GST/HST
number, fails too: Invoicerr writes a tax rate on every line, which rule
[BR-O-05](https://docs.peppol.eu/poacc/billing/3.0/rules/ubl-tc434/BR-O-05/) forbids for services
outside the scope. Goods and services sold abroad on the same invoice also fail: issue two invoices.
