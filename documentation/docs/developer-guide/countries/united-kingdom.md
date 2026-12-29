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
goods, and its `XI` prefix, are not modelled. A seller in Northern Ireland should not use Invoicerr to
invoice goods sold to the EU: the invoice needs the `XI` prefix and the customer's VAT number, and it is
not an export.

## What the data file declares

| Section | What it says |
|---|---|
| `policy` | Every document action is allowed. VAT invoices and credit notes are numbered sequentially. |
| `identifiers` | The VAT registration number, required of a VAT-registered seller on an invoice, and an optional company number. |
| `correctionRoutes` | A credit note for a price decrease and a debit note for a price increase (VAT Regulations 1995, regulation 15C). The other routes are `unverified`. |
| `vatRates` and `taxSystem` | VAT at 20%, 5% and 0%. |
| `retention` | Six years, for VAT records and for company accounting records. |
| `localizedMentions` | "Reverse charge", an export of goods wording, and "Not registered for VAT" for a seller outside the VAT register. Only "Reverse charge" is a wording UK law prescribes, and it is never printed for a UK seller. |
| `domesticReverseCharge` | Construction services. |
| `companyLookup` | Companies House. |
| `paymentTerms` | 30 days, used to prefill a due date when none is agreed. |

## Sending an invoice

Invoicerr sends a PDF by email, or a Peppol BIS invoice through [Billit](https://www.billit.be) if a
Billit account is connected, with these limits:

- The seller and the customer each need a Peppol address entered in Invoicerr. No UK VAT address
  scheme (`9932`) is offered; a GLN (scheme `0088`) can be entered.
- An invoice from a seller not registered for VAT fails Peppol validation: send it by email.
- An invoice for services to a customer abroad fails Peppol validation: send it by email.
- Billit's Peppol offering is listed for Belgium. Sending for a UK seller is not confirmed.
- No delivery tracking: a deposit accepted by Billit counts as sent.
- The Billit API key is allowed for non-commercial integrations only.

## What it leaves out

- **Goods or services.** Set the supply type on each line of a sale abroad. A line that declares
  nothing is treated as a service.
- **VAT in sterling.** An invoice in another currency must state its VAT in sterling. HMRC exchange
  rates are not a rate source Invoicerr implements, so no `vatCurrency` section is declared.
- **E-invoicing.** The government has announced mandatory e-invoicing over Peppol from 1 April 2029
  ([roadmap](https://www.gov.uk/government/publications/e-invoicing-implementation-roadmap/roadmap-for-e-invoicing-implementation)).
  The legislation is not made yet, so no `channelPolicy` section is declared.
- **Making Tax Digital.** VAT returns are not submitted by Invoicerr.
- **Isle of Man.** It is part of the UK for VAT
  ([VAT Notice 703, paragraph 2.7](https://www.gov.uk/guidance/vat-on-goods-exported-from-the-uk-notice-703)),
  but Invoicerr treats a customer with an Isle of Man address as foreign: goods are printed as an
  export and services as outside the scope. A sale there must be taxed as a UK sale. The Channel
  Islands are outside the UK VAT area.
- **Seller not registered for VAT.** Tick the VAT exemption in the company settings. The invoice still
  prints a VAT rate of 0%, and a sale of goods abroad still prints the zero-rated export wording.
- **Services to a customer abroad.** Invoicerr always charges 0%.
  - **Business customer:** usually right, because the place of supply is where the customer belongs. It
    is wrong for services related to UK land (including construction and hotel accommodation), and for
    restaurant and catering services, passenger transport, short-term vehicle hire and admission to
    events supplied in the UK.
  - **Consumer:** wrong by default. The place of supply is where the seller belongs, so UK VAT is due.
    The main exceptions are digital services, the professional and intangible services listed in VAT
    Notice 741A, section 12 (such as consultancy, legal, accountancy, advertising and licences), and
    services related to land or performed abroad.

  See VAT Act 1994, [section 7A](https://www.legislation.gov.uk/ukpga/1994/23/section/7A) and
  [Schedule 4A](https://www.legislation.gov.uk/ukpga/1994/23/schedule/4A), and
  [VAT Notice 741A](https://www.gov.uk/guidance/vat-place-of-supply-of-services-notice-741a). The
  printed mention refers to EU VAT, not to UK VAT.
- **Export of goods.** The export wording is printed for every sale of goods to a customer abroad,
  even when the goods stay in the United Kingdom. Zero rating requires the goods to be exported.
- **Construction reverse charge.** Not applied. When it applies, the supplier must not charge VAT and
  the invoice must say "reverse charge"
  ([VAT Notice 735, paragraph 7.6](https://www.gov.uk/guidance/the-vat-domestic-reverse-charge-procedure-notice-735)).
  Do not issue these invoices with Invoicerr.
